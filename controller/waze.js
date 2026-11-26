// Waze Traffic View — leituras gravadas no banco (tabelas waze_*) por controller/wazeColetor.js.
// Este controller só faz SELECT.
const express = require('express');
const fs = require('fs');
const path = require('path');
const { eAdmin } = require('../middlewares/auth');
const db = require('../models/db');

const router = express.Router();
const TZ_SQL = "AT TIME ZONE 'America/Sao_Paulo'";

// Catálogo { id: { id, name, fromName, toName, length, line, primeiraVez, ultimaVez } }
async function lerCatalogo(ids) {
  const rows = await db.query(
    `SELECT id, name, from_name, to_name, length, line, primeira_vez, ultima_vez FROM waze_rotas
      ${ids ? 'WHERE id IN (:ids)' : ''}`,
    { replacements: { ids: ids || [] }, type: db.QueryTypes.SELECT },
  );
  return Object.fromEntries(rows.map((r) => [r.id, {
    id: r.id, name: r.name, fromName: r.from_name, toName: r.to_name, length: r.length, line: r.line || [],
    primeiraVez: new Date(r.primeira_vez).getTime(), ultimaVez: new Date(r.ultima_vez).getTime(),
  }]));
}

// Leituras de UMA rota entre `desde` e `ate` (ms), no formato das coletas:
// [{ coletadoEm, rotas: [{ id, time, historicTime, length, jamLevel }], ausentes: [id] }]
async function lerLeituras(id, desde = 0, ate = Date.now() + 60000) {
  const rows = await db.query(
    `SELECT coletado_em, time_s, historic_time_s, length_m, jam_level, situacao FROM waze_leituras
      WHERE rota_id = :id AND coletado_em >= :desde AND coletado_em < :ate ORDER BY coletado_em`,
    { replacements: { id, desde: new Date(desde), ate: new Date(ate) }, type: db.QueryTypes.SELECT },
  );
  return rows.map((r) => {
    const coletadoEm = new Date(r.coletado_em).getTime();
    return r.situacao === 'ausente'
      ? { coletadoEm, rotas: [], ausentes: [id] }
      : { coletadoEm, rotas: [{ id, time: r.time_s, historicTime: r.historic_time_s, length: r.length_m, jamLevel: r.jam_level }], ausentes: [] };
  });
}

