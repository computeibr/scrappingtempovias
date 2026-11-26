// Gravação das coletas do Waze Traffic View no banco (tabelas waze_* do init.sql).
// Usado pelo coletor (controller/wazeColetor.js) e pela importação do histórico em arquivos.
// A URL do feed nunca chega aqui — só o nome dado ao feed no .env.
const db = require('../models/db');

const T = db.QueryTypes;

// Rota editada no Waze muda de extensão: diferença > 2% = possível nova versão do traçado.
// Mas o feed também traz desvios momentâneos (ex.: Borges de Medeiros 3188 → 3925 m em 3 leituras),
// então só vira versão nova se a extensão nova durar LEITURAS_VERSAO leituras seguidas (1 h).
const outraVersao = (a, b) => a > 0 && b > 0 && Math.abs(a - b) > b * 0.02;
const LEITURAS_VERSAO = 12;
const candidatos = new Map(); // id → { length, line, desde, n } — extensão nova ainda em observação

// line do feed: string JSON ou array de { x: lng, y: lat } → [[lat, lng], ...]
function parseLinha(line) {
  try {
    const pts = typeof line === 'string' ? JSON.parse(line) : line;
    return (pts || []).map((p) => [p.y, p.x]);
  } catch { return []; }
}

// Atualiza o catálogo com as rotas que vieram no feed e registra versões novas do traçado.
// rotas: [{ id, name, fromName, toName, length, line: [[lat, lng]] }]
async function atualizarCatalogo(feed, rotas, ms, transaction) {
  const quando = new Date(ms);
  const atuais = await db.query('SELECT id, length FROM waze_rotas WHERE id IN (:ids)',
    { replacements: { ids: rotas.map((r) => String(r.id)).concat('') }, type: T.SELECT, transaction });
  const porId = Object.fromEntries(atuais.map((r) => [r.id, r]));

  for (const r of rotas) {
    const id = String(r.id);
    const temTracado = r.length > 0 && r.line?.length;
    const antes = porId[id];
    if (!antes) {
      await db.query(
        `INSERT INTO waze_rotas (id, feed, name, from_name, to_name, length, line, primeira_vez, ultima_vez)
         VALUES (:id, :feed, :name, :fromName, :toName, :length, :line, :quando, :quando) ON CONFLICT (id) DO NOTHING`,
        { replacements: { id, feed, name: r.name || null, fromName: r.fromName || null, toName: r.toName || null,
          length: r.length || null, line: temTracado ? JSON.stringify(r.line) : null, quando }, transaction },
      );
      if (temTracado) await novaVersao(id, r, quando, transaction);
      continue;
    }
    // Rota sem dados vem com length 0: mantém o último traçado válido
    let nova = null;
    if (temTracado && !antes.length) nova = { ...r, desde: quando };
    else if (temTracado && outraVersao(r.length, antes.length)) {
      const c = candidatos.get(id);
      const atual = c && !outraVersao(r.length, c.length) ? { ...c, n: c.n + 1 } : { length: r.length, line: r.line, desde: quando, n: 1 };
      candidatos.set(id, atual);
      if (atual.n >= LEITURAS_VERSAO) { nova = atual; candidatos.delete(id); }
    } else if (temTracado) candidatos.delete(id); // voltou à extensão de sempre: era desvio
    await db.query(
      `UPDATE waze_rotas SET name = :name, from_name = :fromName, to_name = :toName, ultima_vez = GREATEST(ultima_vez, :quando)
         ${nova ? ', length = :length, line = :line' : ''} WHERE id = :id`,
      { replacements: { id, name: r.name || null, fromName: r.fromName || null, toName: r.toName || null, quando,
        length: nova?.length ?? null, line: nova?.line?.length ? JSON.stringify(nova.line) : null }, transaction },
    );
    if (nova) await novaVersao(id, nova, nova.desde, transaction);
  }
}

function novaVersao(id, r, quando, transaction) {
  return db.query(
    `INSERT INTO waze_rota_versoes (rota_id, length, line, desde) VALUES (:id, :length, :line, :quando)
     ON CONFLICT (rota_id, desde) DO NOTHING`,
    { replacements: { id, length: r.length, line: r.line?.length ? JSON.stringify(r.line) : null, quando }, transaction },
  );
}

// Início da faixa de 5 min (ms) — chave de leitura única por rota. O updateTime do feed NÃO serve:
// muda a cada download, e duas coletas do mesmo momento (computador + VPS, reinício) duplicavam.
const CINCO_MIN = 5 * 60 * 1000;
const faixa5min = (ms) => Math.floor(ms / CINCO_MIN) * CINCO_MIN;

// Grava as leituras de uma coleta. Segunda leitura da mesma rota na mesma faixa de 5 min é ignorada.
// rotas: [{ id, time, historicTime, length, jamLevel }]; ausentes: [id] (sumiram do feed)
async function gravarLeituras({ coletadoEm, rotas, ausentes }, transaction) {
  const quando = new Date(coletadoEm);
  const updateTime = faixa5min(coletadoEm); // coluna update_time guarda a faixa de 5 min
  const linhas = [
    ...rotas.map((r) => [String(r.id), quando, updateTime, r.time ?? null, r.historicTime ?? null, r.length ?? null,
      r.jamLevel ?? null, r.time > 0 ? 'ok' : 'sem_dados']),
    ...(ausentes || []).map((id) => [String(id), quando, updateTime, null, null, null, null, 'ausente']),
  ];
  if (!linhas.length) return 0;
  const [, n] = await db.query(
    `INSERT INTO waze_leituras (rota_id, coletado_em, update_time, time_s, historic_time_s, length_m, jam_level, situacao)
     VALUES :linhas ON CONFLICT (rota_id, update_time) DO NOTHING`,
    { replacements: { linhas }, type: T.INSERT, transaction },
  );
  return n;
}

module.exports = { db, parseLinha, atualizarCatalogo, gravarLeituras, outraVersao, LEITURAS_VERSAO, faixa5min };
