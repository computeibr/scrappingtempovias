// Antes × depois de uma rota do Google: compara a rota com ela mesma em dois períodos.
// Banco: só SELECT (tempovias + dias_nao_uteis).
const express = require('express');
const { eAdmin } = require('../middlewares/auth');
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

// GET /api/comparar-rota/:id?aIni=&aFim=&bIni=&bFim=&dias=1,2,3,4,5&horas=7,8&feriados=0|1
router.get('/:id', eAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const { aIni, aFim, bIni, bFim } = req.query;
  if (![aIni, aFim, bIni, bFim].every((d) => ISO.test(d || '')) || aIni > aFim || bIni > bFim) {
    return res.status(400).json({ erro: true, mensagem: 'Informe o início e o fim de cada período.' });
  }
  const dias = lista(req.query.dias, 6);
  const horas = lista(req.query.horas, 23);
  if (!dias.length || !horas.length) return res.status(400).json({ erro: true, mensagem: 'Escolha ao menos um dia da semana e uma hora.' });
  const incluirFeriados = req.query.feriados === '1';

  try {
    const visiveis = await rotasVisiveis(req.userId, req.userRole, { attributes: ['id', 'name', 'url'] });
    const rota = visiveis.find((r) => r.id === id);
    if (!rota) return res.status(404).json({ erro: true, mensagem: 'Rota não encontrada.' });

    const db = require('../models/db');
    const inicio = aIni < bIni ? aIni : bIni;
    const fim = aFim > bFim ? aFim : bFim;
    const tz = `AT TIME ZONE '${TZ}'`;
    const [rows, fer] = await Promise.all([
      db.query(
        `SELECT to_char(leitura ${tz}, 'YYYY-MM-DD') d, extract(dow from leitura ${tz})::int dow,
                extract(hour from leitura ${tz})::int h, ${MIN_EXPR} AS min, km
           FROM tempovias
          WHERE "viaId" = :id
            AND leitura >= (:inicio::date)::timestamp ${tz}
            AND leitura <  ((:fim::date + 1)::timestamp ${tz})`,
        { replacements: { id, inicio, fim }, type: db.QueryTypes.SELECT },
      ),
      db.query('SELECT to_char(data, \'YYYY-MM-DD\') d, descricao FROM dias_nao_uteis WHERE data BETWEEN :inicio AND :fim',
        { replacements: { inicio, fim }, type: db.QueryTypes.SELECT }),
    ]);
    const feriados = new Map(fer.map((f) => [f.d, f.descricao]));
    const leituras = rows.filter((r) => r.min > 0 && dias.includes(r.dow) && (incluirFeriados || !feriados.has(r.d)));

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

    res.json({ rota: { id: rota.id, name: rota.name, url: rota.url }, antes, depois, normalidade, serie });
  } catch (err) {
    console.error('[comparar-rota]', err.message);
    res.status(500).json({ erro: true, mensagem: 'Erro ao montar a comparação.' });
  }
});

module.exports = router;