// Rota editada no Waze muda de extensão: leituras com outra extensão são de outra versão
// do traçado e ficam de fora. Leitura sem dados (length 0) não tem como comparar — entra.
function mesmaVersao(cat, r) {
  if (!cat?.length || !r.length) return true;
  return Math.abs(r.length - cat.length) <= cat.length * 0.02;
}
function mediana(v) {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

const MESMA_VERSAO_SQL = '(l.length_m IS NULL OR l.length_m = 0 OR c.length IS NULL OR abs(l.length_m - c.length) <= c.length * 0.02)';

// GET /api/waze/rotas?dias=1 — catálogo + resumo de cada rota no período (contas feitas no banco)
router.get('/rotas', eAdmin, async (req, res) => {
  const dias = Number(req.query.dias) || 0;
  const desde = new Date(dias > 0 ? Date.now() - dias * 24 * 3600 * 1000 : 0);
  const base = `FROM waze_leituras l JOIN waze_rotas c ON c.id = l.rota_id WHERE l.coletado_em >= :desde AND ${MESMA_VERSAO_SQL}`;
  const opts = { replacements: { desde }, type: db.QueryTypes.SELECT };
  try {
    const [catalogo, resumo, horas, ultimas, [total]] = await Promise.all([
      lerCatalogo(),
      db.query(`SELECT l.rota_id,
          count(*) FILTER (WHERE situacao = 'ok')::int ok,
          count(*) FILTER (WHERE situacao = 'sem_dados')::int sem_dados,
          count(*) FILTER (WHERE situacao = 'ausente')::int ausente,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY time_s) FILTER (WHERE situacao = 'ok') med,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY historic_time_s) FILTER (WHERE situacao = 'ok' AND historic_time_s > 0) med_hist
        ${base} GROUP BY 1`, opts),
      // soma e contagem por hora do dia — a página calcula a média das horas escolhidas
      db.query(`SELECT l.rota_id, extract(hour from l.coletado_em ${TZ_SQL})::int h,
          coalesce(sum(time_s) FILTER (WHERE situacao = 'ok'), 0)::int s,
          count(*) FILTER (WHERE situacao = 'ok')::int n,
          coalesce(sum(historic_time_s) FILTER (WHERE situacao = 'ok' AND historic_time_s > 0), 0)::int sh,
          count(*) FILTER (WHERE situacao = 'ok' AND historic_time_s > 0)::int nh
        ${base} GROUP BY 1, 2`, opts),
      db.query(`SELECT DISTINCT ON (l.rota_id) l.rota_id, l.coletado_em, time_s, historic_time_s, length_m, jam_level
        ${base} AND situacao <> 'ausente' ORDER BY l.rota_id, l.coletado_em DESC`, opts),
      db.query(`SELECT count(DISTINCT update_time)::int n, min(coletado_em) primeira, max(coletado_em) ultima
        FROM waze_leituras WHERE coletado_em >= :desde`, opts),
    ]);

    const porId = Object.fromEntries(resumo.map((r) => [r.rota_id, r]));
    const ultimaPorId = Object.fromEntries(ultimas.map((u) => [u.rota_id, u]));
    const horasPorId = {};
    for (const x of horas) {
      (horasPorId[x.rota_id] ||= Array.from({ length: 24 }, () => ({ s: 0, n: 0, sh: 0, nh: 0 })))[x.h] = { s: x.s, n: x.n, sh: x.sh, nh: x.nh };
    }

    const rotas = Object.values(catalogo).map((c) => {
      const s = porId[c.id] || { ok: 0, sem_dados: 0, ausente: 0, med: null, med_hist: null };
      const u = ultimaPorId[c.id];
      return {
        id: c.id,
        name: c.name,
        fromName: c.fromName,
        toName: c.toName,
        length: c.length,
        primeiraVez: c.primeiraVez,
        ultimaVez: c.ultimaVez,
        // só as pontas do traçado ([lat, lng]) — para abrir a rota no Waze
        origem: c.line?.[0] || null,
        destino: c.line?.[c.line.length - 1] || null,
        leituras: s.ok + s.sem_dados + s.ausente,
        ok: s.ok,
        semDados: s.sem_dados,
        ausente: s.ausente,
        medianaTempo: s.med != null ? Math.round(s.med) : null,
        medianaHistorico: s.med_hist != null ? Math.round(s.med_hist) : null,
        ultima: u ? { id: c.id, time: u.time_s, historicTime: u.historic_time_s, length: u.length_m, jamLevel: u.jam_level, coletadoEm: new Date(u.coletado_em).getTime() } : null,
        porHora: horasPorId[c.id] || Array.from({ length: 24 }, () => ({ s: 0, n: 0, sh: 0, nh: 0 })),
      };
    }).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR'));

    res.json({
      rotas,
      totalLeituras: total?.n || 0,
      primeiraLeitura: total?.primeira ? new Date(total.primeira).getTime() : null,
      ultimaLeitura: total?.ultima ? new Date(total.ultima).getTime() : null,
    });
  } catch (err) {
    console.error('[waze] rotas:', err.message);
    res.status(500).json({ erro: true, mensagem: 'Erro ao ler as rotas do Waze.' });
  }
});

// GET /api/waze/serie/:id?dias=1 — todas as leituras de uma rota, com status
router.get('/serie/:id', eAdmin, async (req, res) => {
  const dias = Number(req.query.dias) || 0;
  const { id } = req.params;
  try {
    const catalogo = await lerCatalogo([id]);
    if (!catalogo[id]) return res.status(404).json({ erro: true, mensagem: 'Rota não encontrada.' });

    const pontos = [];
    for (const l of await lerLeituras(id, dias > 0 ? Date.now() - dias * 24 * 3600 * 1000 : 0)) {
      const r = l.rotas[0];
      if (r && !mesmaVersao(catalogo[id], r)) continue; // leitura de antes da rota ser editada no Waze
      if (r) {
        pontos.push({
          t: l.coletadoEm,
          time: r.time > 0 ? r.time : null,
          historicTime: r.historicTime > 0 ? r.historicTime : null,
          jamLevel: r.jamLevel,
          status: r.time > 0 ? 'ok' : 'semDados',
        });
      } else {
        pontos.push({ t: l.coletadoEm, time: null, historicTime: null, jamLevel: null, status: 'ausente' });
      }
    }
    const { line, ...rota } = catalogo[id]; // traçado não é usado na página
    res.json({ rota, pontos });
  } catch (err) {
    console.error('[waze] serie:', err.message);
    res.status(500).json({ erro: true, mensagem: 'Erro ao ler as leituras da rota.' });
  }
});

// ─── Antes × depois da obra ─────────────────────────────────────────────────
// waze/comparacoes.json liga uma rota do Google (banco) a uma rota do Waze:
//   antes  = Google nas 4 semanas anteriores à data da obra (só SELECT no banco)
//   depois = Waze a partir da data da obra (arquivos locais)
// Compara o tempo total de origem a destino — a extensão muda justamente por causa da obra.
const SEMANAS_ANTES = 4;
const TZ = 'America/Sao_Paulo';
const fmtSP = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: 'numeric', hourCycle: 'h23', weekday: 'short' });

