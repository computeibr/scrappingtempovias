# Waze (Traffic View)

> Seção visível só para Administradores na página Metodologia (as telas do Waze são só de Admin).

Além do Google Maps, o sistema lê o feed de rotas do programa Waze for Cities. A cada 5 minutos o feed é baixado e as leituras de todas as rotas cadastradas no Waze são gravadas no banco. As rotas são identificadas pelo código do próprio Waze.

## Situação de cada leitura

| Situação | O que significa |
|---|---|
| Com tempo | O Waze informou o tempo de percurso (em segundos) |
| Sem dados | A rota veio no feed, mas sem tempo calculado |
| Sem trânsito | A rota sumiu do feed naquela leitura — acontece quando a via está livre |

## Típico do Waze

Para cada rota, o Waze informa também o tempo que considera normal para aquele horário. A tela Antes × Depois (fonte Waze) mostra esse "típico" ao lado do tempo medido.

## Rota editada no Waze

Quando alguém edita a rota no Waze, ela mantém o código mas muda de extensão — leituras de antes e depois da edição medem caminhos diferentes, e a tela avisa. Desvios momentâneos (outra extensão por menos de 1 hora) não contam como edição.

## Google × Waze

A comparação entre as duas fontes é sempre pelo tempo total de origem a destino, não pela distância — os dois podem calcular caminhos diferentes. O Google informa minutos inteiros; o Waze, segundos.

## Perguntas

**Por que o Google mostra minutos inteiros e o Waze tem decimais?**
O Google Maps exibe o tempo arredondado em minutos ("7 min"); o feed do Waze traz o tempo em segundos. Por isso as médias do Waze têm casas decimais e são mais precisas em rotas curtas.

**O que quer dizer "Sem trânsito"?**
É a porcentagem de leituras em que a rota não veio no feed do Waze. Observamos que isso acontece quando a via está livre. Se essa porcentagem sobe depois de uma obra, é sinal de melhora.
