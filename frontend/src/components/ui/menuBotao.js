import { el } from '../../utils/dom.js';
import { icone } from './icones.js';

/**
 * Botão com menu ancorado (`<details>`/`<summary>` nativo) — para ações como
 * "Exportar" que hoje viram 3 botões soltos ocupando uma linha inteira. Sem
 * `<dialog>` (isso é `Modal.js`/`Drawer.js`, pensados para conteúdo maior e
 * foco preso): aqui é só um menu pequeno, e `<details>` já resolve teclado,
 * toggle e nenhuma dependência nova.
 *
 * `itens`: [{ rotulo, executar, desabilitado? }]. `executar` pode ser
 * assíncrono — o item fica desabilitado durante a execução, mesmo padrão de
 * `abrirDrawer`'s ações.
 */
export function menuBotao({ rotulo, nomeIcone = 'baixar', itens = [], classe = 'btn--secundario btn--pequeno' }) {
  const detalhes = el('details', { class: 'menu-botao' });
  const resumo = el('summary', { class: `menu-botao__gatilho btn ${classe}` }, [
    nomeIcone ? icone(nomeIcone, { tamanho: classe.includes('btn--exportar') ? 18 : 14 }) : null,
    el('span', {}, rotulo),
    el('span', { class: 'menu-botao__seta', 'aria-hidden': 'true' }),
  ]);

  const fechar = () => { detalhes.open = false; };

  const lista = el('ul', { class: 'menu-botao__lista', role: 'menu' }, itens.map((item) =>
    el('li', { role: 'none' }, [
      el('button', {
        type: 'button', role: 'menuitem', class: 'menu-botao__item',
        disabled: item.desabilitado,
        onclick: async (evento) => {
          const botao = evento.currentTarget;
          botao.disabled = true;
          try {
            await item.executar?.();
          } finally {
            botao.disabled = false;
            fechar();
          }
        },
      }, item.rotulo),
    ])));

  detalhes.append(resumo, lista);

  // A lista nasce `position: fixed` e é reposicionada aqui, e não com
  // `position: absolute` simples ancorado no `<details>` — o menu pode abrir
  // dentro de um container com `overflow: hidden` (ex. `.dashboard-pagina`,
  // que precisa disso pro layout sem scroll da grade de indicadores) e um
  // `absolute` comum fica cortado, invisível, no canto do container em vez
  // de flutuar sob o botão (achado real: menu "Exportar" abria em branco).
  // `fixed` mede a partir do viewport, então escapa qualquer `overflow`
  // ancestral, contanto que nenhum deles crie um novo containing block
  // (`transform`/`contain`/`filter`) — não é o caso aqui.
  const MARGEM = 8;
  const posicionar = () => {
    const retangulo = resumo.getBoundingClientRect();
    const larguraJanela = document.documentElement.clientWidth;

    // Alinha pela borda ESQUERDA do botão — a lista cresce para a direita
    // dele, nunca por cima do que fica à esquerda. Alinhar pela borda
    // direita (como o `.sino-painel` do topo faz) inverte esse crescimento
    // para a esquerda, e um botão colado na sidebar (ex. "Exportar" logo
    // depois dos filtros, achado real em `/dashboard`) faz a lista, com
    // `min-width: 12rem`, invadir a barra de navegação. `lista.offsetWidth`
    // só existe depois que o `<details>` abre e a lista entra no layout,
    // por isso mede aqui, não antes do toggle.
    const largura = lista.offsetWidth;
    let esquerda = retangulo.left;
    esquerda = Math.min(esquerda, larguraJanela - largura - MARGEM);
    esquerda = Math.max(esquerda, MARGEM);

    lista.style.top = `${retangulo.bottom + 4}px`;
    lista.style.left = `${esquerda}px`;
    lista.style.right = 'auto';
  };
  detalhes.addEventListener('toggle', () => {
    if (detalhes.open) posicionar();
  });
  // Rolagem/resize com o menu aberto: reposiciona, senão flutua no lugar
  // antigo. Mesma faxina de listener que `aoClicarFora` já faz abaixo.
  const aoRolarOuRedimensionar = () => {
    if (!detalhes.isConnected) {
      window.removeEventListener('scroll', aoRolarOuRedimensionar, true);
      window.removeEventListener('resize', aoRolarOuRedimensionar);
      return;
    }
    if (detalhes.open) posicionar();
  };
  window.addEventListener('scroll', aoRolarOuRedimensionar, true);
  window.addEventListener('resize', aoRolarOuRedimensionar);

  // Clique fora fecha o menu — `<details>` sozinho só fecha ao clicar de
  // novo no `<summary>` ou noutro `<details>` que abra.
  //
  // O listener é no `document` (precisa ouvir cliques em qualquer lugar da
  // página), mas este componente é uma função solta, sem o `aoDestruir` de
  // `core/Component.js` — e `DashboardPage.js` reconstrói a barra de
  // filtros inteira a cada troca de filtro. Sem remover o listener, cada
  // filtro aplicado vazaria mais um `document.addEventListener` apontando
  // para um `<details>` já fora do DOM. Em vez de exigir que quem chama
  // gerencie isso, o próprio listener se desliga assim que percebe que o
  // elemento não está mais conectado.
  const aoClicarFora = (evento) => {
    if (!detalhes.isConnected) {
      document.removeEventListener('click', aoClicarFora);
      return;
    }
    if (!detalhes.contains(evento.target)) fechar();
  };
  document.addEventListener('click', aoClicarFora);

  detalhes.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape') { fechar(); resumo.focus(); }
  });

  return { elemento: detalhes, fechar };
}

export default { menuBotao };
