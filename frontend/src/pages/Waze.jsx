import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ResponsiveContainer, LineChart, ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from 'recharts';
import { GoogleMap, Marker, Polyline, useJsApiLoader } from '@react-google-maps/api';
import api from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import AppShell from '../components/AppShell';

// Leituras do Waze Traffic View gravadas localmente por scripts/coletarWaze.js.
// time / historicTime vêm em segundos.

const PERIODOS = [
  { dias: 1, label: '24h' },
  { dias: 3, label: '3 dias' },
  { dias: 7, label: '7 dias' },
  { dias: 0, label: 'Tudo' },
];

const COR_OBSERVADO = '#13335A';
const COR_HISTORICO = '#00C0F3';
const COR_STATUS = { ok: '#13335A', semDados: '#F9C600', ausente: '#C9CDD2' };

const semAcento = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// Pega também a grafia "Rotarória" que existe no Waze
const ehRotatoria = (nome) => /rota[tr]oria/.test(semAcento(nome));

function fmtSeg(s) {
  if (s == null) return '—';
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return m ? `${m} min ${String(r).padStart(2, '0')} s` : `${r} s`;
}
const fmtHora = (ms) => new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const pct = (a, b) => (a != null && b ? Math.round(((a - b) / b) * 100) : null);

function Variacao({ valor }) {
  if (valor == null) return <span className="text-gray-300">—</span>;
  if (valor === 0) return <span className="text-gray-500">igual</span>;
  const lento = valor > 0;
  return (
    <span className={lento ? 'text-[#E51B23]' : 'text-[#34973B]'}>
      {lento ? '▲' : '▼'} {Math.abs(valor)}% {lento ? 'mais lento' : 'mais rápido'}
    </span>
  );
}

// Uma marca por leitura, na mesma escala de tempo do gráfico
function FaixaPresenca({ pontos, inicio, fim }) {
  const total = fim - inicio || 1;
  const largura = Math.max(0.15, (5 * 60 * 1000 / total) * 100);
  return (
    <svg viewBox="0 0 100 6" preserveAspectRatio="none" className="w-full h-4 rounded" role="img" aria-label="Situação de cada leitura">
      <rect x="0" y="0" width="100" height="6" fill="#F0F0F0" />
      {pontos.map((p) => (
        <rect
          key={p.t}
          x={((p.t - inicio) / total) * 100}
          y="0"
          width={largura}
          height="6"
          fill={COR_STATUS[p.status]}
        >
          <title>{`${fmtHora(p.t)} · ${p.status === 'ok' ? fmtSeg(p.time) : p.status === 'semDados' ? 'sem dados (tempo 0)' : 'ausente do feed'}`}</title>
        </rect>
      ))}
    </svg>
  );
}

function TooltipSerie({ active, payload }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="bg-[#13335A] text-white rounded-lg shadow-xl px-3 py-2 text-xs">
      <p className="font-semibold mb-1">{fmtHora(p.t)}</p>
      {p.status === 'ok' ? (
        <>
          <p>Observado: <b>{fmtSeg(p.time)}</b></p>
          <p className="text-[#7fdcf7]">Histórico Waze: <b>{fmtSeg(p.historicTime)}</b></p>
        </>
      ) : (
        <p className="text-white/70">{p.status === 'semDados' ? 'Sem dados (tempo 0)' : 'Ausente do feed'}</p>
      )}
    </div>
  );
}

