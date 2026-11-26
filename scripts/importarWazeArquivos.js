// Importa para o banco o histórico do Waze gravado em arquivos por scripts/coletarWaze.js
// (waze/trafficview/rotas.json + AAAA-MM-DD.jsonl). Pode rodar mais de uma vez: o que já existe é ignorado.
//
// Uso: node scripts/importarWazeArquivos.js [--simular] [--feed=principal]
//   --simular  só lê os arquivos e mostra o que seria gravado (não conecta no banco)
require('dotenv').config();
const fs = require('fs');
const path = require('path');

const PASTA = path.resolve(__dirname, '..', 'waze', 'trafficview');
const SIMULAR = process.argv.includes('--simular');
const FEED = (process.argv.find((a) => a.startsWith('--feed=')) || '--feed=principal').split('=')[1];
const outraVersao = (a, b) => a > 0 && b > 0 && Math.abs(a - b) > b * 0.02;
const LEITURAS_VERSAO = 12; // mesma regra do coletor (utils/wazeBanco.js): extensão nova só conta se durar 1 h

function lerArquivos() {
  const catalogo = JSON.parse(fs.readFileSync(path.join(PASTA, 'rotas.json'), 'utf8'));
  const dias = fs.readdirSync(PASTA).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
  const leituras = [];
  for (const f of dias) {
    for (const linha of fs.readFileSync(path.join(PASTA, f), 'utf8').split('\n')) {
      if (!linha.trim()) continue;
      try { leituras.push(JSON.parse(linha)); } catch { /* linha corrompida */ }
    }
  }
  leituras.sort((a, b) => a.coletadoEm - b.coletadoEm);
  return { catalogo, dias, leituras };
}

// Versões do traçado a partir da extensão de cada leitura (o traçado antigo não foi guardado: line NULL).
// Desvio momentâneo (extensão diferente por menos de 1 h) não vira versão.
function montarVersoes(catalogo, leituras) {
  const versoes = {};
  const candidatos = {};
  for (const l of leituras) {
    for (const r of l.rotas) {
      if (!(r.length > 0)) continue;
      const lista = (versoes[r.id] ||= []);
      const ult = lista[lista.length - 1];
      if (!ult) { lista.push({ length: r.length, desde: l.coletadoEm, line: null }); continue; }
      if (!outraVersao(r.length, ult.length)) { delete candidatos[r.id]; continue; }
      const c = candidatos[r.id];
      candidatos[r.id] = c && !outraVersao(r.length, c.length) ? { ...c, n: c.n + 1 } : { length: r.length, desde: l.coletadoEm, n: 1 };
      if (candidatos[r.id].n >= LEITURAS_VERSAO) {
        lista.push({ length: candidatos[r.id].length, desde: candidatos[r.id].desde, line: null });
        delete candidatos[r.id];
      }
    }
  }
  // A versão vigente recebe o traçado atual do catálogo
  for (const [id, lista] of Object.entries(versoes)) {
    const ult = lista[lista.length - 1];
    const cat = catalogo[id];
    if (cat?.line?.length && !outraVersao(ult.length, cat.length)) ult.line = cat.line;
  }
  return versoes;
}

(async () => {
  const { catalogo, dias, leituras } = lerArquivos();
  const versoes = montarVersoes(catalogo, leituras);
  const totalLinhas = leituras.reduce((s, l) => s + l.rotas.length + (l.ausentes || []).length, 0);
  console.log(`Arquivos: ${dias[0]} a ${dias[dias.length - 1]} (${dias.length} dias), ${leituras.length} coletas, ${totalLinhas} leituras de rota.`);
  console.log(`Catálogo: ${Object.keys(catalogo).length} rotas. Versões de traçado: ${Object.values(versoes).flat().length} ` +
    `(rotas editadas: ${Object.entries(versoes).filter(([, v]) => v.length > 1).map(([id]) => catalogo[id]?.name || id).join('; ') || 'nenhuma'}).`);
  if (SIMULAR) { console.log('Simulação: nada foi gravado.'); return; }

  const { db, gravarLeituras } = require('../utils/wazeBanco');
  // 1. Catálogo
  for (const c of Object.values(catalogo)) {
    await db.query(
      `INSERT INTO waze_rotas (id, feed, name, from_name, to_name, length, line, primeira_vez, ultima_vez)
       VALUES (:id, :feed, :name, :fromName, :toName, :length, :line, :primeira, :ultima) ON CONFLICT (id) DO NOTHING`,
      { replacements: { id: String(c.id), feed: FEED, name: c.name || null, fromName: c.fromName || null, toName: c.toName || null,
        length: c.length || null, line: c.line?.length ? JSON.stringify(c.line) : null,
        primeira: new Date(c.primeiraVez), ultima: new Date(c.ultimaVez) } },
    );
  }
  // 2. Versões do traçado
  for (const [id, lista] of Object.entries(versoes)) {
    for (const v of lista) {
      await db.query(
        `INSERT INTO waze_rota_versoes (rota_id, length, line, desde) VALUES (:id, :length, :line, :desde)
         ON CONFLICT (rota_id, desde) DO NOTHING`,
        { replacements: { id: String(id), length: v.length, line: v.line ? JSON.stringify(v.line) : null, desde: new Date(v.desde) } },
      );
    }
  }
  // 3. Leituras (coleta sem updateTime usa coletadoEm como chave)
  let novas = 0;
  for (const [i, l] of leituras.entries()) {
    novas += await gravarLeituras({ ...l, updateTime: l.updateTime || l.coletadoEm });
    if ((i + 1) % 200 === 0) console.log(`  ${i + 1}/${leituras.length} coletas…`);
  }
  console.log(`Importação concluída: ${novas} leituras novas gravadas (as que já existiam foram ignoradas).`);
  await db.close();
})().catch((err) => { console.error('ERRO', err.message); process.exit(1); });
