import { el } from '../../utils/dom.js';
import { icone } from './icones.js';

/**
 * Menu de ações de uma linha (o "três pontos").
 *
 * Posição FIXA, ancorada no botão: dentro de uma tabela com rolagem
 * horizontal, um menu absoluto seria cortado pela caixa da tabela. Fecha com
 * clique fora, Esc, rolagem ou ao escolher um item. Mesmo vocabulário visual
 * do menu do usuário (`.menu-usuario__item`), o único dropdown do projeto.
 *
 * `itens`: `[{ rotulo, icone?, executar, perigo? }]`.
 */
export function botaoMenuAcoes({ rotulo = 'Mais ações', itens }) {
  const botao = el('button', {
    class: 'btn-icone menu-acoes__gatilho',
    type: 'button',
    'aria-label': rotulo,
    title: rotulo,
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
  }, icone('opcoes', { tamanho: 18 }));

  botao.addEventListener('click', (evento) => {
    // A linha da tabela abre o detalhe ao clicar: o menu não pode disparar isso.
    evento.stopPropagation();
    abrir(botao, itens);
  });
  return botao;
}

function abrir(botao, itens) {
  document.querySelector('.menu-acoes')?.remove();

  const fechar = () => {
    menu.remove();
    botao.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', foraDoMenu, true);
    document.removeEventListener('keydown', aoTeclar, true);
    window.removeEventListener('scroll', fechar, true);
    window.removeEventListener('resize', fechar);
  };
  const foraDoMenu = (e) => { if (!menu.contains(e.target) && !botao.contains(e.target)) fechar(); };
  const aoTeclar = (e) => { if (e.key === 'Escape') { fechar(); botao.focus(); } };

  const menu = el('div', { class: 'menu-acoes', role: 'menu' }, itens.map((item) =>
    el('button', {
      type: 'button',
      role: 'menuitem',
      class: `menu-usuario__item menu-acoes__item${item.perigo ? ' menu-usuario__item--perigo' : ''}`,
      onclick: (e) => { e.stopPropagation(); fechar(); item.executar(); },
    }, [item.icone ? icone(item.icone, { tamanho: 16 }) : null, item.rotulo])));

  document.body.append(menu);
  const caixa = botao.getBoundingClientRect();
  const largura = menu.offsetWidth;
  const esquerda = Math.max(8, Math.min(caixa.right - largura, window.innerWidth - largura - 8));
  const cabeEmbaixo = caixa.bottom + menu.offsetHeight + 8 < window.innerHeight;
  menu.style.left = `${esquerda}px`;
  menu.style.top = `${cabeEmbaixo ? caixa.bottom + 4 : caixa.top - menu.offsetHeight - 4}px`;

  botao.setAttribute('aria-expanded', 'true');
  document.addEventListener('pointerdown', foraDoMenu, true);
  document.addEventListener('keydown', aoTeclar, true);
  window.addEventListener('scroll', fechar, true);
  window.addEventListener('resize', fechar);
  menu.querySelector('button')?.focus();
}

export default { botaoMenuAcoes };