function DetalheRota({ rota, dias }) {
  const [serie, setSerie] = useState(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    let vivo = true;
    setSerie(null);
    setErro('');
    api.get(`/api/waze/serie/${rota.id}`, { params: { dias } })
      .then(({ data }) => vivo && setSerie(data))
      .catch(() => vivo && setErro('Não foi possível carregar as leituras desta rota.'));
    return () => { vivo = false; };
  }, [rota.id, dias]);

  const pontos = serie?.pontos || [];
  const dados = pontos.map((p) => ({
    ...p,
    obsMin: p.time != null ? +(p.time / 60).toFixed(2) : null,
    histMin: p.historicTime != null ? +(p.historicTime / 60).toFixed(2) : null,
  }));
  const inicio = pontos[0]?.t;
  const fim = pontos[pontos.length - 1]?.t;
  const cont = pontos.reduce((a, p) => ({ ...a, [p.status]: (a[p.status] || 0) + 1 }), {});

  return (
    <section className="card">
      <div className="mb-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h2 className="text-base font-semibold text-[#13335A] break-words">{rota.name}</h2>
          {linkWazeRota(rota) && (
            <a
              href={linkWazeRota(rota)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm font-medium text-[#2C678C] hover:text-[#13335A] underline underline-offset-2 whitespace-nowrap"
            >
              Abrir no Waze
            </a>
          )}
        </div>
        <p className="text-xs text-gray-500 mt-0.5">
          {rota.fromName || '?'} → {rota.toName || '?'} · {rota.length ? `${(rota.length / 1000).toFixed(2).replace('.', ',')} km` : 'extensão desconhecida'}
        </p>
      </div>

      {erro && <p className="text-sm text-[#E51B23]">{erro}</p>}
      {!serie && !erro && (
        <div className="h-60 flex items-center justify-center">
          <div className="w-6 h-6 border-2 border-[#13335A]/20 border-t-[#13335A] rounded-full animate-spin" />
        </div>
      )}

      {serie && pontos.length === 0 && (
        <p className="text-sm text-gray-500 py-10 text-center">Nenhuma leitura desta rota no período.</p>
      )}

      {serie && pontos.length > 0 && (
        <>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={dados} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                <CartesianGrid stroke="#ECEDED" vertical={false} />
                <XAxis
                  dataKey="t" type="number" scale="time" domain={[inicio, fim]}
                  tickFormatter={(t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                  tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} minTickGap={40}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false}
                  unit=" min" width={64}
                />
                <Tooltip content={<TooltipSerie />} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line name="Observado" dataKey="obsMin" stroke={COR_OBSERVADO} strokeWidth={2} dot={pontos.length < 40 ? { r: 3 } : false} connectNulls={false} isAnimationActive={false} />
                <Line name="Histórico Waze" dataKey="histMin" stroke={COR_HISTORICO} strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-4">
            <p className="text-xs font-medium text-gray-600 mb-1.5">Situação de cada leitura</p>
            <FaixaPresenca pontos={pontos} inicio={inicio} fim={fim} />
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-gray-600">
              {[
                ['ok', 'Com tempo'],
                ['semDados', 'Sem dados (tempo 0)'],
                ['ausente', 'Ausente do feed'],
              ].map(([k, label]) => (
                <span key={k} className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm" style={{ background: COR_STATUS[k] }} />
                  {label}: <b className="text-gray-800">{cont[k] || 0}</b>
                </span>
              ))}
            </div>
            <p className="text-xs text-gray-400 mt-2 leading-relaxed">
              Hipótese em observação: quando a rota fica sem dados ou some do feed, o trânsito está livre (free flow).
              Se essas marcas se concentrarem nos horários de menor movimento, a hipótese se confirma.
            </p>
          </div>
        </>
      )}
    </section>
  );
}

// ─── Antes (Google) × depois (Waze) da obra ─────────────────────────────────
const COR_ANTES = '#8A96A3';
const COR_DEPOIS = '#13335A';
const fmtMin = (m) => (m == null ? '—' : `${String(m).replace('.', ',')} min`);
const fmtData = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR');

// faixa de 5 min (0–287) → "HH:MM"
const fmtFaixa = (f) => `${String(Math.floor(f / 12)).padStart(2, '0')}:${String((f % 12) * 5).padStart(2, '0')}`;

// ─── Horas escolhidas: a página mostra a média só dessas horas ──────────────
export const TODAS_HORAS = Array.from({ length: 24 }, (_, h) => h);
const ATALHOS_HORAS = [
  ['Dia todo', TODAS_HORAS],
  ['Pico manhã', [7, 8, 9, 10]],
  ['Pico tarde', [17, 18, 19]],
];

// Média ponderada pelo número de leituras de cada hora (= média de todas as leituras dessas horas)
export function mediaNasHoras(linhas, horas, campoMedia, campoN) {
  let soma = 0;
  let n = 0;
  for (const l of linhas) {
    if (!horas.includes(l.h) || l[campoMedia] == null || !l[campoN]) continue;
    soma += l[campoMedia] * l[campoN];
    n += l[campoN];
  }
  return { media: n ? Math.round((soma / n) * 10) / 10 : null, n };
}

// [7,8,9,10,17,18] → "7h–11h e 17h–19h" (cada hora vai de h:00 a h:59)
export function rotuloHoras(horas) {
  if (horas.length === 24) return 'dia todo';
  const blocos = [];
  [...horas].sort((a, b) => a - b).forEach((h) => {
    const ult = blocos[blocos.length - 1];
    if (ult && ult[1] === h - 1) ult[1] = h;
    else blocos.push([h, h]);
  });
  const txt = blocos.map(([a, b]) => `${a}h–${b + 1}h`);
  return txt.length > 1 ? `${txt.slice(0, -1).join(', ')} e ${txt[txt.length - 1]}` : txt[0];
}

export function SeletorHoras({ horas, onChange, titulo = 'Horas consideradas', atalhos = ATALHOS_HORAS, nota = 'Os cards antes × depois e a tabela de rotas mostram a média das leituras nessas horas.' }) {
  const alternar = (h) => {
    const novas = horas.includes(h) ? horas.filter((x) => x !== h) : [...horas, h];
    if (novas.length) onChange(novas); // ao menos uma hora fica marcada
  };
  const igual = (lista) => lista.length === horas.length && lista.every((h) => horas.includes(h));
  return (
    <section className="card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
        <h2 className="text-sm font-semibold text-[#13335A]">
          {titulo}: <span className="font-normal text-gray-600">{rotuloHoras(horas)}</span>
        </h2>
        <div className="flex flex-wrap gap-1.5">
          {atalhos.map(([label, lista]) => (
            <button
              key={label}
              onClick={() => onChange(lista)}
              className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${igual(lista) ? 'bg-[#13335A] border-[#13335A] text-white' : 'border-gray-300 text-[#13335A] hover:bg-gray-50'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-8 sm:grid-cols-12 lg:grid-cols-[repeat(24,minmax(0,1fr))] gap-1" role="group" aria-label="Horas do dia">
        {TODAS_HORAS.map((h) => {
          const ativa = horas.includes(h);
          return (
            <button
              key={h}
              onClick={() => alternar(h)}
              aria-pressed={ativa}
              title={`${h}h00 a ${h}h59`}
              className={`py-1.5 text-xs rounded tabular-nums transition-colors ${ativa ? 'bg-[#13335A] text-white' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}
            >
              {h}h
            </button>
          );
        })}
      </div>
      {nota && <p className="text-xs text-gray-500 mt-2">{nota}</p>}
    </section>
  );
}

// Granularidade do gráfico antes × depois
const GRANULARIDADES = {
  hora: { label: 'Por hora', serie: 'horas', x: 'h', tick: (h) => `${h}h`, titulo: (h) => `${String(h).padStart(2, '0')}h`, intervalo: 2, ponto: 4 },
  faixa: { label: 'A cada 5 min', serie: 'faixas', x: 'f', tick: fmtFaixa, titulo: (f) => `${fmtFaixa(f)} – ${fmtFaixa(f + 1 === 288 ? 0 : f + 1)}`, intervalo: 23, ponto: 2.5 },
};

function TooltipObra({ active, payload, label, titulo }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const dif = p.antes != null && p.depois != null ? pct(p.depois, p.antes) : null;
  return (
    <div className="bg-[#13335A] text-white rounded-lg shadow-xl px-3 py-2 text-xs">
      <p className="font-semibold mb-1">{titulo(label)}</p>
      <p className="text-white/70">Antes (Google): <b className="text-white">{fmtMin(p.antes)}</b> <span className="text-white/50">· {p.nAntes} leit.</span></p>
      <p className="text-white/70">Depois (Waze): <b className="text-white">{fmtMin(p.depois)}</b> <span className="text-white/50">· {p.nDepois} leit.</span></p>
      {dif != null && <p className="mt-1">{dif > 0 ? `+${dif}% mais lento` : dif < 0 ? `${Math.abs(dif)}% mais rápido` : 'igual'}</p>}
    </div>
  );
}

// ─── Gráfico por dia da semana ou data específica ───────────────────────────
// Três períodos: antes da obra (Google) · durante a obra (Google) · depois (Waze).
// Faixa sombreada = metade central (25%–75%) das leituras da referência mais antiga disponível.
const DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const DIAS_PLURAL = ['domingos', 'segundas', 'terças', 'quartas', 'quintas', 'sextas', 'sábados'];
const COR_DURANTE = '#E95F3E';
const hojeISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const fmtISO = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '?');
// fim da janela é exclusivo: mostra o dia anterior
const fmtFimISO = (iso) => (iso ? new Date(new Date(iso).getTime() - 1).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '?');

function TooltipRecorte({ active, payload, label, titulo, nomeDia }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const linhas = [
    ['Antes da obra', p.antes, p.nAntes],
    ['Durante a obra', p.durante, p.nDurante],
    [nomeDia ? nomeDia : 'Depois (Waze)', nomeDia ? p.dia : p.depois, nomeDia ? p.nDia : p.nDepois],
  ].filter(([, v, n]) => v != null || n > 0);
  return (
    <div className="bg-[#13335A] text-white rounded-lg shadow-xl px-3 py-2 text-xs">
      <p className="font-semibold mb-1">{titulo(label)}</p>
      {linhas.length === 0 && <p className="text-white/60">Sem leituras neste horário.</p>}
      {linhas.map(([nome, v, n]) => (
        <p key={nome} className="text-white/70">{nome}: <b className="text-white">{fmtMin(v)}</b> <span className="text-white/50">· {n} leit.</span></p>
      ))}
    </div>
  );
}

function GraficoRecorte({ indice, c, gran, dow, data }) {
  const [res, setRes] = useState(null);
  const [erro, setErro] = useState('');
  const g = GRANULARIDADES[gran];

  useEffect(() => {
    let vivo = true;
    setRes(null);
    setErro('');
    api.get(`/api/waze/comparacoes/${indice}/grafico`, { params: { gran, ...(data ? { data } : { dow }) } })
      .then(({ data: d }) => vivo && setRes(d))
      .catch(() => vivo && setErro('Não foi possível montar este gráfico.'));
    return () => { vivo = false; };
  }, [indice, gran, dow, data]);

  if (erro) return <p className="h-64 flex items-center justify-center text-sm text-[#E51B23]">{erro}</p>;
  if (!res) {
    return (
      <div className="h-64 flex items-center justify-center">
        <div className="w-6 h-6 border-2 border-[#13335A]/20 border-t-[#13335A] rounded-full animate-spin" />
      </div>
    );
  }

  const { periodos, dia } = res;
  const plural = DIAS_PLURAL[res.dow];
  const temAntes = periodos.antes.n > 0;
  const refFaixa = temAntes ? 'antesFaixa' : 'duranteFaixa';
  const nomeDia = dia ? `${fmtData(dia.data)} (${dia.fonte === 'waze' ? 'Waze' : 'Google'})` : null;

  return (
    <>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={res.pontos} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
            <CartesianGrid stroke="#ECEDED" vertical={false} />
            <XAxis dataKey="x" tickFormatter={g.tick} tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} interval={g.intervalo} />
            <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} unit=" min" width={64} />
            <Tooltip content={<TooltipRecorte titulo={g.titulo} nomeDia={nomeDia} />} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Area
              name={`Faixa normal ${temAntes ? 'antes' : 'durante'} da obra`}
              dataKey={refFaixa}
              stroke="none"
              fill={temAntes ? COR_ANTES : COR_DURANTE}
              fillOpacity={0.15}
              isAnimationActive={false}
              legendType="square"
            />
            {temAntes && (
              <Line name="Antes da obra (Google)" dataKey="antes" stroke={COR_ANTES} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            )}
            <Line name="Durante a obra (Google)" dataKey="durante" stroke={COR_DURANTE} strokeWidth={2} strokeDasharray="2 3" dot={false} isAnimationActive={false} />
            {dia ? (
              <Line name={nomeDia} dataKey="dia" stroke={COR_DEPOIS} strokeWidth={2} dot={{ r: g.ponto, fill: COR_DEPOIS }} connectNulls={false} isAnimationActive={false} />
            ) : (
              <Line name="Depois (Waze)" dataKey="depois" stroke={COR_DEPOIS} strokeWidth={2} dot={{ r: g.ponto, fill: COR_DEPOIS }} connectNulls={false} isAnimationActive={false} />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <ul className="text-xs text-gray-600 mt-2 space-y-0.5">
        <li>
          <b>Antes da obra</b> (Google, {res.semanas} semanas antes de {c.inicioObra ? fmtData(c.inicioObra) : 'o início'}):{' '}
          {temAntes
            ? `${periodos.antes.dias} ${plural} · ${periodos.antes.n} leituras`
            : 'sem leituras — a coleta do Google desta rota começou depois do início da obra.'}
        </li>
        <li>
          <b>Durante a obra</b> (Google, {fmtISO(periodos.durante.de)} a {fmtFimISO(periodos.durante.ate)}): {periodos.durante.dias} {plural} · {periodos.durante.n} leituras
        </li>
        {dia ? (
          <li>
            <b>{fmtData(dia.data)}</b> ({DIAS_SEMANA[res.dow].toLowerCase()}): {dia.n} leituras do {dia.fonte === 'waze' ? 'Waze' : 'Google'}
            {dia.n === 0 && ' — sem leituras neste dia.'}
          </li>
        ) : (
          <li><b>Depois</b> (Waze, desde {fmtData(c.dataObra)}): {periodos.depois.dias} {plural} · {periodos.depois.n} leituras</li>
        )}
        <li className="text-gray-400">Feriados ficam fora das medianas. A faixa sombreada mostra a variação normal (metade central das leituras).</li>
      </ul>
      {dia?.feriado && (
        <p className="text-xs text-[#8a6d00] bg-[#F9C600]/15 rounded px-2 py-1.5 mt-2">
          {fmtData(dia.data)} é dia não útil ({dia.feriado}) — o trânsito tende a ser diferente de um dia comum.
        </p>
      )}
    </>
  );
}

function ComparacaoObra({ c, indice, semanasAntes, horas }) {
  const [tipo, setTipo] = useState('util');
  const [gran, setGran] = useState('hora');
  const [recorte, setRecorte] = useState('tipico');
  const [dowSel, setDowSel] = useState(() => new Date().getDay());
  const [dataSel, setDataSel] = useState(hojeISO);
  const g = GRANULARIDADES[gran];
  const dados = c[tipo];
  // Só horas com leitura dos dois lados — senão "dia todo" compararia o dia inteiro do Google
  // com as poucas horas que o Waze já tem e a diferença sairia distorcida
  const horasComuns = horas.filter((h) => dados.horas[h]?.nAntes && dados.horas[h]?.nDepois);
  const antes = mediaNasHoras(dados.horas, horasComuns, 'mediaAntes', 'nAntes');
  const depois = mediaNasHoras(dados.horas, horasComuns, 'mediaDepois', 'nDepois');
  const rotuloComum = horasComuns.length ? rotuloHoras(horasComuns) : rotuloHoras(horas);
  const dif = pct(depois.media, antes.media);
  const preliminar = dados.depois.n < 7 * 288; // menos de ~1 semana de leituras

  return (
    <section className="card">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-[#13335A]">Antes × depois da obra</h2>
          <p className="text-sm text-gray-600 mt-0.5">{c.nome} · obra inaugurada em {fmtData(c.dataObra)}</p>
        </div>
        <div className="flex rounded-lg border border-gray-300 bg-white overflow-hidden" role="group" aria-label="Tipo de dia">
          {[['util', 'Dias úteis'], ['fds', 'Fim de semana']].map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTipo(k)}
              className={`px-3 py-1.5 text-sm transition-colors ${tipo === k ? 'bg-[#13335A] text-white' : 'text-[#13335A] hover:bg-gray-50'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid sm:grid-cols-3 gap-3 mb-4">
        <div className="rounded-lg bg-gray-50 p-3">
          <p className="text-xs text-gray-500">Antes · Google Maps</p>
          <p className="text-2xl font-bold text-gray-700 mt-1">{fmtMin(antes.media)}</p>
          <p className="text-xs text-gray-500 mt-1 leading-snug">
            média de {antes.n.toLocaleString('pt-BR')} leituras ({rotuloComum}) nas {semanasAntes} semanas anteriores · caminho antigo, {c.google.km || '?'}
          </p>
        </div>
        <div className="rounded-lg bg-[#13335A]/5 p-3">
          <p className="text-xs text-gray-500">Depois · Waze</p>
          <p className="text-2xl font-bold text-[#13335A] mt-1">{fmtMin(depois.media)}</p>
          <p className="text-xs text-gray-500 mt-1 leading-snug">
            média de {depois.n.toLocaleString('pt-BR')} leituras ({rotuloComum}) · pela rotatória, {c.waze.length ? `${(c.waze.length / 1000).toFixed(2).replace('.', ',')} km` : '?'}
          </p>
        </div>
        <div className="rounded-lg bg-gray-50 p-3">
          <p className="text-xs text-gray-500">Diferença</p>
          <p className="text-2xl font-bold mt-1"><Variacao valor={dif} /></p>
          <p className="text-xs text-gray-500 mt-1 leading-snug">
            {antes.media != null && depois.media != null
              ? `${String(Math.round((depois.media - antes.media) * 10) / 10).replace('.', ',')} min no tempo total de origem a destino`
              : 'Ainda sem leituras do Waze nessas horas para este tipo de dia.'}
          </p>
        </div>
      </div>
      {horasComuns.length > 0 && horasComuns.length < horas.length && (
        <p className="text-xs text-[#8a6d00] bg-[#F9C600]/15 rounded-md px-3 py-2 -mt-2 mb-4">
          Das {horas.length} horas escolhidas, só {horasComuns.length} têm leituras do Google e do Waze ({rotuloComum}).
          Os cards comparam apenas essas, para os dois lados cobrirem os mesmos horários.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-gray-300 bg-white overflow-hidden" role="group" aria-label="O que comparar">
            {[['tipico', 'Típico'], ['dow', 'Dia da semana'], ['data', 'Data']].map(([k, label]) => (
              <button
                key={k}
                onClick={() => setRecorte(k)}
                className={`px-3 py-1 text-xs transition-colors ${recorte === k ? 'bg-[#13335A] text-white' : 'text-[#13335A] hover:bg-gray-50'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {recorte === 'dow' && (
            <select
              value={dowSel}
              onChange={(e) => setDowSel(Number(e.target.value))}
              className="input py-1 w-auto"
              aria-label="Dia da semana"
            >
              {DIAS_SEMANA.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
          )}
          {recorte === 'data' && (
            <input
              type="date"
              value={dataSel}
              max={hojeISO()}
              onChange={(e) => e.target.value && setDataSel(e.target.value)}
              className="input py-1 w-auto"
              aria-label="Data"
            />
          )}
        </div>
        <div className="flex rounded-lg border border-gray-300 bg-white overflow-hidden" role="group" aria-label="Granularidade do gráfico">
          {Object.entries(GRANULARIDADES).map(([k, g]) => (
            <button
              key={k}
              onClick={() => setGran(k)}
              className={`px-3 py-1 text-xs transition-colors ${gran === k ? 'bg-[#13335A] text-white' : 'text-[#13335A] hover:bg-gray-50'}`}
            >
              {g.label}
            </button>
          ))}
        </div>
      </div>

      {recorte === 'tipico' ? (
        <>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={dados[g.serie]} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                <CartesianGrid stroke="#ECEDED" vertical={false} />
                <XAxis dataKey={g.x} tickFormatter={g.tick} tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} interval={g.intervalo} />
                <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} unit=" min" width={64} />
                <Tooltip content={<TooltipObra titulo={g.titulo} />} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line name="Antes (Google)" dataKey="antes" stroke={COR_ANTES} strokeWidth={gran === 'hora' ? 2 : 1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
                <Line name="Depois (Waze)" dataKey="depois" stroke={COR_DEPOIS} strokeWidth={2} dot={{ r: g.ponto, fill: COR_DEPOIS }} connectNulls={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="text-xs text-gray-500 mt-2">
            {tipo === 'util' ? 'Dias úteis' : 'Fins de semana'} ·{' '}
            {gran === 'hora' ? 'mediana de cada hora do dia.' : 'mediana de cada intervalo de 5 minutos — o mesmo ritmo das leituras.'}
          </p>
        </>
      ) : (
        <GraficoRecorte indice={indice} c={c} gran={gran} dow={recorte === 'dow' ? dowSel : null} data={recorte === 'data' ? dataSel : null} />
      )}

      <div className="text-xs text-gray-500 mt-3 space-y-1 leading-relaxed">
        {preliminar && (
          <p className="text-[#8a6d00] bg-[#F9C600]/15 rounded px-2 py-1.5">
            Comparação preliminar: o Waze só é coletado desde {c.waze.primeiraLeitura ? new Date(c.waze.primeiraLeitura).toLocaleDateString('pt-BR') : 'hoje'}.
            Com uma semana de leituras os horários ficam todos preenchidos.
          </p>
        )}
        <p>
          Comparamos o tempo total entre os mesmos pontos de origem e destino. A distância é diferente porque a rotatória
          encurtou o caminho — o Google Maps ainda não oferece esse trajeto.
        </p>
        <p>O Google informa minutos inteiros e o Waze, segundos: diferenças menores que 1 minuto só aparecem no Waze.</p>
        <p className="text-gray-400">Google: {c.google.name} · Waze: {c.waze.name}</p>
      </div>
    </section>
  );
}

// ─── Os dois caminhos no mapa (Google × Waze) ───────────────────────────────
// Mesmas opções de loader do RouteMap/Admin (o loader não aceita opções diferentes na mesma página).
export const MAPS_LIBRARIES = ['geometry', 'places'];
const COR_MAPA_GOOGLE = '#4B5563';
const kmGoogle = (txt) => {
  if (!txt) return null;
  const n = parseFloat(txt.replace(',', '.'));
  return /km/.test(txt) ? n : n / 1000;
};
const fmtKm = (km) => (km == null ? '?' : `${km.toFixed(2).replace('.', ',')} km`);

// Links para abrir a rota no app: Google usa a URL cadastrada da rota;
// Waze não tem link para rota salva, então abre a navegação de origem → destino do traçado
function linkWaze(path) {
  if (!path?.length) return null;
  const ll = (p) => `ll.${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  return `https://www.waze.com/live-map/directions?from=${ll(path[0])}&to=${ll(path[path.length - 1])}`;
}

// Rota da tabela: o backend manda só origem/destino como [lat, lng]
export function linkWazeRota(r) {
  if (!r.origem || !r.destino) return null;
  return linkWaze([r.origem, r.destino].map(([lat, lng]) => ({ lat, lng })));
}

function linkGoogle(url, path) {
  if (url) return url;
  if (!path?.length) return null;
  const ll = (p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  return `https://www.google.com/maps/dir/?api=1&origin=${ll(path[0])}&destination=${ll(path[path.length - 1])}`;
}

export function MapaTracado({ path, cor, bounds, link, classe = 'w-full h-72 rounded-lg', controles = true }) {
  const pontaIcone = (preenchido) => ({
    path: window.google.maps.SymbolPath.CIRCLE,
    scale: 6,
    fillColor: preenchido ? cor : '#fff',
    fillOpacity: 1,
    strokeColor: cor,
    strokeWeight: 3,
  });
  return (
    <GoogleMap
      mapContainerClassName={classe}
      onLoad={(map) => bounds && map.fitBounds(bounds, controles ? 40 : 16)}
      options={{ streetViewControl: false, mapTypeControl: false, fullscreenControl: controles, zoomControl: controles, gestureHandling: 'cooperative' }}
    >
      {path.length > 0 && (
        <>
          <Polyline
            path={path}
            options={{ strokeColor: cor, strokeWeight: 5, strokeOpacity: 1, clickable: !!link }}
            onClick={() => link && window.open(link, '_blank', 'noopener')}
          />
          <Marker position={path[0]} icon={pontaIcone(true)} title="Origem" />
          <Marker position={path[path.length - 1]} icon={pontaIcone(false)} title="Destino" />
        </>
      )}
    </GoogleMap>
  );
}

function MapasTracado({ c }) {
  const { isLoaded, loadError } = useJsApiLoader({
    googleMapsApiKey: import.meta.env.VITE_GOOGLE_MAPS_KEY || '',
    libraries: MAPS_LIBRARIES,
    language: 'pt-BR',
    region: 'BR',
  });

  const caminhos = useMemo(() => {
    if (!isLoaded) return null;
    const google = c.google.geometry
      ? window.google.maps.geometry.encoding.decodePath(c.google.geometry).map((p) => ({ lat: p.lat(), lng: p.lng() }))
      : [];
    const waze = (c.waze.line || []).map(([lat, lng]) => ({ lat, lng }));
    // Mesma área nos dois mapas: dá para comparar os caminhos na mesma escala
    const bounds = new window.google.maps.LatLngBounds();
    [...google, ...waze].forEach((p) => bounds.extend(p));
    return { google, waze, bounds: google.length || waze.length ? bounds : null };
  }, [isLoaded, c.google.geometry, c.waze.line]);

  const kmG = kmGoogle(c.google.km);
  const kmW = c.waze.length ? c.waze.length / 1000 : null;
  const difKm = kmG != null && kmW != null ? kmW - kmG : null;

  const paineis = [
    { titulo: 'Google Maps — caminho antigo', cor: COR_MAPA_GOOGLE, path: caminhos?.google, km: kmG, nota: 'o Google informa a distância com uma casa decimal', link: linkGoogle(c.google.url, caminhos?.google), app: 'Google Maps' },
    { titulo: 'Waze — pela rotatória', cor: COR_DEPOIS, path: caminhos?.waze, km: kmW, nota: 'extensão exata da rota cadastrada no Waze · o Waze calcula o caminho na hora, de origem a destino', link: linkWaze(caminhos?.waze), app: 'Waze' },
  ];

  return (
    <section className="card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h2 className="text-base font-semibold text-[#13335A]">Os dois caminhos</h2>
        {difKm != null && (
          <p className="text-sm text-gray-600">
            Pela rotatória o caminho é <b className="text-[#13335A]">{fmtKm(Math.abs(difKm))} {difKm < 0 ? 'mais curto' : 'mais longo'}</b>
          </p>
        )}
      </div>

      {loadError && <p className="text-sm text-[#E51B23]">Não foi possível carregar o Google Maps.</p>}

      <div className="grid md:grid-cols-2 gap-4">
        {paineis.map((p) => (
          <div key={p.titulo}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <p className="text-sm font-medium text-gray-700 flex items-center gap-2">
                <span className="w-3 h-1 rounded-full" style={{ background: p.cor }} />
                {p.titulo}
              </p>
              <span className="flex items-center gap-3 whitespace-nowrap">
                {p.link && (
                  <a
                    href={p.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm font-medium text-[#2C678C] hover:text-[#13335A] underline underline-offset-2"
                  >
                    Abrir no {p.app}
                  </a>
                )}
                <span className="text-sm font-semibold text-gray-800">{fmtKm(p.km)}</span>
              </span>
            </div>
            {caminhos ? (
              p.path.length ? (
                <MapaTracado path={p.path} cor={p.cor} bounds={caminhos.bounds} link={p.link} />
              ) : (
                <div className="h-72 rounded-lg bg-gray-50 flex items-center justify-center text-sm text-gray-500">Sem traçado disponível.</div>
              )
            ) : (
              <div className="h-72 rounded-lg bg-gray-50 flex items-center justify-center">
                <div className="w-6 h-6 border-2 border-[#13335A]/20 border-t-[#13335A] rounded-full animate-spin" />
              </div>
            )}
            <p className="text-xs text-gray-400 mt-1.5">{p.nota}</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-gray-500 mt-3">
        <span className="inline-block w-2.5 h-2.5 rounded-full bg-gray-500 align-middle mr-1" /> origem
        <span className="inline-block w-2.5 h-2.5 rounded-full border-2 border-gray-500 bg-white align-middle ml-3 mr-1" /> destino
        <span className="ml-3">· os dois mapas mostram a mesma área, na mesma escala</span>
      </p>
    </section>
  );
}

export default function Waze() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [dias, setDias] = useState(1);
  const [busca, setBusca] = useState('');
  const [soRotatorias, setSoRotatorias] = useState(false);
  const [selecionadaId, setSelecionadaId] = useState(null);
  const [obras, setObras] = useState(null);
  const [horas, setHoras] = useState(TODAS_HORAS);

  useEffect(() => {
    if (!user || user.perfilId !== 99) navigate('/');
  }, [user, navigate]);

  useEffect(() => {
    api.get('/api/waze/comparacoes')
      .then(({ data }) => setObras(data))
      .catch(() => setObras({ comparacoes: [], erro: true }));
  }, []);

  useEffect(() => {
    setErro('');
    api.get('/api/waze/rotas', { params: { dias } })
      .then(({ data }) => setDados(data))
      .catch(() => setErro('Não foi possível ler os dados do Waze. Confira se o coletor (npm run waze) está rodando.'));
  }, [dias]);

  const rotas = dados?.rotas || [];
  const filtradas = useMemo(() => {
    const termo = semAcento(busca.trim());
    return rotas.filter((r) => (!soRotatorias || ehRotatoria(r.name)) && (!termo || semAcento(r.name).includes(termo)));
  }, [rotas, busca, soRotatorias]);

  const selecionada = rotas.find((r) => r.id === selecionadaId) || filtradas[0] || null;

  // Média (em segundos) das leituras de cada rota nas horas escolhidas
  const mediaRota = (r, campoSoma, campoN) => {
    let s = 0;
    let n = 0;
    for (const h of horas) { s += r.porHora?.[h]?.[campoSoma] || 0; n += r.porHora?.[h]?.[campoN] || 0; }
    return n ? s / n : null;
  };

  return (
    <AppShell>
      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        <div className="max-w-6xl mx-auto space-y-4">

          <header className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold text-[#13335A]">Waze — tempo das rotas</h1>
              <p className="text-sm text-gray-500 mt-0.5">
                {dados?.totalLeituras
                  ? `${rotas.length} rotas no feed · ${dados.totalLeituras} coletas no período · última às ${new Date(dados.ultimaLeitura).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
                  : 'Coleta local do Traffic View a cada 5 minutos'}
              </p>
            </div>
            <div className="flex rounded-lg border border-gray-300 bg-white overflow-hidden" role="group" aria-label="Período">
              {PERIODOS.map((p) => (
                <button
                  key={p.dias}
                  onClick={() => setDias(p.dias)}
                  className={`px-3 py-1.5 text-sm transition-colors ${dias === p.dias ? 'bg-[#13335A] text-white' : 'text-[#13335A] hover:bg-gray-50'}`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </header>

          <SeletorHoras horas={horas} onChange={setHoras} />

          {obras?.comparacoes?.map((c, i) => (
            <div key={`${c.google.id}-${c.waze.id}`} className="space-y-4">
              <ComparacaoObra c={c} indice={i} semanasAntes={obras.semanasAntes} horas={horas} />
              <MapasTracado c={c} />
            </div>
          ))}
          {obras?.erro && <div className="card text-sm text-[#E51B23]">Não foi possível montar a comparação antes × depois da obra.</div>}

          {erro && <div className="card text-sm text-[#E51B23]">{erro}</div>}

          {dados && rotas.length === 0 && (
            <div className="card text-sm text-gray-600">
              Ainda não há leituras. Rode <code className="bg-gray-100 px-1 rounded">npm run waze</code> na raiz do projeto
              e aguarde a primeira coleta.
            </div>
          )}

          {rotas.length > 0 && (
            <>
              <section className="card p-0 overflow-hidden">
                <div className="flex flex-wrap items-center gap-3 p-4 border-b border-gray-100">
                  <input
                    type="search"
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Buscar rota pelo nome"
                    className="input flex-1 min-w-[12rem]"
                    aria-label="Buscar rota pelo nome"
                  />
                  <label className="flex items-center gap-2 text-sm text-[#13335A] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={soRotatorias}
                      onChange={(e) => setSoRotatorias(e.target.checked)}
                      className="w-4 h-4 accent-[#13335A]"
                    />
                    Só rotatórias
                  </label>
                  <span className="text-xs text-gray-400">{filtradas.length} de {rotas.length} rotas</span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-gray-500 bg-gray-50">
                        <th className="font-medium px-4 py-2">Rota</th>
                        <th className="font-medium px-3 py-2 whitespace-nowrap">Agora</th>
                        <th className="font-medium px-3 py-2 whitespace-nowrap">Média observada</th>
                        <th className="font-medium px-3 py-2 whitespace-nowrap">Histórico Waze (média)</th>
                        <th className="font-medium px-3 py-2 whitespace-nowrap">Observado × histórico</th>
                        <th className="font-medium px-3 py-2 whitespace-nowrap">Sem leitura</th>
                        <th className="font-medium px-3 py-2 whitespace-nowrap">Gravando desde</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtradas.map((r) => {
                        const ativa = selecionada?.id === r.id;
                        const semLeitura = r.leituras ? Math.round(((r.semDados + r.ausente) / r.leituras) * 100) : 0;
                        return (
                          <tr
                            key={r.id}
                            onClick={() => setSelecionadaId(r.id)}
                            className={`border-t border-gray-100 cursor-pointer ${ativa ? 'bg-[#13335A]/5' : 'hover:bg-gray-50'}`}
                          >
                            <td className={`px-4 py-2.5 ${ativa ? 'border-l-4 border-[#13335A] pl-3' : ''}`}>
                              <button className="text-left text-[#13335A] font-medium focus:outline-none focus-visible:underline" onClick={() => setSelecionadaId(r.id)}>
                                {r.name}
                              </button>
                              {linkWazeRota(r) && (
                                <a
                                  href={linkWazeRota(r)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  className="ml-2 text-xs text-[#2C678C] hover:text-[#13335A] underline underline-offset-2 whitespace-nowrap"
                                >
                                  Abrir no Waze
                                </a>
                              )}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">{r.ultima?.time ? fmtSeg(r.ultima.time) : <span className="text-gray-400">sem dados</span>}</td>
                            <td className="px-3 py-2.5 whitespace-nowrap">{fmtSeg(mediaRota(r, 's', 'n'))}</td>
                            <td className="px-3 py-2.5 whitespace-nowrap">{fmtSeg(mediaRota(r, 'sh', 'nh'))}</td>
                            <td className="px-3 py-2.5 whitespace-nowrap"><Variacao valor={pct(mediaRota(r, 's', 'n'), mediaRota(r, 'sh', 'nh'))} /></td>
                            <td className="px-3 py-2.5 whitespace-nowrap text-gray-600">{semLeitura}% <span className="text-gray-400">de {r.leituras}</span></td>
                            <td className="px-3 py-2.5 whitespace-nowrap text-gray-600" title="Primeira vez que a rota apareceu no feed">
                              {r.primeiraVez ? new Date(r.primeiraVez).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}
                            </td>
                          </tr>
                        );
                      })}
                      {filtradas.length === 0 && (
                        <tr><td colSpan={7} className="px-4 py-6 text-center text-gray-500">Nenhuma rota com esse nome. Limpe a busca ou desmarque "Só rotatórias".</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-gray-400 px-4 py-3 border-t border-gray-100 leading-relaxed">
                  "Histórico Waze" é o tempo típico que o próprio Waze calcula para a rota. Como ainda não há leituras de antes da obra,
                  ele serve de referência provisória do "antes" — o Waze não informa qual período usa nesse cálculo.
                </p>
              </section>

              {selecionada && <DetalheRota rota={selecionada} dias={dias} />}
            </>
          )}
        </div>
      </div>
    </AppShell>
  );
}
