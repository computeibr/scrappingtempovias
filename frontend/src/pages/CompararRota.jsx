import { useState, useEffect, useMemo } from 'react';
import {
  ResponsiveContainer, ComposedChart, LineChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceArea,
} from 'recharts';
import { useJsApiLoader } from '@react-google-maps/api';
import api from '../services/api';
import AppShell from '../components/AppShell';
import { useAuth } from '../contexts/AuthContext';
import { SeletorHoras, rotuloHoras, MapaTracado, MAPS_LIBRARIES, linkWazeRota } from './Waze';
import { descreverVariacao, ESTILO_VARIACAO } from '../utils/variacao';

// Antes × depois: a mesma rota do Google em dois períodos (ex.: antes e depois de uma obra).

const COR_ANTES = '#8A96A3';
const COR_DEPOIS = '#13335A';
const COR_ENTRE = '#C9CDD2';
const TURNOS = [
  ['Madrugada', [0, 1, 2, 3, 4, 5]],
  ['Manhã', [6, 7, 8, 9, 10, 11]],
  ['Tarde', [12, 13, 14, 15, 16, 17]],
  ['Noite', [18, 19, 20, 21, 22, 23]],
];
const ATALHOS = [...TURNOS, ['Dia todo', Array.from({ length: 24 }, (_, h) => h)]];
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const UTEIS = [1, 2, 3, 4, 5];

const isoSP = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const DIA_MS = 24 * 3600 * 1000;
const fmtData = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR');
const fmtDataCurta = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const fmtNum = (v) => (v == null ? '—' : String(Math.round(v * 10) / 10).replace('.', ','));
const fmtMin = (v) => (v == null ? '—' : `${fmtNum(v)} min`);