// faixa = intervalo de 5 min do dia (0 = 00:00, 1 = 00:05 … 287 = 23:55) — mesmo ritmo da coleta
function horaETipo(ms) {
  const p = Object.fromEntries(fmtSP.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const h = Number(p.hour);
  return { h, faixa: h * 12 + Math.floor(Number(p.minute) / 5), tipo: ['Sat', 'Sun'].includes(p.weekday) ? 'fds' : 'util' };
}

const minutos = (seg) => Math.round((seg / 60) * 10) / 10;

async function antesGoogle(viaId, inicio, fim) {
  const db = require('../models/db');
  const tz = `AT TIME ZONE '${TZ}'`;
  const minExpr = `(COALESCE(substring(tempo from '(\\d+)\\s*h')::int, 0) * 60 + COALESCE(substring(tempo from '(\\d+)\\s*min')::int, 0))`;
  const tipoExpr = `CASE WHEN extract(isodow from leitura ${tz}) <= 5 THEN 'util' ELSE 'fds' END`;
  const base = `FROM (SELECT leitura, km, ${minExpr} AS min FROM tempovias
                 WHERE "viaId" = :viaId AND leitura >= :inicio AND leitura < :fim) x WHERE min > 0`;
  const opts = { replacements: { viaId, inicio, fim }, type: db.QueryTypes.SELECT };
  const [porHora, porFaixa, porTipo, kmModa] = await Promise.all([
    db.query(`SELECT extract(hour from leitura ${tz})::int h, ${tipoExpr} tipo,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY min) med, avg(min) media, count(*)::int n ${base} GROUP BY 1, 2`, opts),
    db.query(`SELECT (extract(hour from leitura ${tz}) * 12 + floor(extract(minute from leitura ${tz}) / 5))::int faixa, ${tipoExpr} tipo,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY min) med, count(*)::int n ${base} GROUP BY 1, 2`, opts),
    db.query(`SELECT ${tipoExpr} tipo, percentile_cont(0.5) WITHIN GROUP (ORDER BY min) med, count(*)::int n ${base} GROUP BY 1`, opts),
    db.query(`SELECT mode() WITHIN GROUP (ORDER BY km) km ${base}`, opts),
  ]);
  return { porHora, porFaixa, porTipo, km: kmModa[0]?.km || null };
}

async function depoisWaze(wazeId, cat, desde) {
  const tempos = { util: {}, fds: {} };
  const temposFaixa = { util: {}, fds: {} };
  const todos = { util: [], fds: [] };
  let primeira = null;
  for (const l of await lerLeituras(wazeId, desde)) {
    const r = l.rotas[0];
    if (!r || !(r.time > 0) || !mesmaVersao(cat, r)) continue;
    const { h, faixa, tipo } = horaETipo(l.coletadoEm);
    (tempos[tipo][h] ||= []).push(r.time);
    (temposFaixa[tipo][faixa] ||= []).push(r.time);
    todos[tipo].push(r.time);
    primeira ??= l.coletadoEm;
  }
  return { tempos, temposFaixa, todos, primeira };
}

router.get('/comparacoes', eAdmin, async (req, res) => {
  let config = [];
  try { config = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'waze', 'comparacoes.json'), 'utf8')); } catch { /* sem config */ }
  const catalogo = await lerCatalogo();
  const Rotasvia = require('../models/rotasvia');

  try {
    const comparacoes = await Promise.all(config.map(async (c) => {
      const obra = new Date(`${c.dataObra}T00:00:00-03:00`);
      const inicioAntes = new Date(obra.getTime() - SEMANAS_ANTES * 7 * 24 * 3600 * 1000);
      const google = await Rotasvia.findByPk(c.googleRotaId, { attributes: ['id', 'name', 'url', 'geometry'] });
      const cat = catalogo[c.wazeRotaId];
      const antes = await antesGoogle(c.googleRotaId, inicioAntes, obra);
      const depois = await depoisWaze(c.wazeRotaId, cat, obra.getTime());

      const porTipo = {};
      for (const tipo of ['util', 'fds']) {
        const horas = Array.from({ length: 24 }, (_, h) => {
          const a = antes.porHora.find((x) => x.h === h && x.tipo === tipo);
          const d = depois.tempos[tipo][h] || [];
          return {
            h,
            antes: a ? Number(a.med) : null,
            nAntes: a?.n || 0,
            depois: d.length ? minutos(mediana(d)) : null,
            nDepois: d.length,
            mediaAntes: a ? Number(a.media) : null,
            mediaDepois: d.length ? d.reduce((x, y) => x + y, 0) / d.length / 60 : null,
          };
        });
        const faixas = Array.from({ length: 288 }, (_, f) => {
          const a = antes.porFaixa.find((x) => x.faixa === f && x.tipo === tipo);
          const d = depois.temposFaixa[tipo][f] || [];
          return {
            f,
            antes: a ? Number(a.med) : null,
            nAntes: a?.n || 0,
            depois: d.length ? minutos(mediana(d)) : null,
            nDepois: d.length,
          };
        });
        const ta = antes.porTipo.find((x) => x.tipo === tipo);
        porTipo[tipo] = {
          horas,
          faixas,
          antes: { mediana: ta ? Number(ta.med) : null, n: ta?.n || 0 },
          depois: { mediana: depois.todos[tipo].length ? minutos(mediana(depois.todos[tipo])) : null, n: depois.todos[tipo].length },
        };
      }

      return {
        nome: c.nome,
        inicioObra: c.inicioObra || null,
        dataObra: c.dataObra,
        inicioAntes: inicioAntes.toISOString(),
        google: { id: c.googleRotaId, name: google?.name || `Rota ${c.googleRotaId} (não encontrada)`, km: antes.km, url: google?.url || null, geometry: google?.geometry || null },
        waze: { id: c.wazeRotaId, name: cat?.name || 'Rota Waze ainda não coletada', length: cat?.length || null, primeiraLeitura: depois.primeira, line: cat?.line || [] },
        util: porTipo.util,
        fds: porTipo.fds,
      };
    }));
    res.json({ comparacoes, semanasAntes: SEMANAS_ANTES });
  } catch (err) {
    console.error('[waze] comparacoes:', err.message);
    res.status(500).json({ erro: true, mensagem: 'Erro ao montar a comparação.' });
  }
});

