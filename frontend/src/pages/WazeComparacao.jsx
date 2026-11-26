import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useJsApiLoader } from '@react-google-maps/api';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import api from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import AppShell from '../components/AppShell';
import { descreverVariacao } from '../utils/variacao';
import { SeletorHoras, mediaNasHoras, rotuloHoras, linkWazeRota, MapaTracado, MAPS_LIBRARIES } from './Waze';

// Comparação livre: qualquer rota do Google (banco, só leitura) num dia e horas escolhidos
// × qualquer rota do Waze (arquivos locais) num dia e horas escolhidos.
// Cada comparação vira uma linha da tabela, no formato da planilha "TEMPO VIAGEM ROTATORIA BARRA".

const COR_GOOGLE = '#8A96A3';
const COR_WAZE = '#13335A';
const ATALHOS = [
  ['Pico manhã 7–9h', [7, 8]],
  ['Pico tarde 16–18h', [16, 17]],
  ['Dia todo', Array.from({ length: 24 }, (_, h) => h)],
];
const DIAS_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const CHAVE_TABELA = 'tv_comparacao_waze';
const LIMIAR_PCT = 5; // variação até 5% = sem mudança

const hojeISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const diaSemana = (iso) => DIAS_SEMANA[new Date(`${iso}T12:00:00`).getDay()];
const fmtData = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR');
const fmtNum = (v) => (v == null ? '—' : String(Math.round(v * 10) / 10).replace('.', ','));
const fmtMin = (v) => (v == null ? '—' : `${fmtNum(v)} min`);

function lerTabela() {
  try { return JSON.parse(localStorage.getItem(CHAVE_TABELA)) || []; } catch { return []; }
}

function resultado(google, waze) {
  if (google == null || waze == null) return null;
  const dif = waze - google;
  const pct = google ? (dif / google) * 100 : 0;
  const tipo = Math.abs(pct) <= LIMIAR_PCT ? 'igual' : dif < 0 ? 'melhorou' : 'piorou';
  return { dif, pct: Math.round(pct), tipo };
}

const ESTILO_RESULTADO = {
  melhorou: ['Melhorou', 'bg-[#34973B]/10 text-[#1F6B25]', '▼'],
  piorou: ['Piorou', 'bg-[#E51B23]/10 text-[#A3141A]', '▲'],
  igual: ['Sem mudança', 'bg-gray-100 text-gray-600', '='],
};

