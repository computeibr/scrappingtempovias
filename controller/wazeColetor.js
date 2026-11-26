// Coletor do Waze Traffic View → banco (tabelas waze_*). Carregado pelo app.js quando WAZE_ENABLED=true.
// A cada 5 min, alinhado ao relógio, baixa cada feed de TRAFFICVIEW_URLS e grava catálogo + leituras.
//
// TRAFFICVIEW_URLS=barra=https://...,centro=https://...   (sem nome = "principal"; TRAFFICVIEW_URL também vale)
// A URL fica só no .env: no banco e nos logs aparece apenas o nome do feed.
//
// Failover igual ao ETL do Google: com ETL_FAILOVER=true (VPS) só coleta se a última leitura do Waze
// no banco tiver mais de ETL_FAILOVER_MINUTOS. Computador e VPS gravando a mesma leitura não duplica
// (UNIQUE rota_id + update_time, onde update_time = início da faixa de 5 min da coleta).
const { db, parseLinha, atualizarCatalogo, gravarLeituras } = require('../utils/wazeBanco');

const FAILOVER = process.env.ETL_FAILOVER === 'true';
const FAILOVER_MINUTOS = parseInt(process.env.ETL_FAILOVER_MINUTOS || '10', 10);
const ORIGEM = FAILOVER ? 'vps' : 'local';
const CINCO_MIN = 5 * 60 * 1000;

function lerFeeds() {
  const txt = process.env.TRAFFICVIEW_URLS || process.env.TRAFFICVIEW_URL || '';
  return txt.split(',').map((s) => s.trim()).filter(Boolean).map((item, i) => {
    const m = item.match(/^([\w-]+)=(https?:\/\/.+)$/);
    return m ? { nome: m[1], url: m[2] } : { nome: i === 0 ? 'principal' : `feed${i + 1}`, url: item };
  });
}

const FEEDS = lerFeeds();

// Mensagens de erro nunca devem carregar a URL do feed
const semUrl = (msg) => FEEDS.reduce((m, f) => m.split(f.url).join(`<${f.nome}>`), String(msg));

async function primariaAtiva() {
  const [r] = await db.query('SELECT max(coletado_em) ultima FROM waze_leituras', { type: db.QueryTypes.SELECT });
  return r?.ultima && Date.now() - new Date(r.ultima).getTime() < FAILOVER_MINUTOS * 60 * 1000;
}

async function coletarFeed(feed, agora) {
  const resp = await fetch(feed.url, { signal: AbortSignal.timeout(60000) });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const dados = await resp.json();
  const rotas = dados.routes || [];

  return db.transaction(async (transaction) => {
    await atualizarCatalogo(feed.nome, rotas.map((r) => ({
      id: r.id, name: r.name, fromName: r.fromName, toName: r.toName, length: r.length, line: parseLinha(r.line),
    })), agora, transaction);

    // Rota do catálogo deste feed que não veio nesta coleta = ausente (hipótese: free flow)
    const presentes = new Set(rotas.map((r) => String(r.id)));
    const doFeed = await db.query('SELECT id FROM waze_rotas WHERE feed = :feed',
      { replacements: { feed: feed.nome }, type: db.QueryTypes.SELECT, transaction });
    const ausentes = doFeed.map((r) => r.id).filter((id) => !presentes.has(id));

    const gravadas = await gravarLeituras({
      coletadoEm: agora,
      rotas: rotas.map((r) => ({ id: r.id, time: r.time, historicTime: r.historicTime, length: r.length, jamLevel: r.jamLevel })),
      ausentes,
    }, transaction);
    return { rotas: rotas.length, semDados: rotas.filter((r) => !r.time).length, ausentes: ausentes.length, gravadas };
  });
}

let rodando = false;
async function ciclo() {
  if (rodando) return;
  rodando = true;
  const agora = Date.now();
  const hora = new Date(agora).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  try {
    if (FAILOVER && await primariaAtiva()) return; // computador coletando: VPS não faz nada
    for (const feed of FEEDS) {
      try {
        const r = await coletarFeed(feed, agora);
        console.log(`Leituras waze: ok (${hora} ${feed.nome}: ${r.rotas} rotas, ${r.semDados} sem dados, ${r.ausentes} ausentes, ${r.gravadas} leituras novas) [${ORIGEM}]`);
      } catch (err) {
        console.error(`Leituras waze: FALHA (${hora} ${feed.nome}: ${semUrl(err.message)}) [${ORIGEM}]`);
      }
    }
  } catch (err) {
    console.error(`[waze] ${hora} erro: ${semUrl(err.message)}`);
  } finally {
    rodando = false;
  }
}

if (!FEEDS.length) {
  console.warn('[waze] WAZE_ENABLED=true mas TRAFFICVIEW_URLS não está definida — coletor do Waze desligado.');
} else {
  ciclo();
  setTimeout(() => { ciclo(); setInterval(ciclo, CINCO_MIN); }, CINCO_MIN - (Date.now() % CINCO_MIN));
  console.log(`[waze] coletor ativo (${FEEDS.map((f) => f.nome).join(', ')}) — a cada 5 min, gravando no banco. [${ORIGEM}${FAILOVER ? ', só se o computador parar' : ''}]`);
}