// ─── Gráfico por recorte: dia da semana ou data específica ──────────────────
// Três períodos (datas em waze/comparacoes.json):
//   antes   = Google nas 8 semanas anteriores ao início da obra
//   durante = Google nas 8 semanas anteriores à inauguração (sem passar do início da obra)
//   depois  = Waze desde a inauguração
// Feriados (tabela dias_nao_uteis) ficam fora das referências. Banco: só SELECT.
const SEMANAS_REF = 8;
const SEMANA_MS = 7 * 24 * 3600 * 1000;
const dataSP = (iso) => new Date(`${iso}T00:00:00-03:00`);
const diaSP = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: TZ });
const quantil = (s, q) => { // s ordenado
  if (!s.length) return null;
  const pos = (s.length - 1) * q;
  const b = Math.floor(pos);
  return s[b + 1] !== undefined ? s[b] + (pos - b) * (s[b + 1] - s[b]) : s[b];
};
const arred = (v) => (v == null ? null : Math.round(v * 10) / 10);

// Agrupa [{ ms, min }] em baldes (hora ou faixa de 5 min) → mediana, p25, p75, n
function agrupar(leituras, gran) {
  const baldes = {};
  for (const { ms, min } of leituras) {
    const { h, faixa } = horaETipo(ms);
    (baldes[gran === 'faixa' ? faixa : h] ||= []).push(min);
  }
  const out = {};
  for (const [k, v] of Object.entries(baldes)) {
    const s = v.sort((a, b) => a - b);
    out[k] = { med: arred(quantil(s, 0.5)), p25: arred(quantil(s, 0.25)), p75: arred(quantil(s, 0.75)), n: s.length };
  }
  return out;
}

