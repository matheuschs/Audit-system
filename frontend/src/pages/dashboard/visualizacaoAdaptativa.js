import { el } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';

/**
 * Regra compartilhada de "forma do gráfico segue o tamanho do dado" (seção
 * 29 do pedido de correção): um gráfico de ranking/donut com 1 categoria só
 * não é "tecnicamente correto mas visualmente ruim" — é a forma ERRADA para
 * aquele dado. Um valor único merece ser lido como número, não como barra
 * sozinha flutuando numa caixa vazia ou donut monocromático de 100%.
 *
 *   0 registros  → vazio (cartão já tem seu próprio estado vazio)
 *   1 categoria  → `metricaUnica()` abaixo
 *   2+ categorias → o gráfico de verdade (BarChart/DonutChart), sem mudança
 */
export function formaAdaptativa(contagem) {
  if (contagem === 0) return 'vazio';
  if (contagem === 1) return 'unica';
  return 'multipla';
}

/**
 * Estatística única: ícone + valor grande + rótulo + detalhe opcional
 * (percentual, contagem). Usada quando um cartão de ranking/distribuição
 * tem só UMA linha de dado — "Regional Sul — 81,3%" como uma barra grande
 * de leitura direta, não uma lista de ranking com posição 1 de 1.
 *
 * Reaproveita o vocabulário visual de `.metrica` (mesmo peso tipográfico dos
 * KPIs do topo) em vez de inventar um componente novo — um valor sozinho
 * dentro de um cartão de gráfico deve pesar como um KPI, porque é exatamente
 * isso que ele virou quando o dado colapsou pra uma linha só.
 *
 * Valor + detalhe sempre na MESMA linha ("81,3% · 2 auditoria(s)
 * finalizada(s)"), nunca empilhados: a altura real disponível por cartão na
 * grade sem scroll (medida de verdade em 1366/1440px) não sobrava para 3-4
 * linhas de conteúdo empilhado — achado real via `scrollHeight >
 * clientHeight`: "Evolução da conformidade" e "Conformidade por regional"
 * tinham o valor e o detalhe inteiros cortados por `overflow: hidden`,
 * sumindo o dado principal do cartão. Refluir na horizontal (o cartão
 * sempre tem largura de sobra) resolve sem perder informação nenhuma nem
 * encolher a fonte do valor abaixo do confortável.
 *
 * `compacta`: para os cartões de peso visual leve da linha 4 (Auditorias por
 * tipo, Status das tratativas — seção 32 do pedido: hierarquia de peso entre
 * blocos) — valor um degrau menor e sem a barra de progresso. Os cartões
 * "pesados" (Evolução, Regional, Ranking) continuam com `--txt-2xl` e barra.
 */
export function metricaUnica({ rotulo, valor, detalhe, nomeIcone, corBarra, fracaoBarra, compacta }) {
  return el('div', { class: `metrica-unica${compacta ? ' metrica-unica--compacta' : ''}` }, [
    el('div', { class: 'metrica-unica__cabecalho' }, [
      nomeIcone ? icone(nomeIcone, { tamanho: 20, classe: 'metrica-unica__icone' }) : null,
      // `title`: o rótulo trunca com ellipsis em uma linha (CSS) quando não
      // cabe — "52801 — Exemplo Quiosque Porto Alegre" é mais comum do
      // que parece num cartão estreito. O nome completo continua a um
      // hover de distância, mesmo padrão do rótulo dos KPIs (Metricas.js).
      el('span', { class: 'metrica-unica__rotulo', title: rotulo }, rotulo),
    ]),
    el('div', { class: 'metrica-unica__linha-valor' }, [
      el('strong', { class: 'metrica-unica__valor' }, valor),
      detalhe ? el('span', { class: 'sub' }, detalhe) : null,
    ]),
    Number.isFinite(fracaoBarra) && !compacta
      ? el('div', { class: 'metrica-unica__trilho' }, [
          el('div', {
            class: 'metrica-unica__barra',
            style: { width: `${Math.max(0, Math.min(100, fracaoBarra * 100))}%`, background: corBarra ?? 'var(--azul-500)' },
          }),
        ])
      : null,
  ]);
}

export default { formaAdaptativa, metricaUnica };
