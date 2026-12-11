import { el } from '../../utils/dom.js';

/**
 * Abas (tablist) — o padrão único do sistema para trocar PAINÉIS dentro da
 * mesma tela.
 *
 * Não confundir com filtro: botões que recortam a MESMA lista (ex.: "Não
 * lidas / Todas" em Notificações, chips de período) são `aria-pressed`, não
 * abas. Aba troca o conteúdo inteiro por outro painel.
 *
 * Teclado segue o padrão ARIA de tablist: ←/→ circulam, Home/End vão às
 * pontas, e só a aba ativa entra na ordem do Tab (roving tabindex).
 *
 * @param {object} p
 * @param {{ chave: string, rotulo: string, contador?: number }[]} p.itens
 * @param {string} p.ativa      chave da aba selecionada
 * @param {(chave: string) => void} p.aoTrocar
 * @param {string} p.rotulo     nome acessível do conjunto
 * @param {string} [p.idPainel] id do painel controlado (aria-controls)
 */
export function abas({ itens, ativa, aoTrocar, rotulo, idPainel }) {
  const botoes = itens.map((item) => el('button', {
    class: 'abas__item',
    type: 'button',
    role: 'tab',
    id: `aba-${item.chave}`,
    'aria-selected': String(item.chave === ativa),
    'aria-controls': idPainel ?? null,
    tabindex: item.chave === ativa ? '0' : '-1',
    onclick: () => { if (item.chave !== ativa) aoTrocar(item.chave); },
  }, [
    item.rotulo,
    Number.isFinite(item.contador) ? el('span', { class: 'abas__contador' }, String(item.contador)) : null,
  ]));

  const lista = el('div', { class: 'abas', role: 'tablist', 'aria-label': rotulo }, botoes);

  lista.addEventListener('keydown', (evento) => {
    const atual = botoes.indexOf(document.activeElement);
    if (atual < 0) return;
    const destino = {
      ArrowRight: (atual + 1) % botoes.length,
      ArrowLeft: (atual - 1 + botoes.length) % botoes.length,
      Home: 0,
      End: botoes.length - 1,
    }[evento.key];
    if (destino === undefined) return;
    evento.preventDefault();
    botoes[destino].focus();
    botoes[destino].click();
  });

  return lista;
}

export default { abas };
