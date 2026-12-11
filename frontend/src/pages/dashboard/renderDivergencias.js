import { el } from '../../utils/dom.js';
import { inteiro } from '../../utils/format.js';
import DonutChart from '../../components/charts/DonutChart.js';

/**
 * O cartão da aba "Classificação" (`renderCausas.js`): as divergências por CATEGORIA do produto
 * (`produtos.categoria`), em gráfico de pizza (rosca) com o total no centro.
 *
 * Desde 30/11/2026 a aba deixou de mostrar o tipo (falta, sobra, não localizado): a pergunta é
 * "em que parte do estoque estão as divergências". As seis maiores categorias aparecem uma a
 * uma (pizza com mais de oito fatias não se lê); o resto é somado em "Outras categorias", e
 * produto sem categoria cadastrada fica em "Sem categoria", ambos em cinza, para não parecerem
 * categorias de verdade.
 *
 * As cores das fatias são da paleta categórica da marca, na ordem, sem vermelho, âmbar nem verde:
 * esses três têm significado de falta, sobra e conforme no resto do sistema.
 */

const MAX_CATEGORIAS = 6;
const CORES_FATIAS = [
  'var(--serie-1)', 'var(--serie-5)', 'var(--serie-6)', 'var(--serie-7)', 'var(--serie-8)', 'var(--azul-300)',
];

/** [{ categoria, total, valor_absoluto }] → linhas prontas, com percentual sobre o total. */
export function agruparPorCategoria(distribuicao = []) {
  const validas = distribuicao.filter((c) => Number(c.total) > 0);
  const total = validas.reduce((soma, c) => soma + Number(c.total), 0);

  const nomeadas = validas.filter((c) => c.categoria).sort((a, b) => Number(b.total) - Number(a.total));
  const semCategoria = validas.find((c) => !c.categoria) ?? null;

  const linhas = nomeadas.slice(0, MAX_CATEGORIAS).map((c) => ({ ...c, tipo: 'categoria' }));
  const resto = nomeadas.slice(MAX_CATEGORIAS);
  if (resto.length) {
    linhas.push({
      categoria: `Outras categorias (${resto.length})`,
      total: resto.reduce((s, c) => s + Number(c.total), 0),
      valor_absoluto: resto.reduce((s, c) => s + Number(c.valor_absoluto ?? 0), 0),
      tipo: 'outras',
    });
  }
  if (semCategoria) linhas.push({ ...semCategoria, categoria: 'Sem categoria', tipo: 'sem' });

  return { total, linhas };
}

function montarCartao(titulo, descricao, corpo) {
  return el('section', { class: 'cartao' }, [
    el('h2', { class: 'cartao__titulo' }, titulo),
    el('p', { class: 'texto-suave' }, descricao),
    corpo,
  ]);
}

/** Devolve o cartão (não a linha inteira): `renderCausas.js` monta a grade. */
export function renderDivergencias(dados) {
  const { linhas } = agruparPorCategoria(dados.distribuicao_categoria);

  let indiceCor = 0;
  const grafico = new DonutChart({
    dados: linhas.map((l) => ({
      rotulo: l.categoria,
      valor: Number(l.total),
      cor: l.tipo === 'categoria'
        ? CORES_FATIAS[indiceCor++ % CORES_FATIAS.length]
        : (l.tipo === 'outras' ? 'var(--neutro-500)' : 'var(--texto-3)'),
    })),
    formatoValor: (v) => inteiro(v),
    rotuloTotal: 'divergências',
  });

  const container = el('div');
  grafico.mount(container);

  return [montarCartao(
    'Divergências por categoria',
    'Participação de cada categoria no total de produtos em divergência, nas auditorias finalizadas do período.',
    container,
  )];
}

export default { renderDivergencias, agruparPorCategoria };
