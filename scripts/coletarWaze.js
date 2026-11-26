// Coletor do Waze Traffic View — roda localmente, NÃO usa o banco de dados.
// A cada 5 min baixa TRAFFICVIEW_URL e grava em waze/trafficview/:
//   AAAA-MM-DD.jsonl  → uma leitura por linha (tempo atual + histórico Waze de cada rota)
//   rotas.json        → catálogo das rotas já vistas (nome, origem/destino, traçado)
//   ultimo.json       → resposta bruta mais recente (para inspeção)
//   bruto/AAAA-MM-DD/HH-MM.json.gz → backup da resposta completa de cada coleta
// Rota que some do feed numa leitura entra em `ausentes` — hipótese: free flow.
//
// Uso: node scripts/coletarWaze.js   (ou npm run waze)

// Sem dependências externas (não precisa de npm install) e sem acesso ao banco.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// Lê só TRAFFICVIEW_URL do .env — nenhuma outra variável (DB, ETL...) é carregada
function lerUrlDoEnv() {
  if (process.env.TRAFFICVIEW_URL) return process.env.TRAFFICVIEW_URL;
  try {
    const linha = fs.readFileSync(path.resolve(__dirname, '..', '.env'), 'utf8')
      .split('\n').map((l) => l.trim()).find((l) => l.startsWith('TRAFFICVIEW_URL='));
    return linha ? linha.slice('TRAFFICVIEW_URL='.length).trim().replace(/^["']|["']$/g, '') : null;
  } catch { return null; }
}

const URL_FEED = lerUrlDoEnv();
const PASTA = path.resolve(__dirname, '..', 'waze', 'trafficview');
const ARQ_ROTAS = path.join(PASTA, 'rotas.json');

if (!URL_FEED) {
  console.error('[waze] TRAFFICVIEW_URL não definida no .env');
  process.exit(1);
}
fs.mkdirSync(PASTA, { recursive: true });

function lerCatalogo() {
  try { return JSON.parse(fs.readFileSync(ARQ_ROTAS, 'utf8')); } catch { return {}; }
}

// Dia local (America/Sao_Paulo) para nomear o arquivo
function diaLocal(ms) {
  return new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
}

function parseLinha(line) {
  try {
    const pts = typeof line === 'string' ? JSON.parse(line) : line;
    return (pts || []).map((p) => [p.y, p.x]); // [lat, lng]
  } catch { return []; }
}

// Backup da resposta completa de cada coleta, compactada (~10x menor):
// bruto/AAAA-MM-DD/HH-MM.json.gz — para reprocessar o que for preciso no futuro
function salvarBackup(texto, ms) {
  const hora = new Date(ms).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).replace(':', '-');
  const pasta = path.join(PASTA, 'bruto', diaLocal(ms));
  fs.mkdirSync(pasta, { recursive: true });
  fs.writeFileSync(path.join(pasta, `${hora}.json.gz`), zlib.gzipSync(texto));
}

// updateTime da última leitura gravada — evita duplicar a leitura ao reiniciar o coletor
function ultimoUpdateGravado() {
  try {
    const linhas = fs.readFileSync(path.join(PASTA, `${diaLocal(Date.now())}.jsonl`), 'utf8').trim().split('\n');
    return JSON.parse(linhas[linhas.length - 1]).updateTime || null;
  } catch { return null; }
}

let ultimoUpdate = ultimoUpdateGravado();

async function coletar() {
  const agora = Date.now();
  try {
    const resp = await fetch(URL_FEED, { signal: AbortSignal.timeout(60000) });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const bruto = await resp.text();
    salvarBackup(bruto, agora);
    const feed = JSON.parse(bruto);
    const rotas = feed.routes || [];

    // Feed não mudou desde a última leitura → não duplica
    if (feed.updateTime && feed.updateTime === ultimoUpdate) {
      console.log(`[waze] ${new Date(agora).toLocaleTimeString('pt-BR')} feed sem atualização, ignorado.`);
      return;
    }
    ultimoUpdate = feed.updateTime;

    // Atualiza catálogo
    const catalogo = lerCatalogo();
    const presentes = new Set();
    for (const r of rotas) {
      presentes.add(r.id);
      const anterior = catalogo[r.id];
      catalogo[r.id] = {
        id: r.id,
        name: r.name,
        fromName: r.fromName,
        toName: r.toName,
        // traçado/comprimento: mantém o último válido (rota sem dados vem com length 0)
        length: r.length || anterior?.length || 0,
        line: (r.length && parseLinha(r.line).length) ? parseLinha(r.line) : (anterior?.line || []),
        primeiraVez: anterior?.primeiraVez || agora,
        ultimaVez: agora,
      };
    }
    fs.writeFileSync(ARQ_ROTAS, JSON.stringify(catalogo));

    const leitura = {
      coletadoEm: agora,
      updateTime: feed.updateTime || null,
      rotas: rotas.map((r) => ({
        id: r.id,
        time: r.time,
        historicTime: r.historicTime,
        length: r.length,
        jamLevel: r.jamLevel,
      })),
      ausentes: Object.keys(catalogo).filter((id) => !presentes.has(id)),
    };
    fs.appendFileSync(path.join(PASTA, `${diaLocal(agora)}.jsonl`), JSON.stringify(leitura) + '\n');
    fs.writeFileSync(path.join(PASTA, 'ultimo.json'), JSON.stringify(feed));

    const semDados = rotas.filter((r) => !r.time).length;
    console.log(`[waze] ${new Date(agora).toLocaleTimeString('pt-BR')} ${rotas.length} rotas, ${semDados} sem dados, ${leitura.ausentes.length} ausentes.`);
  } catch (err) {
    console.error(`[waze] ${new Date(agora).toLocaleTimeString('pt-BR')} falha na coleta: ${err.message}`);
  }
}

// Roda agora e depois a cada 5 min, alinhado ao relógio (:00, :05, :10...)
const CINCO_MIN = 5 * 60 * 1000;
coletar();
setTimeout(() => {
  coletar();
  setInterval(coletar, CINCO_MIN);
}, CINCO_MIN - (Date.now() % CINCO_MIN));
console.log(`[waze] coletor ativo — a cada 5 min, salvando em ${PASTA}`);
