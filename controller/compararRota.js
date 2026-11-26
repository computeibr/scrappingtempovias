// Antes × depois de uma rota do Google: compara a rota com ela mesma em dois períodos.
// Banco: só SELECT (tempovias ou waze_*, + dias_nao_uteis). Rotas do Waze: só Admin.
const express = require('express');
const { eAdmin, soAdmin } = require('../middlewares/auth');
const rotasVisiveis = require('../utils/rotasVisiveis');

const router = express.Router();
const TZ = 'America/Sao_Paulo';
const MIN_EXPR = `(COALESCE(substring(tempo from '(\\d+)\\s*h')::int, 0) * 60 + COALESCE(substring(tempo from '(\\d+)\\s*min')::int, 0))`;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const VIA_LIVRE = [0, 1, 2, 3, 4]; // madrugada: referência de via livre
const CONGESTIONADA = 1.5; // hora com média ≥ 1,5× a via livre

const arred = (v) => (v == null ? null : Math.round(v * 10) / 10);
const media = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const quantil = (v, q) => {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const b = Math.floor(pos);
  return s[b + 1] !== undefined ? s[b] + (pos - b) * (s[b + 1] - s[b]) : s[b];
};
const lista = (txt, max) => String(txt || '').split(',').filter((x) => x !== '').map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= max);