// Dias marcados → "seg a sex", "sáb e dom", "seg, qua e sex"
function rotuloDias(dias) {
  const s = [...dias].sort();
  if (s.length === 7) return 'todos os dias';
  if (s.join() === UTEIS.join()) return 'seg a sex';
  const nomes = s.map((d) => DIAS[d].toLowerCase());
  return nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}` : nomes[0];
}

// Média ponderada (pelas leituras) das horas de um turno
function mediaHoras(horas, lista) {
  let s = 0;
  let n = 0;
  for (const h of lista) { if (horas[h].n) { s += horas[h].media * horas[h].n; n += horas[h].n; } }
  return n ? s / n : null;
}

function Selo({ v, grande = false }) {
  if (!v) return null;
  const e = ESTILO_VARIACAO[v.tipo];
  return (
    <span className={`inline-flex items-center gap-1 rounded font-semibold whitespace-nowrap ${e.fundo} ${grande ? 'px-2.5 py-1 text-sm' : 'px-2 py-0.5 text-xs'}`}>
      <span aria-hidden="true">{e.icone}</span>{v.titulo}
    </span>
  );
}

function CampoData({ label, valor, onChange }) {
  return (
    <label className="block">
      <span className="text-xs text-gray-500">{label}</span>
      <input type="date" className="input mt-1" value={valor} max={isoSP(Date.now())} onChange={(e) => e.target.value && onChange(e.target.value)} />
    </label>
  );
}

function Periodo({ titulo, cor, ini, fim, onIni, onFim }) {
  return (
    <fieldset className="rounded-lg border border-gray-200 p-3">
      <legend className="flex items-center gap-2 px-1 text-sm font-semibold text-[#13335A]">
        <span className="w-3 h-3 rounded-full" style={{ background: cor }} aria-hidden="true" />{titulo}
      </legend>
      <div className="grid grid-cols-2 gap-2">
        <CampoData label="De" valor={ini} onChange={onIni} />
        <CampoData label="Até" valor={fim} onChange={onFim} />
      </div>
    </fieldset>
  );
}

// Indicador com o antes → depois e uma frase que explica o número
function Indicador({ titulo, antes, depois, texto, v }) {
  return (
    <div className="card">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-semibold text-[#13335A]">{titulo}</h3>
        <Selo v={v} />
      </div>
      {antes !== undefined && (
        <p className="mt-2 text-lg font-bold text-[#13335A] tabular-nums">
          <span className="text-gray-500 font-semibold">{antes}</span>
          <span className="mx-1.5 text-gray-400" aria-label="para">→</span>
          {depois}
        </p>
      )}
      <p className="mt-1 text-sm text-gray-600 leading-snug">{texto}</p>
    </div>
  );
}

function TooltipHora({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const v = descreverVariacao(p.antes, p.depois);
  return (
    <div className="bg-white border border-gray-200 rounded-lg shadow-sm px-3 py-2 text-xs">
      <p className="font-semibold text-[#13335A] mb-1">{label}h00 a {label}h59</p>
      <p><span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ background: COR_ANTES }} />Antes: {fmtMin(p.antes)} <span className="text-gray-400">({p.nAntes} leit.)</span></p>
      {p.faixa && <p className="text-gray-500 ml-3.5">comum: {fmtNum(p.faixa[0])} a {fmtNum(p.faixa[1])} min</p>}
      <p><span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ background: COR_DEPOIS }} />Depois: {fmtMin(p.depois)} <span className="text-gray-400">({p.nDepois} leit.)</span></p>
      {v && <p className="mt-1 pt-1 border-t border-gray-100 font-semibold" style={{ color: ESTILO_VARIACAO[v.tipo].cor }}>{v.titulo}: {v.frase}</p>}
    </div>
  );
}

function TooltipDia({ active, payload }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const nome = p.periodo === 'antes' ? 'Antes' : p.periodo === 'depois' ? 'Depois' : 'Entre os períodos';
  return (
    <div className="bg-white border border-gray-200 rounded-lg shadow-sm px-3 py-2 text-xs">
      <p className="font-semibold text-[#13335A]">{fmtData(p.d)} · {DIAS[new Date(`${p.d}T12:00:00`).getDay()].toLowerCase()}</p>
      <p className="text-gray-700">{nome}: {fmtMin(p.media)} <span className="text-gray-400">({p.n} leit.)</span></p>
      {p.feriado && <p className="text-[#E95F3E]">Feriado: {p.feriado}</p>}
    </div>
  );
}

// "3,2 km" / "750 m" → km
function kmNum(txt) {
  if (!txt) return null;
  const n = parseFloat(String(txt).replace(',', '.'));
  return Number.isNaN(n) ? null : /km/.test(txt) ? n : n / 1000;
}

// Horas escolhidas em blocos contínuos, para sombrear no gráfico
function blocos(horas) {
  const out = [];
  [...horas].sort((a, b) => a - b).forEach((h) => {
    const u = out[out.length - 1];
    if (u && u[1] === h - 1) u[1] = h; else out.push([h, h]);
  });
  return out;
}

export default function CompararRota() {
  const hoje = Date.now();
  const { user } = useAuth();
  const ehAdmin = user?.perfilId === 99;
  const [fonte, setFonte] = useState('google'); // 'google' | 'waze' (Waze só para Admin)
  const [rotas, setRotas] = useState([]);
  const [rotasWaze, setRotasWaze] = useState([]);
  const [linhaWaze, setLinhaWaze] = useState(null);
  const [categoria, setCategoria] = useState('');
  const [rotaId, setRotaId] = useState('');
  const [aIni, setAIni] = useState(isoSP(hoje - 63 * DIA_MS));
  const [aFim, setAFim] = useState(isoSP(hoje - 8 * DIA_MS));
  const [bIni, setBIni] = useState(isoSP(hoje - 7 * DIA_MS));
  const [bFim, setBFim] = useState(isoSP(hoje));
  const [dias, setDias] = useState(UTEIS);
  const [horas, setHoras] = useState(TURNOS[1][1]);
  const [feriados, setFeriados] = useState(false);
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    api.get('/api/dashboard/rotas')
      .then(({ data }) => setRotas([...data.rotas].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))))
      .catch(() => setErro('Não foi possível carregar as rotas.'));
  }, []);

  useEffect(() => {
    if (!ehAdmin) return;
    api.get('/api/waze/rotas', { params: { dias: 1 } })
      .then(({ data }) => setRotasWaze([...data.rotas].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR'))))
      .catch(() => setRotasWaze([]));
  }, [ehAdmin]);

  const ehWaze = fonte === 'waze';
  const nomeFonte = ehWaze ? 'Waze' : 'Google Maps';
  const trocarFonte = (f) => { setFonte(f); setRotaId(''); setCategoria(''); setDados(null); };

  // Traçado da rota escolhida (geometry do cadastro) para o mapa
  const { isLoaded } = useJsApiLoader({
    googleMapsApiKey: import.meta.env.VITE_GOOGLE_MAPS_KEY || '',
    libraries: MAPS_LIBRARIES,
    language: 'pt-BR',
    region: 'BR',
  });
  const rotasDaFonte = ehWaze ? rotasWaze : rotas;
  const rotaSel = rotasDaFonte.find((r) => String(r.id) === String(rotaId));
  const linkRota = !rotaSel ? null : ehWaze ? linkWazeRota(rotaSel) : rotaSel.url;

  // Traçado do Waze vem do catálogo (line); o do Google, da geometry do cadastro
  useEffect(() => {
    if (!ehWaze || !rotaId) { setLinhaWaze(null); return; }
    let ativo = true;
    api.get(`/api/waze/linha/${rotaId}`)
      .then(({ data }) => ativo && setLinhaWaze(data.line.map(([lat, lng]) => ({ lat, lng }))))
      .catch(() => ativo && setLinhaWaze([]));
    return () => { ativo = false; };
  }, [ehWaze, rotaId]);
  const tracado = useMemo(() => {
    if (!isLoaded || !rotaSel) return null;
    const path = ehWaze
      ? (linhaWaze || [])
      : rotaSel.geometry ? window.google.maps.geometry.encoding.decodePath(rotaSel.geometry).map((p) => ({ lat: p.lat(), lng: p.lng() })) : [];
    if (!path.length) return null;
    const bounds = new window.google.maps.LatLngBounds();
    path.forEach((p) => bounds.extend(p));
    return { path, bounds };
  }, [isLoaded, rotaSel, ehWaze, linhaWaze]);

  // Categoria filtra a lista de rotas do seletor
  const categorias = useMemo(() => [...new Set(rotas.map((r) => r.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [rotas]);
  const rotasFiltradas = categoria ? rotas.filter((r) => (categoria === '__sem' ? !r.categoria : r.categoria === categoria)) : rotas;
  const escolherCategoria = (c) => {
    setCategoria(c);
    const atual = rotas.find((r) => String(r.id) === String(rotaId));
    if (atual && c && (c === '__sem' ? atual.categoria : atual.categoria !== c)) setRotaId('');
  };

  const periodosOk = aIni <= aFim && bIni <= bFim;
  useEffect(() => {
    if (!rotaId || !periodosOk) { setDados(null); return; }
    let ativo = true;
    setCarregando(true);
    setErro('');
    api.get(ehWaze ? `/api/comparar-rota/waze/${rotaId}` : `/api/comparar-rota/${rotaId}`, {
      params: { aIni, aFim, bIni, bFim, dias: dias.join(','), horas: horas.join(','), feriados: feriados ? 1 : 0 },
    })
      .then(({ data }) => ativo && setDados(data))
      .catch((e) => ativo && setErro(e.response?.data?.mensagem || 'Não foi possível montar a comparação.'))
      .finally(() => ativo && setCarregando(false));
    return () => { ativo = false; };
  }, [rotaId, aIni, aFim, bIni, bFim, dias, horas, feriados, periodosOk, ehWaze]);

  const alternarDia = (d) => {
    const novos = dias.includes(d) ? dias.filter((x) => x !== d) : [...dias, d];
    if (novos.length) setDias(novos.sort());
  };

  const A = dados?.antes;
  const B = dados?.depois;
  const veredito = A && B ? descreverVariacao(A.media, B.media) : null;
  const contexto = `${rotuloDias(dias)} · ${rotuloHoras(horas)}${feriados ? '' : ' · sem feriados'}`;

  const pontosHora = useMemo(() => (A && B ? A.horas.map((a, h) => ({
    h,
    antes: a.media, nAntes: a.n, faixa: a.n ? [a.p25, a.p75] : null,
    depois: B.horas[h].media, nDepois: B.horas[h].n,
  })) : []), [A, B]);

  const serie = useMemo(() => (dados?.serie || []).map((p) => ({
    ...p,
    sAntes: p.periodo === 'antes' ? p.media : null,
    sDepois: p.periodo === 'depois' ? p.media : null,
    sEntre: p.periodo ? null : p.media,
  })), [dados]);
  const faixaSerie = (ini, fim) => {
    const ds = serie.filter((p) => p.d >= ini && p.d <= fim).map((p) => p.d);
    return ds.length ? [ds[0], ds[ds.length - 1]] : null;
  };
  const faixaA = faixaSerie(aIni, aFim);
  const faixaB = faixaSerie(bIni, bFim);

  const copiar = async () => {
    const linhas = [['Hora', 'Antes (min)', 'Leituras antes', 'Depois (min)', 'Leituras depois', 'Resultado', 'Variação']];
    pontosHora.forEach((p) => {
      const v = descreverVariacao(p.antes, p.depois);
      linhas.push([`${p.h}h`, fmtNum(p.antes), p.nAntes, fmtNum(p.depois), p.nDepois, v?.titulo || '', v?.frase || '']);
    });
    TURNOS.forEach(([nome, hs]) => {
      const a = mediaHoras(A.horas, hs);
      const b = mediaHoras(B.horas, hs);
      const v = descreverVariacao(a, b);
      linhas.push([nome, fmtNum(a), '', fmtNum(b), '', v?.titulo || '', v?.frase || '']);
    });
    try {
      await navigator.clipboard.writeText(linhas.map((l) => l.join('\t')).join('\n'));
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch { /* sem permissão de área de transferência */ }
  };

  const nvAntes = A ? descreverVariacao(A.p90, B.p90) : null;
  // Caminho mudou entre os períodos: distância mais frequente difere mais de 5%
  const kmA = kmNum(A?.km);
  const kmB = kmNum(B?.km);
  const caminhoMudou = kmA && kmB && Math.abs(kmB - kmA) / kmA > 0.05;
  const totalNormal = dados ? dados.normalidade.acima + dados.normalidade.abaixo + dados.normalidade.dentro : 0;

  return (
    <AppShell>
      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        <div className="max-w-6xl mx-auto space-y-4">

          <header className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold text-[#13335A]">Antes × depois da rota</h1>
              <p className="text-sm text-gray-500 mt-0.5">Compare a mesma rota em dois períodos, por exemplo antes e depois de uma obra. Fonte: {nomeFonte}.</p>
            </div>
            {ehAdmin && (
              <div className="flex rounded-lg border border-gray-300 bg-white overflow-hidden" role="group" aria-label="Fonte dos dados">
                {[['google', 'Google Maps', '/google-maps.png'], ['waze', 'Waze', null]].map(([valor, nome, logo]) => (
                  <button
                    key={valor}
                    onClick={() => fonte !== valor && trocarFonte(valor)}
                    aria-pressed={fonte === valor}
                    className={`flex items-center gap-2 px-3 py-1.5 text-sm transition-colors ${fonte === valor ? 'bg-[#13335A] text-white' : 'text-[#13335A] hover:bg-gray-50'}`}
                  >
                    {logo
                      ? <img src={logo} alt="" className="w-4 h-4" />
                      : <span className={`relative block w-4 h-4 overflow-hidden rounded-sm ${fonte === valor ? '' : 'bg-[#13335A]'}`}><img src="/waze-logo.webp" alt="" className="absolute right-0 top-0 h-4 w-auto max-w-none" /></span>}
                    {nome}
                  </button>
                ))}
              </div>
            )}
          </header>

          {/* Filtros — no alto, como no painel do Power BI */}
          <section className="card space-y-4">
            <div className={`grid gap-3 ${ehWaze ? '' : 'md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]'}`}>
              {!ehWaze && <label className="block">
                <span className="text-xs text-gray-500">Categoria</span>
                <select className="input mt-1" value={categoria} onChange={(e) => escolherCategoria(e.target.value)}>
                  <option value="">Todas as categorias ({rotas.length} rotas)</option>
                  {categorias.map((c) => <option key={c} value={c}>{c} ({rotas.filter((r) => r.categoria === c).length})</option>)}
                  {rotas.some((r) => !r.categoria) && <option value="__sem">Sem categoria ({rotas.filter((r) => !r.categoria).length})</option>}
                </select>
              </label>}
              <label className="block">
                <span className="text-xs text-gray-500">Rota</span>
                <select className="input mt-1" value={rotaId} onChange={(e) => setRotaId(e.target.value)}>
                  <option value="">Escolha a rota{ehWaze ? ` do Waze (${rotasWaze.length})` : categoria ? ` (${rotasFiltradas.length})` : ''}</option>
                  {(ehWaze ? rotasWaze : rotasFiltradas).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </label>
            </div>
            <div>
              {rotaSel && (
                tracado ? (
                  <div className="mt-2">
                    <MapaTracado key={`${fonte}-${rotaSel.id}`} path={tracado.path} cor={COR_DEPOIS} bounds={tracado.bounds} link={linkRota} classe="w-full h-48 rounded-lg" controles={false} />
                  </div>
                ) : (
                  <div className="mt-2 h-48 rounded-lg bg-gray-50 flex items-center justify-center text-xs text-gray-400">
                    {(ehWaze ? linhaWaze === null : rotaSel.geometry) ? 'Carregando mapa…' : 'Rota sem traçado cadastrado.'}
                  </div>
                )
              )}
              {caminhoMudou && (
                <p className="mt-2 text-sm rounded-md bg-[#F9C600]/15 text-[#5C4500] px-3 py-2 leading-snug">
                  <strong>O caminho mudou.</strong> Antes o {nomeFonte} fazia esta rota em <strong>{A.km}</strong>; depois, em <strong>{B.km}</strong>.
                  {' '}O mapa mostra o traçado {ehWaze ? 'atual da rota no Waze' : 'cadastrado, que pode ser o de antes da mudança'}. Para ver o caminho de hoje, abra a rota no {nomeFonte}.
                  {' '}A comparação de tempo vale de origem a destino, qualquer que seja o caminho.
                </p>
              )}
              {dados?.edicoes?.length > 0 && (
                <p className="mt-2 text-sm rounded-md bg-[#F9C600]/15 text-[#5C4500] px-3 py-2 leading-snug">
                  <strong>A rota foi editada no Waze</strong> em {dados.edicoes.map((e) => `${new Date(e.desde).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} (passou a ter ${e.km})`).join(', ')}.
                  {' '}Leituras de antes e depois da edição medem caminhos diferentes; prefira períodos do mesmo lado da edição.
                </p>
              )}
              {linkRota && (
                <a href={linkRota} target="_blank" rel="noopener noreferrer" className="inline-block mt-1 text-xs font-medium text-[#2C678C] hover:text-[#13335A] underline underline-offset-2">
                  Abrir a rota no {nomeFonte}
                </a>
              )}
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <Periodo titulo="Antes" cor={COR_ANTES} ini={aIni} fim={aFim} onIni={setAIni} onFim={setAFim} />
              <Periodo titulo="Depois" cor={COR_DEPOIS} ini={bIni} fim={bFim} onIni={setBIni} onFim={setBFim} />
            </div>
            {!periodosOk && <p className="text-sm text-[#E51B23]">Em cada período, a data "De" precisa ser igual ou anterior à data "Até".</p>}
            <p className="text-xs text-gray-500 -mt-2">Para comparar um dia só, use a mesma data em "De" e "Até".</p>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="flex flex-wrap gap-1" role="group" aria-label="Dias da semana">
                {DIAS.map((nome, d) => (
                  <button key={nome} onClick={() => alternarDia(d)} aria-pressed={dias.includes(d)}
                    className={`px-3 py-1.5 text-sm rounded-md transition-colors ${dias.includes(d) ? 'bg-[#13335A] text-white' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}>
                    {nome}
                  </button>
                ))}
              </div>
              <div className="flex gap-1.5 text-xs">
                <button onClick={() => setDias(UTEIS)} className="px-2.5 py-1 rounded-md border border-gray-300 text-[#13335A] hover:bg-gray-50">Seg a sex</button>
                <button onClick={() => setDias([0, 6])} className="px-2.5 py-1 rounded-md border border-gray-300 text-[#13335A] hover:bg-gray-50">Fim de semana</button>
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={feriados} onChange={(e) => setFeriados(e.target.checked)} />
                Incluir feriados
              </label>
            </div>
          </section>

          <SeletorHoras titulo="Horas" horas={horas} onChange={setHoras} atalhos={ATALHOS} nota={null} />

          {erro && <p className="card text-sm text-[#E51B23]">{erro}</p>}
          {!rotaId && <p className="card text-sm text-gray-500">Escolha uma rota para ver a comparação.</p>}
          {rotaId && carregando && !dados && <p className="card text-sm text-gray-500">Calculando…</p>}

          {A && B && (
            <div className={`space-y-4 transition-opacity ${carregando ? 'opacity-60' : ''}`}>

              {/* Resultado principal, escrito por extenso */}
              <section className="card">
                <div className="grid gap-4 md:grid-cols-[1.4fr_1fr_1fr] md:items-center">
                  <div>
                    {veredito ? (
                      <>
                        <p className="text-3xl font-bold" style={{ color: ESTILO_VARIACAO[veredito.tipo].cor }}>
                          <span aria-hidden="true">{ESTILO_VARIACAO[veredito.tipo].icone} </span>{veredito.titulo}
                        </p>
                        <p className="text-lg text-gray-800 mt-1">
                          {veredito.tipo === 'normal'
                            ? <>O tempo de viagem ficou praticamente igual ({veredito.frase}).</>
                            : <>A viagem passou a levar <strong>{veredito.frase}</strong>.</>}
                        </p>
                        <p className="text-sm text-gray-600 mt-0.5">Média {veredito.detalhe}.</p>
                      </>
                    ) : <p className="text-gray-500">Sem leituras suficientes em um dos períodos.</p>}
                    <p className="text-xs text-gray-500 mt-2">{contexto}. Tempo menor = melhorou.</p>
                  </div>
                  {[['Antes', A, aIni, aFim, COR_ANTES], ['Depois', B, bIni, bFim, COR_DEPOIS]].map(([nome, P, ini, fim, cor]) => (
                    <div key={nome} className="rounded-lg bg-gray-50 p-3">
                      <p className="text-xs text-gray-500 flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ background: cor }} aria-hidden="true" />{nome}
                      </p>
                      <p className="text-3xl font-bold text-[#13335A] tabular-nums mt-0.5">{fmtMin(P.media)}</p>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {ini === fim ? fmtData(ini) : `${fmtData(ini)} a ${fmtData(fim)}`} · {P.dias} {P.dias === 1 ? 'dia' : 'dias'} · {P.n} leituras
                      </p>
                    </div>
                  ))}
                </div>
                {(A.dias < 5 || B.dias < 5) && A.n > 0 && B.n > 0 && (
                  <p className="mt-3 text-xs rounded-md bg-[#F9C600]/15 text-[#7A5C00] px-3 py-2">
                    {A.dias <= B.dias ? 'O período antes' : 'O período depois'} tem só {Math.min(A.dias, B.dias)} {Math.min(A.dias, B.dias) === 1 ? 'dia' : 'dias'} com leituras.
                    Um dia atípico pesa muito — o resultado pode mudar com mais dias.
                  </p>
                )}
              </section>

              {/* O que mais a comparação mostra */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Indicador
                  titulo="Normalidade"
                  texto={totalNormal
                    ? `Comparado ao que era comum antes, o depois ficou acima em ${dados.normalidade.acima}, dentro em ${dados.normalidade.dentro} e abaixo em ${dados.normalidade.abaixo} das ${totalNormal} horas escolhidas.`
                    : 'Sem horas com leituras nos dois períodos.'}
                  v={totalNormal ? { tipo: dados.normalidade.acima > totalNormal / 2 ? 'piorou' : dados.normalidade.abaixo > totalNormal / 2 ? 'melhorou' : 'normal', titulo: dados.normalidade.acima > totalNormal / 2 ? 'Acima do normal' : dados.normalidade.abaixo > totalNormal / 2 ? 'Abaixo do normal' : 'Dentro do normal' } : null}
                />
                <Indicador
                  titulo="Previsibilidade"
                  antes={fmtMin(A.p90)} depois={fmtMin(B.p90)}
                  texto={`Em 9 de cada 10 viagens o tempo ficou até esse valor. Quanto menor, mais dá para confiar no horário de chegada.`}
                  v={nvAntes}
                />
                <Indicador
                  titulo="Comparado à via livre"
                  antes={A.indice != null ? `${fmtNum(A.indice)}×` : '—'} depois={B.indice != null ? `${fmtNum(B.indice)}×` : '—'}
                  texto={`Quantas vezes o tempo da madrugada (via livre: ${fmtMin(A.viaLivre)} antes, ${fmtMin(B.viaLivre)} depois). 1× = sem trânsito.`}
                  v={descreverVariacao(A.indice, B.indice)}
                />
                <Indicador
                  titulo="Horas congestionadas por dia"
                  antes={A.horasCongestionadas ?? '—'} depois={B.horasCongestionadas ?? '—'}
                  texto="Horas do dia com tempo médio pelo menos 1,5× o da via livre (considera as 24 horas, nos dias escolhidos)."
                  v={descreverVariacao(A.horasCongestionadas || null, B.horasCongestionadas)}
                />
                <Indicador
                  titulo="Hora de pico"
                  antes={A.pico ? `${A.pico.h}h` : '—'} depois={B.pico ? `${B.pico.h}h` : '—'}
                  texto={A.pico && B.pico ? `Hora mais lenta do dia: ${fmtMin(A.pico.media)} antes e ${fmtMin(B.pico.media)} depois.${A.pico.h !== B.pico.h ? ` O pico ${B.pico.h < A.pico.h ? 'adiantou' : 'atrasou'} ${Math.abs(B.pico.h - A.pico.h)}h.` : ''}` : 'Sem leituras suficientes.'}
                  v={A.pico && B.pico ? descreverVariacao(A.pico.media, B.pico.media) : null}
                />
                <Indicador
                  titulo="Desvios de caminho"
                  antes={A.desvioPct != null ? `${fmtNum(A.desvioPct)}%` : '—'} depois={B.desvioPct != null ? `${fmtNum(B.desvioPct)}%` : '—'}
                  texto={`Leituras em que o ${nomeFonte} mandou por um caminho diferente do mais comum no período (${A.km || '—'} antes, ${B.km || '—'} depois). Sobe quando há interdição ou desvio.`}
                />
                {ehWaze && (
                  <>
                    <Indicador
                      titulo="Típico do Waze"
                      antes={fmtMin(A.tipico)} depois={fmtMin(B.tipico)}
                      texto={`Tempo que o próprio Waze considera normal nesses horários. Medido no depois: ${fmtMin(B.media)}${B.media != null && B.tipico ? ` — ${B.media <= B.tipico ? 'igual ou abaixo' : 'acima'} do típico` : ''}.`}
                    />
                    <Indicador
                      titulo="Sem trânsito"
                      antes={A.ausentePct != null ? `${fmtNum(A.ausentePct)}%` : '—'} depois={B.ausentePct != null ? `${fmtNum(B.ausentePct)}%` : '—'}
                      texto="Leituras em que a rota sumiu do feed do Waze, o que acontece quando a via está livre. Quanto maior, melhor."
                      v={A.ausentePct && B.ausentePct != null ? descreverVariacao(B.ausentePct, A.ausentePct) : null}
                    />
                  </>
                )}
              </div>

              {/* Hora a hora */}
              <section className="card">
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                  <h2 className="text-sm font-semibold text-[#13335A]">Média por hora</h2>
                  <p className="text-xs text-gray-500">{rotuloDias(dias)} · faixa cinza = tempo comum antes (metade central das leituras)</p>
                </div>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={pontosHora} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                      <CartesianGrid stroke="#E5E7EB" vertical={false} />
                      {blocos(horas).map(([a, b]) => (
                        <ReferenceArea key={a} x1={a} x2={b} fill="#00C0F3" fillOpacity={0.08} stroke="none" />
                      ))}
                      <XAxis dataKey="h" tickFormatter={(h) => `${h}h`} tick={{ fontSize: 11, fill: '#6B7280' }} interval={1} />
                      <YAxis tick={{ fontSize: 11, fill: '#6B7280' }} unit=" min" width={60} />
                      <Tooltip content={<TooltipHora />} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Area dataKey="faixa" name="Comum antes" fill={COR_ANTES} fillOpacity={0.18} stroke="none" isAnimationActive={false} legendType="square" />
                      <Line dataKey="antes" name="Antes" stroke={COR_ANTES} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                      <Line dataKey="depois" name="Depois" stroke={COR_DEPOIS} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
                <p className="text-xs text-gray-500 mt-1">Fundo azul claro = horas escolhidas. Passe o mouse numa hora para ver o resultado.</p>
              </section>

              {/* Por turno */}
              <section className="grid gap-4 grid-cols-2 lg:grid-cols-4">
                {TURNOS.map(([nome, hs]) => {
                  const a = mediaHoras(A.horas, hs);
                  const b = mediaHoras(B.horas, hs);
                  const v = descreverVariacao(a, b);
                  return (
                    <div key={nome} className="card">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-[#13335A]">{nome}</h3>
                        <Selo v={v} />
                      </div>
                      <p className="text-xs text-gray-500">{hs[0]}h–{hs[hs.length - 1] + 1}h</p>
                      <p className="mt-2 text-lg font-bold text-[#13335A] tabular-nums">
                        <span className="text-gray-500 font-semibold">{fmtNum(a)}</span>
                        <span className="mx-1.5 text-gray-400">→</span>{fmtMin(b)}
                      </p>
                      {v && <p className="text-xs text-gray-600 mt-0.5">{v.frase}</p>}
                    </div>
                  );
                })}
              </section>

              {/* Ao longo dos dias */}
              <section className="card">
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                  <h2 className="text-sm font-semibold text-[#13335A]">Média por dia</h2>
                  <p className="text-xs text-gray-500">{contexto}</p>
                </div>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={serie} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                      <CartesianGrid stroke="#E5E7EB" vertical={false} />
                      {faixaA && <ReferenceArea x1={faixaA[0]} x2={faixaA[1]} fill={COR_ANTES} fillOpacity={0.08} stroke="none" />}
                      {faixaB && <ReferenceArea x1={faixaB[0]} x2={faixaB[1]} fill={COR_DEPOIS} fillOpacity={0.08} stroke="none" />}
                      <XAxis dataKey="d" tickFormatter={fmtDataCurta} tick={{ fontSize: 11, fill: '#6B7280' }} minTickGap={24} />
                      <YAxis tick={{ fontSize: 11, fill: '#6B7280' }} unit=" min" width={60} />
                      <Tooltip content={<TooltipDia />} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Line dataKey="sAntes" name="Antes" stroke={COR_ANTES} strokeWidth={2} dot={{ r: 2.5 }} connectNulls={false} isAnimationActive={false} />
                      <Line dataKey="sEntre" name="Entre os períodos" stroke={COR_ENTRE} strokeWidth={2} dot={{ r: 2.5 }} connectNulls={false} isAnimationActive={false} />
                      <Line dataKey="sDepois" name="Depois" stroke={COR_DEPOIS} strokeWidth={2} dot={{ r: 2.5 }} connectNulls={false} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </section>

              {/* Piores dias + exportação */}
              <section className="grid gap-4 md:grid-cols-2">
                {[['Dias mais lentos — antes', A], ['Dias mais lentos — depois', B]].map(([titulo, P]) => (
                  <div key={titulo} className="card">
                    <h2 className="text-sm font-semibold text-[#13335A] mb-2">{titulo}</h2>
                    {P.piores.length ? (
                      <ol className="space-y-1 text-sm">
                        {P.piores.map((p) => (
                          <li key={p.d} className="flex justify-between gap-2">
                            <span>{fmtData(p.d)} <span className="text-gray-400">({DIAS[new Date(`${p.d}T12:00:00`).getDay()].toLowerCase()})</span></span>
                            <span className="tabular-nums font-semibold text-[#13335A]">{fmtMin(p.media)}</span>
                          </li>
                        ))}
                      </ol>
                    ) : <p className="text-sm text-gray-500">Sem leituras.</p>}
                  </div>
                ))}
              </section>

              <div className="flex justify-end">
                <button onClick={copiar} className="px-3 py-1.5 text-sm rounded-md border border-gray-300 bg-white text-[#13335A] hover:bg-gray-50">
                  {copiado ? 'Tabela copiada' : 'Copiar hora a hora e turnos para o Excel'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
