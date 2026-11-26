// Variação de tempo de viagem escrita por extenso — nunca só "-81%".
// Tempo menor = melhorou. Variação de até LIMIAR_NORMAL% = sem mudança.
export const LIMIAR_NORMAL = 5;

const num = (v) => String(Math.round(v * 10) / 10).replace('.', ',');

export function descreverVariacao(antes, depois) {
  if (antes == null || depois == null || !antes) return null;
  const pct = Math.round(((depois - antes) / antes) * 100);
  const difMin = depois - antes;
  const tipo = Math.abs(pct) <= LIMIAR_NORMAL ? 'normal' : pct < 0 ? 'melhorou' : 'piorou';
  const p = Math.abs(pct);
  return {
    pct,
    difMin,
    tipo,
    titulo: { melhorou: 'Melhorou', piorou: 'Piorou', normal: 'Sem mudança' }[tipo],
    // "61% menos tempo" / "30% mais tempo" / "variação de 3%"
    frase: tipo === 'normal' ? `variação de ${p}%` : `${p}% ${pct < 0 ? 'menos' : 'mais'} tempo`,
    // "de 23,6 para 9,1 min (14,5 min a menos)"
    detalhe: `de ${num(antes)} para ${num(depois)} min (${num(Math.abs(difMin))} min a ${difMin <= 0 ? 'menos' : 'mais'})`,
  };
}

export const ESTILO_VARIACAO = {
  melhorou: { icone: '▼', cor: '#1F6B25', fundo: 'bg-[#34973B]/10 text-[#1F6B25]' },
  piorou: { icone: '▲', cor: '#A3141A', fundo: 'bg-[#E51B23]/10 text-[#A3141A]' },
  normal: { icone: '=', cor: '#4B5563', fundo: 'bg-gray-100 text-gray-600' },
};
