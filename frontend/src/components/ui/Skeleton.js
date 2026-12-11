import { el } from '../../utils/dom.js';

/**
 * Placeholders de carregamento (`.skeleton`, ver `styles/components.css`) —
 * primeiro uso de skeleton no projeto. Substituem o texto "Carregando…" nos
 * dois lugares de maior espera percebida: linhas de `DataTable` e os
 * cartões/gráficos do dashboard no primeiro carregamento.
 *
 * `aria-hidden`: o placeholder não tem conteúdo nenhum pra anunciar — quem
 * usa leitor de tela já sabe que a página carregou pelo `role="status"` do
 * Toast/pelo conteúdo real substituindo isto, não precisa ouvir "vazio,
 * vazio, vazio" enquanto os dados chegam.
 */

/** Um bloco retangular — cartão, título, gráfico. */
export function blocoSkeleton({ altura = '1rem', largura = '100%' } = {}) {
  return el('span', {
    class: 'skeleton',
    style: { height: altura, width: largura },
    'aria-hidden': 'true',
  });
}

/** Uma linha `<tr>` de tabela, com uma célula-skeleton por coluna. */
export function linhaSkeleton(numColunas) {
  return el(
    'tr',
    { class: 'skeleton-linha', 'aria-hidden': 'true' },
    Array.from({ length: numColunas }, (_, i) =>
      el('td', {}, blocoSkeleton({ altura: '.85rem', largura: i === 0 ? '70%' : '50%' }))),
  );
}

export default { blocoSkeleton, linhaSkeleton };