// Indicadores de um período a partir das leituras já filtradas por dia da semana/feriado
// Distância mais frequente — leitura com outra distância = Google mandou por outro caminho
function modaKm(leituras) {
  const cont = {};
  for (const l of leituras) cont[l.km] = (cont[l.km] || 0) + 1;
  return Object.entries(cont).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

function resumirPeriodo(leituras, horas) {
  const kmModa = modaKm(leituras);
  const porHora = Array.from({ length: 24 }, () => []);
  for (const l of leituras) porHora[l.h].push(l.min);
  const sel = leituras.filter((l) => horas.includes(l.h));
  const tempos = sel.map((l) => l.min);

  const horasRes = porHora.map((v, h) => ({
    h, media: arred(media(v)), p25: arred(quantil(v, 0.25)), p75: arred(quantil(v, 0.75)), p90: arred(quantil(v, 0.9)), n: v.length,
  }));
  const viaLivre = media(VIA_LIVRE.flatMap((h) => porHora[h]));
  const comMedia = horasRes.filter((x) => x.n);
  const pico = comMedia.length ? comMedia.reduce((a, b) => (b.media > a.media ? b : a)) : null;

  const porDia = {};
  for (const l of sel) (porDia[l.d] ||= []).push(l.min);
  const dias = Object.entries(porDia).map(([d, v]) => ({ d, media: arred(media(v)), n: v.length }));

  return {
    n: tempos.length,
    km: kmModa,
    dias: dias.length,
    media: arred(media(tempos)),
    p90: arred(quantil(tempos, 0.9)),
    viaLivre: arred(viaLivre),
    indice: viaLivre && tempos.length ? Math.round((media(tempos) / viaLivre) * 10) / 10 : null,
    horasCongestionadas: viaLivre ? comMedia.filter((x) => x.media >= viaLivre * CONGESTIONADA).length : null,
    pico: pico ? { h: pico.h, media: pico.media } : null,
    desvioPct: kmModa && sel.length ? Math.round((sel.filter((l) => l.km !== kmModa).length / sel.length) * 1000) / 10 : null,
    piores: [...dias].sort((a, b) => b.media - a.media).slice(0, 3),
    horas: horasRes,
  };
}

// Filtros comuns às duas fontes
function lerFiltros(req) {
  const { aIni, aFim, bIni, bFim } = req.query;
  if (![aIni, aFim, bIni, bFim].every((d) => ISO.test(d || '')) || aIni > aFim || bIni > bFim) {
    return { erro: 'Informe o início e o fim de cada período.' };
  }
  const dias = lista(req.query.dias, 6);
  const horas = lista(req.query.horas, 23);
  if (!dias.length || !horas.length) return { erro: 'Escolha ao menos um dia da semana e uma hora.' };
  return {
    aIni, aFim, bIni, bFim, dias, horas,
    incluirFeriados: req.query.feriados === '1',
    inicio: aIni < bIni ? aIni : bIni,
    fim: aFim > bFim ? aFim : bFim,
  };
}

async function lerFeriados(db, inicio, fim) {
  const fer = await db.query("SELECT to_char(data, 'YYYY-MM-DD') d, descricao FROM dias_nao_uteis WHERE data BETWEEN :inicio AND :fim",
    { replacements: { inicio, fim }, type: db.QueryTypes.SELECT });
  return new Map(fer.map((f) => [f.d, f.descricao]));
}

// Contas iguais para Google e Waze. rows: [{ d, dow, h, min, km }]
function montarComparacao(f, rows, feriados) {
  const { aIni, aFim, bIni, bFim, dias, horas, incluirFeriados } = f;
  const valeDia = (r) => dias.includes(r.dow) && (incluirFeriados || !feriados.has(r.d));
  const leituras = rows.filter((r) => r.min > 0 && valeDia(r));

  const noPeriodo = (ini, fimP) => leituras.filter((l) => l.d >= ini && l.d <= fimP);
  const antes = resumirPeriodo(noPeriodo(aIni, aFim), horas);
  const depois = resumirPeriodo(noPeriodo(bIni, bFim), horas);

  // Normalidade: média de cada hora escolhida do depois contra a faixa comum (p25–p75) do antes
  const normalidade = { acima: 0, abaixo: 0, dentro: 0 };
  for (const h of horas) {
    const a = antes.horas[h];
    const d = depois.horas[h];
    if (!a.n || !d.n) continue;
    if (d.media > a.p75) normalidade.acima++;
    else if (d.media < a.p25) normalidade.abaixo++;
    else normalidade.dentro++;
  }

  // Média diária (horas escolhidas) do início ao fim — mostra a evolução entre os períodos
  const porDia = {};
  for (const l of leituras) if (horas.includes(l.h)) (porDia[l.d] ||= []).push(l.min);
  const serie = Object.keys(porDia).sort().map((d) => ({
    d,
    media: arred(media(porDia[d])),
    n: porDia[d].length,
    periodo: d >= aIni && d <= aFim ? 'antes' : d >= bIni && d <= bFim ? 'depois' : null,
    feriado: feriados.get(d) || null,
  }));

  return { antes, depois, normalidade, serie, valeDia };
}

// GET /api/comparar-rota/waze/:id — mesma comparação com uma rota do Waze (só Admin; leituras em segundos)
router.get('/waze/:id', soAdmin, async (req, res) => {
  const f = lerFiltros(req);
  if (f.erro) return res.status(400).json({ erro: true, mensagem: f.erro });
  const { id } = req.params;
  try {
    const db = require('../models/db');
    const [rota] = await db.query('SELECT id, name, length FROM waze_rotas WHERE id = :id',
      { replacements: { id }, type: db.QueryTypes.SELECT });
    if (!rota) return res.status(404).json({ erro: true, mensagem: 'Rota do Waze não encontrada.' });

    const tz = `AT TIME ZONE '${TZ}'`;
    const [rows, edicoes, feriados] = await Promise.all([
      db.query(
        `SELECT to_char(coletado_em ${tz}, 'YYYY-MM-DD') d, extract(dow from coletado_em ${tz})::int dow,
                extract(hour from coletado_em ${tz})::int h, situacao, time_s, historic_time_s, length_m
           FROM waze_leituras
          WHERE rota_id = :id
            AND coletado_em >= (:inicio::date)::timestamp ${tz}
            AND coletado_em <  ((:fim::date + 1)::timestamp ${tz})`,
        { replacements: { id, inicio: f.inicio, fim: f.fim }, type: db.QueryTypes.SELECT },
      ),
      // Edições do traçado no Waze dentro do intervalo (a primeira versão não conta como edição)
      db.query(
        `SELECT desde, length FROM waze_rota_versoes
          WHERE rota_id = :id AND desde > (SELECT min(desde) FROM waze_rota_versoes WHERE rota_id = :id)
            AND desde >= (:inicio::date)::timestamp ${tz} AND desde < ((:fim::date + 1)::timestamp ${tz})
          ORDER BY desde`,
        { replacements: { id, inicio: f.inicio, fim: f.fim }, type: db.QueryTypes.SELECT },
      ),
      lerFeriados(db, f.inicio, f.fim),
    ]);

    // Distância como texto ("2,39 km"), para o aviso de caminho mudado e os desvios funcionarem igual ao Google
    const km = (m) => (m > 0 ? `${(m / 1000).toFixed(2).replace('.', ',')} km` : null);
    const ok = rows.filter((r) => r.situacao === 'ok')
      .map((r) => ({ d: r.d, dow: r.dow, h: r.h, min: r.time_s / 60, km: km(r.length_m) }));
    const c = montarComparacao(f, ok, feriados);

    // Só no Waze: tempo típico calculado pelo Waze e % de leituras em que a rota sumiu do feed (free flow)
    const extras = (ini, fimP) => {
      const sel = rows.filter((r) => r.d >= ini && r.d <= fimP && f.horas.includes(r.h) && c.valeDia(r));
      const hist = sel.filter((r) => r.situacao === 'ok' && r.historic_time_s > 0).map((r) => r.historic_time_s / 60);
      const comDado = sel.filter((r) => r.situacao === 'ok' || r.situacao === 'ausente');
      return {
        tipico: arred(media(hist)),
        ausentePct: comDado.length ? Math.round((comDado.filter((r) => r.situacao === 'ausente').length / comDado.length) * 1000) / 10 : null,
      };
    };
    Object.assign(c.antes, extras(f.aIni, f.aFim));
    Object.assign(c.depois, extras(f.bIni, f.bFim));

    const { valeDia, ...resto } = c;
    res.json({
      fonte: 'waze',
      rota: { id: rota.id, name: rota.name },
      edicoes: edicoes.map((e) => ({ desde: e.desde, km: km(e.length) })),
      ...resto,
    });
  } catch (err) {
    console.error('[comparar-rota/waze]', err.message);
    res.status(500).json({ erro: true, mensagem: 'Erro ao montar a comparação.' });
  }
});

// GET /api/comparar-rota/:id?aIni=&aFim=&bIni=&bFim=&dias=1,2,3,4,5&horas=7,8&feriados=0|1 — rota do Google
router.get('/:id', eAdmin, async (req, res) => {
  const f = lerFiltros(req);
  if (f.erro) return res.status(400).json({ erro: true, mensagem: f.erro });
  const id = Number(req.params.id);
  try {
    const visiveis = await rotasVisiveis(req.userId, req.userRole, { attributes: ['id', 'name', 'url'] });
    const rota = visiveis.find((r) => r.id === id);
    if (!rota) return res.status(404).json({ erro: true, mensagem: 'Rota não encontrada.' });

    const db = require('../models/db');
    const tz = `AT TIME ZONE '${TZ}'`;
    const [rows, feriados] = await Promise.all([
      db.query(
        `SELECT to_char(leitura ${tz}, 'YYYY-MM-DD') d, extract(dow from leitura ${tz})::int dow,
                extract(hour from leitura ${tz})::int h, ${MIN_EXPR} AS min, km
           FROM tempovias
          WHERE "viaId" = :id
            AND leitura >= (:inicio::date)::timestamp ${tz}
            AND leitura <  ((:fim::date + 1)::timestamp ${tz})`,
        { replacements: { id, inicio: f.inicio, fim: f.fim }, type: db.QueryTypes.SELECT },
      ),
      lerFeriados(db, f.inicio, f.fim),
    ]);
    const { valeDia, ...c } = montarComparacao(f, rows, feriados);
    res.json({ fonte: 'google', rota: { id: rota.id, name: rota.name, url: rota.url }, ...c });
  } catch (err) {
    console.error('[comparar-rota]', err.message);
    res.status(500).json({ erro: true, mensagem: 'Erro ao montar a comparação.' });
  }
});

module.exports = router;
