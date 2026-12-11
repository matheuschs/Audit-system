import { el } from '../../utils/dom.js';

/**
 * Envolve os campos de filtro que a página já constrói com uma barra
 * compacta: contagem de filtros ativos + botão "Limpar filtros". Não é um
 * componente de campo novo — cada página continua montando seus próprios
 * `<input>`/`<select>` como já fazia, isto só adiciona o entorno.
 *
 * Não decide como resetar cada campo (select tem "opção vazia" própria,
 * texto tem debounce, o dashboard tem UF em maiúscula) — cada página sabe
 * exatamente como e passa isso como `aoLimpar`. `atualizar()` precisa ser
 * chamada pela página depois de qualquer mudança de filtro (a barra não
 * observa `estado` sozinha, é um objeto simples, não reativo).
 */
/**
 * `chaves`: por padrão a contagem considera TODO campo de `estado` truthy.
 * Páginas com campo de ordenação/quantidade (que sempre têm um valor
 * padrão truthy, ex. `ordenar`/`limit` dos rankings) passam aqui só as
 * chaves que de fato restringem o resultado — senão a contagem nunca
 * chegaria a zero mesmo sem filtro nenhum aplicado.
 */
export function barraFiltros({ campos, estado, aoLimpar, chaves, classeFiltros = '' }) {
  const contagem = el('span', { class: 'filtros-barra__contagem', hidden: true });
  const botaoLimpar = el('button', {
    class: 'btn btn--secundario btn--pequeno', type: 'button', hidden: true,
    onclick: () => aoLimpar(),
  }, 'Limpar filtros');

  function atualizar() {
    const valores = chaves ? chaves.map((k) => estado[k]) : Object.values(estado);
    const ativos = valores.filter((v) => v !== '' && v !== null && v !== undefined && v !== false).length;
    contagem.hidden = ativos === 0;
    contagem.textContent = `${ativos} filtro${ativos === 1 ? '' : 's'} ativo${ativos === 1 ? '' : 's'}`;
    botaoLimpar.hidden = ativos === 0;
  }
  atualizar();

  const elemento = el('div', { class: 'filtros-barra' }, [
    el('div', { class: `filtros ${classeFiltros}`.trim() }, campos),
    el('div', { class: 'filtros-barra__rodape' }, [contagem, botaoLimpar]),
  ]);

  return { elemento, atualizar };
}

export default { barraFiltros };