// Leituras do Google (minutos) numa janela, já filtradas pelo recorte
async function leiturasGoogle(viaId, inicio, fim, filtro, feriados) {
  if (!(inicio < fim)) return [];
  const db = require('../models/db');
  const minExpr = `(COALESCE(substring(tempo from '(\\d+)\\s*h')::int, 0) * 60 + COALESCE(substring(tempo from '(\\d+)\\s*min')::int, 0))`;
  const rows = await db.query(
    `SELECT leitura, ${minExpr} AS min FROM tempovias
      WHERE "viaId" = :viaId AND leitura >= :inicio AND leitura < :fim`,
    { replacements: { viaId, inicio, fim }, type: db.QueryTypes.SELECT },
  );
  return rows
    .map((r) => ({ ms: new Date(r.leitura).getTime(), min: Number(r.min) }))
    .filter((r) => r.min > 0 && filtro(r.ms, feriados));
}

async function leiturasWaze(wazeId, cat, inicio, fim, filtro, feriados) {
  const out = [];
  for (const l of await lerLeituras(wazeId, inicio, fim)) {
    const r = l.rotas[0];
    if (!r || !(r.time > 0) || !mesmaVersao(cat, r) || !filtro(l.coletadoEm, feriados)) continue;
    out.push({ ms: l.coletadoEm, min: r.time / 60 });
  }
  return out;
}

const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const fmtDow = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' });
const dowSP = (ms) => DOW[fmtDow.format(new Date(ms))];

router.get('/comparacoes/:i/grafico', eAdmin, async (req, res) => {
  let config = [];
  try { config = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'waze', 'comparacoes.json'), 'utf8')); } catch { /* sem config */ }
  const c = config[Number(req.params.i)];
  if (!c) return res.status(404).json({ erro: true, mensagem: 'Comparação não encontrada.' });

  const gran = req.query.gran === 'faixa' ? 'faixa' : 'hora';
  const data = /^\d{4}-\d{2}-\d{2}$/.test(req.query.data || '') ? req.query.data : null;
  const dow = data ? dowSP(dataSP(data).getTime() + 12 * 3600 * 1000) : Number(req.query.dow);
  if (!(dow >= 0 && dow <= 6)) return res.status(400).json({ erro: true, mensagem: 'Informe o dia da semana ou a data.' });

  try {
    const db = require('../models/db');
    const fer = await db.query('SELECT data, descricao FROM dias_nao_uteis', { type: db.QueryTypes.SELECT });
    const feriados = new Map(fer.map((f) => [String(f.data).slice(0, 10), f.descricao]));
    // Referência: mesmo dia da semana, sem feriados (e sem a própria data escolhida)
    const filtroRef = (ms, fer) => dowSP(ms) === dow && !fer.has(diaSP(ms)) && diaSP(ms) !== data;

    const inauguracao = dataSP(c.dataObra).getTime();
    const inicioObra = c.inicioObra ? dataSP(c.inicioObra).getTime() : null;
    const janelas = {
      antes: inicioObra ? [inicioObra - SEMANAS_REF * SEMANA_MS, inicioObra] : [0, 0],
      durante: [Math.max(inicioObra ?? 0, inauguracao - SEMANAS_REF * SEMANA_MS), inauguracao],
      depois: [inauguracao, Date.now()],
    };
    const cat = (await lerCatalogo([c.wazeRotaId]))[c.wazeRotaId];

    const [antes, durante] = await Promise.all([
      leiturasGoogle(c.googleRotaId, new Date(janelas.antes[0]), new Date(janelas.antes[1]), filtroRef, feriados),
      leiturasGoogle(c.googleRotaId, new Date(janelas.durante[0]), new Date(janelas.durante[1]), filtroRef, feriados),
    ]);
    const depois = await leiturasWaze(c.wazeRotaId, cat, janelas.depois[0], janelas.depois[1], filtroRef, feriados);

    // Data específica: leituras reais daquele dia (Google antes da inauguração, Waze depois)
    let dia = null;
    let leiturasDia = [];
    if (data) {
      const ini = dataSP(data).getTime();
      const fim = ini + 24 * 3600 * 1000;
      const fonte = ini >= inauguracao ? 'waze' : 'google';
      const todos = () => true;
      leiturasDia = fonte === 'waze'
        ? await leiturasWaze(c.wazeRotaId, cat, ini, fim, todos, feriados)
        : await leiturasGoogle(c.googleRotaId, new Date(ini), new Date(fim), todos, feriados);
      dia = { data, fonte, feriado: feriados.get(data) || null, n: leiturasDia.length };
    }

    const resumo = (lista, [de, ate]) => {
      const dias = new Set(lista.map((l) => diaSP(l.ms)));
      return { n: lista.length, dias: dias.size, de: de ? new Date(de).toISOString() : null, ate: ate ? new Date(ate).toISOString() : null };
    };

    const g = { antes: agrupar(antes, gran), durante: agrupar(durante, gran), depois: agrupar(depois, gran), dia: agrupar(leiturasDia, gran) };
    const total = gran === 'faixa' ? 288 : 24;
    const pontos = Array.from({ length: total }, (_, x) => ({
      x,
      antes: g.antes[x]?.med ?? null, antesFaixa: g.antes[x] ? [g.antes[x].p25, g.antes[x].p75] : null, nAntes: g.antes[x]?.n || 0,
      durante: g.durante[x]?.med ?? null, duranteFaixa: g.durante[x] ? [g.durante[x].p25, g.durante[x].p75] : null, nDurante: g.durante[x]?.n || 0,
      depois: g.depois[x]?.med ?? null, nDepois: g.depois[x]?.n || 0,
      dia: g.dia[x]?.med ?? null, nDia: g.dia[x]?.n || 0,
    }));

    res.json({
      dow,
      gran,
      semanas: SEMANAS_REF,
      periodos: { antes: resumo(antes, janelas.antes), durante: resumo(durante, janelas.durante), depois: resumo(depois, janelas.depois) },
      dia,
      pontos,
    });
  } catch (err) {
    console.error('[waze] grafico:', err.message);
    res.status(500).json({ erro: true, mensagem: 'Erro ao montar o gráfico.' });
  }
});