function Resultado({ r }) {
  if (!r) return <span className="text-gray-400">—</span>;
  const [label, cls, icone] = ESTILO_RESULTADO[r.tipo];
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold whitespace-nowrap ${cls}`}>
      <span aria-hidden="true">{icone}</span>{label}
    </span>
  );
}

// Leituras de um dia (média por hora), para um lado da comparação
function useDia(fonte, id, data) {
  const [dia, setDia] = useState(null);
  useEffect(() => {
    if (!id || !data) { setDia(null); return; }
    let ativo = true;
    setDia({ carregando: true });
    api.get('/api/waze/dia', { params: { fonte, id, data } })
      .then(({ data: d }) => ativo && setDia(d))
      .catch(() => ativo && setDia({ erro: true }));
    return () => { ativo = false; };
  }, [fonte, id, data]);
  return dia;
}

// Nome da rota que abre a rota no app (Google: URL cadastrada; Waze: origem → destino do traçado)
function LinkRota({ nome, link }) {
  if (!link) return <p className="text-[#13335A]">{nome}</p>;
  return (
    <a href={link} target="_blank" rel="noopener noreferrer" title="Abrir a rota no mapa"
      className="text-[#2C678C] hover:text-[#13335A] underline underline-offset-2">
      {nome}
    </a>
  );
}

// Mapa pequeno com o desenho da rota (o clique na linha abre a rota no app)
function MiniMapa({ path, cor, link, isLoaded }) {
  const bounds = useMemo(() => {
    if (!isLoaded || !path?.length) return null;
    const b = new window.google.maps.LatLngBounds();
    path.forEach((p) => b.extend(p));
    return b;
  }, [isLoaded, path]);
  if (!path) return null;
  if (!isLoaded || !path.length) {
    return <div className="h-32 rounded-lg bg-gray-50 flex items-center justify-center text-xs text-gray-400">{isLoaded ? 'Sem traçado disponível.' : 'Carregando mapa…'}</div>;
  }
  return <MapaTracado key={`${path.length}-${path[0].lat}`} path={path} cor={cor} bounds={bounds} link={link} classe="w-full h-32 rounded-lg" controles={false} />;
}

function Lado({ titulo, cor, rotas, rotaId, onRota, data, onData, dia, media, link, app, path, isLoaded }) {
  return (
    <section className="card space-y-3">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-[#13335A]">
        <span className="w-3 h-3 rounded-full" style={{ background: cor }} aria-hidden="true" />
        {titulo}
      </h2>
      <label className="block">
        <span className="text-xs text-gray-500">Rota</span>
        <select className="input mt-1" value={rotaId} onChange={(e) => onRota(e.target.value)}>
          <option value="">Escolha a rota</option>
          {rotas.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        {link && (
          <a href={link} target="_blank" rel="noopener noreferrer"
            className="inline-block mt-1 text-xs font-medium text-[#2C678C] hover:text-[#13335A] underline underline-offset-2">
            Abrir a rota no {app}
          </a>
        )}
      </label>
      {rotaId && <MiniMapa path={path} cor={cor === COR_GOOGLE ? '#4B5563' : cor} link={link} isLoaded={isLoaded} />}
      <label className="block">
        <span className="text-xs text-gray-500">Dia {data && `(${diaSemana(data)})`}</span>
        <input type="date" className="input mt-1" value={data} max={hojeISO()} onChange={(e) => e.target.value && onData(e.target.value)} />
      </label>
      <div className="text-sm text-gray-600 min-h-[1.25rem]">
        {!rotaId ? 'Escolha a rota para ver as leituras do dia.'
          : dia?.carregando ? 'Carregando…'
            : dia?.erro ? <span className="text-[#E51B23]">Não foi possível ler as leituras.</span>
              : dia && !dia.n ? 'Nenhuma leitura neste dia.'
                : dia && <>{dia.n} leituras no dia{dia.feriado && <span className="text-[#E95F3E]"> · feriado: {dia.feriado}</span>}</>}
      </div>
      <p className="text-2xl font-bold text-[#13335A] tabular-nums">
        {fmtMin(media.media)}
        <span className="block text-xs font-normal text-gray-500">média de {media.n} leituras nas horas escolhidas</span>
      </p>
    </section>
  );
}

function TooltipDia({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const { pct } = payload[0].payload;
  return (
    <div className="bg-white border border-gray-200 rounded-lg shadow-sm px-3 py-2 text-xs">
      <p className="font-semibold text-[#13335A] mb-1">{label}h00 a {label}h59</p>
      {payload.map((p) => (
        <p key={p.dataKey} className="text-gray-700">
          <span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ background: p.color }} />
          {p.name}: {fmtMin(p.value)} <span className="text-gray-400">({p.payload[`n_${p.dataKey}`]} leit.)</span>
        </p>
      ))}
      {pct != null && (
        <p className={`mt-1 pt-1 border-t border-gray-100 font-semibold ${Math.abs(pct) <= LIMIAR_PCT ? 'text-gray-600' : pct < 0 ? 'text-[#1F6B25]' : 'text-[#A3141A]'}`}>
          {Math.abs(pct) <= LIMIAR_PCT ? 'Sem mudança' : pct < 0 ? 'Melhorou' : 'Piorou'}: Waze com {Math.abs(pct)}% {pct < 0 ? 'menos' : 'mais'} tempo que o Google
        </p>
      )}
    </div>
  );
}

export default function WazeComparacao() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [rotasGoogle, setRotasGoogle] = useState([]);
  const [rotasWaze, setRotasWaze] = useState([]);
  const [erro, setErro] = useState('');
  const [g, setG] = useState({ id: '', data: hojeISO(), horas: [7, 8] });
  const [w, setW] = useState({ id: '', data: hojeISO(), horas: [7, 8] });
  const [mesmasHoras, setMesmasHoras] = useState(true);
  const [linhas, setLinhas] = useState(lerTabela);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    if (!user || user.perfilId !== 99) navigate('/');
  }, [user, navigate]);

  useEffect(() => {
    api.get('/api/dashboard/rotas')
      .then(({ data }) => setRotasGoogle([...data.rotas].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))))
      .catch(() => setErro('Não foi possível carregar as rotas do Google.'));
    api.get('/api/waze/rotas', { params: { dias: 1 } })
      .then(({ data }) => setRotasWaze(data.rotas))
      .catch(() => setErro('Não foi possível carregar as rotas do Waze. Confira se o coletor (npm run waze) está rodando.'));
  }, []);

  useEffect(() => {
    try { localStorage.setItem(CHAVE_TABELA, JSON.stringify(linhas)); } catch { /* sem storage: tabela só nesta sessão */ }
  }, [linhas]);

  const { isLoaded } = useJsApiLoader({
    googleMapsApiKey: import.meta.env.VITE_GOOGLE_MAPS_KEY || '',
    libraries: MAPS_LIBRARIES,
    language: 'pt-BR',
    region: 'BR',
  });
  const [linhaW, setLinhaW] = useState(null);
  useEffect(() => {
    if (!w.id) { setLinhaW(null); return; }
    let ativo = true;
    api.get(`/api/waze/linha/${w.id}`)
      .then(({ data }) => ativo && setLinhaW(data.line.map(([lat, lng]) => ({ lat, lng }))))
      .catch(() => ativo && setLinhaW([]));
    return () => { ativo = false; };
  }, [w.id]);

  const horasW = mesmasHoras ? g.horas : w.horas;
  const diaG = useDia('google', g.id, g.data);
  const diaW = useDia('waze', w.id, w.data);
  const mediaG = mediaNasHoras(diaG?.horas || [], g.horas, 'media', 'n');
  const mediaW = mediaNasHoras(diaW?.horas || [], horasW, 'media', 'n');
  const atual = resultado(mediaG.media, mediaW.media);

  const pontos = useMemo(() => Array.from({ length: 24 }, (_, h) => ({
    h,
    google: diaG?.horas?.[h]?.media ?? null, n_google: diaG?.horas?.[h]?.n || 0,
    waze: diaW?.horas?.[h]?.media ?? null, n_waze: diaW?.horas?.[h]?.n || 0,
  })).map((p) => ({ ...p, pct: p.google && p.waze != null ? Math.round(((p.waze - p.google) / p.google) * 100) : null })), [diaG, diaW]);

  const rotaG = rotasGoogle.find((r) => String(r.id) === String(g.id));
  const rotaW = rotasWaze.find((r) => r.id === w.id);
  const nomeG = rotaG?.name;
  const nomeW = rotaW?.name;
  const linkG = rotaG?.url || null;
  const linkW = rotaW ? linkWazeRota(rotaW) : null;
  const pathG = useMemo(() => {
    if (!rotaG) return null;
    if (!isLoaded || !rotaG.geometry) return [];
    return window.google.maps.geometry.encoding.decodePath(rotaG.geometry).map((p) => ({ lat: p.lat(), lng: p.lng() }));
  }, [isLoaded, rotaG]);
  // Linhas antigas da tabela não guardaram o link: procura pela rota com o mesmo nome
  const linkLinha = (lado, rotas, gerar) => lado.link ?? (() => { const r = rotas.find((x) => x.name === lado.nome); return r ? gerar(r) : null; })();

  const adicionar = () => setLinhas((ls) => [...ls, {
    google: { nome: nomeG, link: linkG, data: g.data, horas: g.horas, media: mediaG.media, n: mediaG.n },
    waze: { nome: nomeW, link: linkW, data: w.data, horas: horasW, media: mediaW.media, n: mediaW.n },
  }]);

  // Tabela separada por tabulação: cola direto no Excel
  const copiar = async () => {
    const cab = ['Rota Google', 'Dia Google', 'Horas Google', 'Google (min)', 'Rota Waze', 'Dia Waze', 'Horas Waze', 'Waze (min)', 'Diferença (min)', 'Variação (%)', 'Resultado'];
    const corpo = linhas.map((l) => {
      const r = resultado(l.google.media, l.waze.media);
      return [l.google.nome, fmtData(l.google.data), rotuloHoras(l.google.horas), fmtNum(l.google.media),
        l.waze.nome, fmtData(l.waze.data), rotuloHoras(l.waze.horas), fmtNum(l.waze.media),
        r ? fmtNum(r.dif) : '', r ? r.pct : '', r ? ESTILO_RESULTADO[r.tipo][0] : ''];
    });
    try {
      await navigator.clipboard.writeText([cab, ...corpo].map((c) => c.join('\t')).join('\n'));
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch { /* navegador sem permissão de área de transferência */ }
  };

  const podeAdicionar = mediaG.media != null && mediaW.media != null;

  return (
    <AppShell>
      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        <div className="max-w-6xl mx-auto space-y-4">

          <header>
            <h1 className="text-xl font-bold text-[#13335A]">Comparar Google × Waze</h1>
            <p className="text-sm text-gray-500 mt-0.5">
              Escolha uma rota do Google Maps e uma do Waze, o dia e as horas de cada lado. Cada comparação pode ir para a tabela.
            </p>
          </header>

          {erro && <p className="card text-sm text-[#E51B23]">{erro}</p>}

          <div className="grid gap-4 md:grid-cols-2">
            <Lado titulo="Google Maps" cor={COR_GOOGLE} rotas={rotasGoogle} rotaId={g.id}
              onRota={(id) => setG({ ...g, id })} data={g.data} onData={(data) => setG({ ...g, data })} dia={diaG} media={mediaG} link={linkG} app="Google Maps" path={pathG} isLoaded={isLoaded} />
            <Lado titulo="Waze" cor={COR_WAZE} rotas={rotasWaze} rotaId={w.id}
              onRota={(id) => setW({ ...w, id })} data={w.data} onData={(data) => setW({ ...w, data })} dia={diaW} media={mediaW} link={linkW} app="Waze" path={linhaW} isLoaded={isLoaded} />
          </div>

          <SeletorHoras titulo={mesmasHoras ? 'Horas (Google e Waze)' : 'Horas do Google'} horas={g.horas}
            onChange={(horas) => setG({ ...g, horas })} atalhos={ATALHOS} nota={null} />
          <label className="flex items-center gap-2 text-sm text-gray-700 px-1">
            <input type="checkbox" checked={mesmasHoras} onChange={(e) => { setMesmasHoras(e.target.checked); if (!e.target.checked) setW({ ...w, horas: g.horas }); }} />
            Usar as mesmas horas no Waze
          </label>
          {!mesmasHoras && (
            <SeletorHoras titulo="Horas do Waze" horas={w.horas} onChange={(horas) => setW({ ...w, horas })} atalhos={ATALHOS} nota={null} />
          )}

          <section className="card">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm text-gray-700">
                {podeAdicionar ? (
                  <>
                    Google {fmtMin(mediaG.media)} ({fmtData(g.data)}, {rotuloHoras(g.horas)}) × Waze {fmtMin(mediaW.media)} ({fmtData(w.data)}, {rotuloHoras(horasW)}):{' '}
                    <strong>{descreverVariacao(mediaG.media, mediaW.media).frase}</strong> ({fmtNum(Math.abs(atual.dif))} min a {atual.dif <= 0 ? 'menos' : 'mais'}){' '}
                    <Resultado r={atual} />
                  </>
                ) : 'Escolha as duas rotas, com leituras nas horas escolhidas, para comparar.'}
              </div>
              <button onClick={adicionar} disabled={!podeAdicionar} className="btn-primary disabled:opacity-40">
                Adicionar à tabela
              </button>
            </div>
          </section>

          <section className="card">
            <h2 className="text-sm font-semibold text-[#13335A] mb-2">Hora a hora nos dias escolhidos</h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={pontos} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid stroke="#E5E7EB" vertical={false} />
                  <XAxis dataKey="h" tickFormatter={(h) => `${h}h`} tick={{ fontSize: 11, fill: '#6B7280' }} interval={1} />
                  <YAxis tick={{ fontSize: 11, fill: '#6B7280' }} unit=" min" width={60} />
                  <Tooltip content={<TooltipDia />} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line dataKey="google" name={`Google ${fmtData(g.data)}`} stroke={COR_GOOGLE} strokeWidth={2} dot={{ r: 3 }} connectNulls={false} isAnimationActive={false} />
                  <Line dataKey="waze" name={`Waze ${fmtData(w.data)}`} stroke={COR_WAZE} strokeWidth={2} dot={{ r: 3 }} connectNulls={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="text-xs text-gray-500 mt-2">Média das leituras de cada hora. Passe o mouse numa hora para ver a variação do Waze em relação ao Google. O Google informa minutos inteiros; o Waze, segundos.</p>
          </section>

          <section className="card">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 className="text-sm font-semibold text-[#13335A]">Tabela de comparações</h2>
              {linhas.length > 0 && (
                <div className="flex gap-2">
                  <button onClick={copiar} className="px-3 py-1.5 text-sm rounded-md border border-gray-300 text-[#13335A] hover:bg-gray-50">
                    {copiado ? 'Tabela copiada' : 'Copiar para o Excel'}
                  </button>
                  <button onClick={() => setLinhas([])} className="px-3 py-1.5 text-sm rounded-md border border-gray-300 text-gray-600 hover:bg-gray-50">
                    Limpar tabela
                  </button>
                </div>
              )}
            </div>
            {linhas.length === 0 ? (
              <p className="text-sm text-gray-500">Nenhuma comparação ainda. Monte uma acima e clique em "Adicionar à tabela".</p>
            ) : (
              <div className="overflow-x-auto -mx-4 md:mx-0">
                <table className="w-full text-sm min-w-[760px]">
                  <thead>
                    <tr className="text-left text-xs text-gray-500 border-b border-gray-200">
                      <th className="py-2 px-2 font-medium">Google Maps</th>
                      <th className="py-2 px-2 font-medium text-right">Média</th>
                      <th className="py-2 px-2 font-medium">Waze</th>
                      <th className="py-2 px-2 font-medium text-right">Média</th>
                      <th className="py-2 px-2 font-medium text-right">Diferença</th>
                      <th className="py-2 px-2 font-medium">Resultado</th>
                      <th className="py-2 px-2"><span className="sr-only">Remover</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {linhas.map((l, i) => {
                      const r = resultado(l.google.media, l.waze.media);
                      return (
                        <tr key={i} className="border-b border-gray-100 align-top">
                          <td className="py-2 px-2">
                            <LinkRota nome={l.google.nome} link={linkLinha(l.google, rotasGoogle, (r) => r.url)} />
                            <p className="text-xs text-gray-500">{fmtData(l.google.data)} ({diaSemana(l.google.data)}) · {rotuloHoras(l.google.horas)} · {l.google.n} leit.</p>
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">{fmtMin(l.google.media)}</td>
                          <td className="py-2 px-2">
                            <LinkRota nome={l.waze.nome} link={linkLinha(l.waze, rotasWaze, linkWazeRota)} />
                            <p className="text-xs text-gray-500">{fmtData(l.waze.data)} ({diaSemana(l.waze.data)}) · {rotuloHoras(l.waze.horas)} · {l.waze.n} leit.</p>
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">{fmtMin(l.waze.media)}</td>
                          <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">
                            {r && <>{fmtNum(Math.abs(r.dif))} min a {r.dif <= 0 ? 'menos' : 'mais'}<span className="block text-xs text-gray-500">{Math.abs(r.pct)}% {r.pct <= 0 ? 'menos' : 'mais'} tempo</span></>}
                          </td>
                          <td className="py-2 px-2"><Resultado r={r} /></td>
                          <td className="py-2 px-2 text-right">
                            <button onClick={() => setLinhas((ls) => ls.filter((_, j) => j !== i))} className="text-xs text-gray-400 hover:text-[#E51B23]" aria-label="Remover comparação">
                              Remover
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-xs text-gray-500 mt-3">
              Resultado compara o Waze com o Google: tempo menor = melhorou; variação de até {LIMIAR_PCT}% = sem mudança.
              A tabela fica guardada neste navegador.
            </p>
          </section>
        </div>
      </div>
    </AppShell>
  );
}