// ─── Comparação livre: qualquer rota do Google × qualquer rota do Waze ─────
// GET /api/waze/dia?fonte=google|waze&id=&data=AAAA-MM-DD — média por hora de um dia.
// Google: tempovias (só SELECT); Waze: arquivos locais. Minutos.
router.get('/dia', eAdmin, async (req, res) => {
  const { fonte, id } = req.query;
  const data = /^\d{4}-\d{2}-\d{2}$/.test(req.query.data || '') ? req.query.data : null;
  if (!data || !id || !['google', 'waze'].includes(fonte)) {
    return res.status(400).json({ erro: true, mensagem: 'Informe fonte, rota e data.' });
  }
  try {
    const db = require('../models/db');
    const ini = dataSP(data).getTime();
    const fim = ini + 24 * 3600 * 1000;
    const todos = () => true;
    let leituras;
    if (fonte === 'waze') {
      const cat = (await lerCatalogo([id]))[id];
      if (!cat) return res.status(404).json({ erro: true, mensagem: 'Rota do Waze não encontrada.' });
      leituras = await leiturasWaze(id, cat, ini, fim, todos);
    } else {
      leituras = await leiturasGoogle(Number(id), new Date(ini), new Date(fim), todos);
    }
    const fer = await db.query('SELECT descricao FROM dias_nao_uteis WHERE data = :data',
      { replacements: { data }, type: db.QueryTypes.SELECT });

    const horas = Array.from({ length: 24 }, (_, h) => ({ h, soma: 0, n: 0 }));
    for (const { ms, min } of leituras) { const { h } = horaETipo(ms); horas[h].soma += min; horas[h].n++; }
    res.json({
      data,
      feriado: fer[0]?.descricao || null,
      n: leituras.length,
      horas: horas.map(({ h, soma, n }) => ({ h, media: n ? soma / n : null, n })),
    });
  } catch (err) {
    console.error('[waze] dia:', err.message);
    res.status(500).json({ erro: true, mensagem: 'Erro ao ler as leituras do dia.' });
  }
});

// GET /api/waze/linha/:id — traçado da rota do Waze ([lat, lng]) para o mini mapa
router.get('/linha/:id', eAdmin, async (req, res) => {
  const c = (await lerCatalogo([req.params.id]))[req.params.id];
  if (!c) return res.status(404).json({ erro: true, mensagem: 'Rota não encontrada.' });
  res.json({ line: c.line || [] });
});

module.exports = router;
