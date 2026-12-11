import { el } from '../../utils/dom.js';
import { icone } from './icones.js';

/**
 * Painel lateral (drawer) acessível, construído sobre `<dialog>` — mesma base
 * de `Modal.js` (foco preso, Escape, camada de topo sem gerenciar z-index),
 * mas deslizando da direita e ocupando a altura inteira. Preferido ao modal
 * quando fechar a ação não deve custar o contexto de quem chamou (ex.: o mês
 * aberto no calendário da Agenda continua visível atrás do painel).
 */
export function abrirDrawer({ titulo, descricao, conteudo, acoes = [], aoFechar, largura = '26rem' }) {
  const dialogo = el('dialog', { class: 'drawer', style: { maxWidth: largura } });

  const fechar = (resultado) => {
    if (dialogo.open) dialogo.close();
    aoFechar?.(resultado);
  };

  const rodape = acoes.length
    ? el(
        'footer',
        { class: 'drawer__rodape' },
        acoes.map((acao) =>
          el(
            'button',
            {
              type: 'button',
              class: `btn ${acao.classe ?? 'btn--secundario'}`,
              disabled: acao.desabilitado,
              onclick: async (evento) => {
                const botao = evento.currentTarget;
                if (acao.executar) {
                  botao.disabled = true;
                  try {
                    const resultado = await acao.executar({ fechar });
                    if (acao.fechaAoConcluir !== false) fechar(resultado);
                  } finally {
                    botao.disabled = false;
                  }
                } else {
                  fechar(acao.valor);
                }
              },
            },
            acao.rotulo,
          ),
        ),
      )
    : null;

  dialogo.append(...[
    el('header', { class: 'drawer__topo' }, [
      el('div', { class: 'drawer__cabecalho' }, [
        el('h2', { class: 'drawer__titulo' }, titulo),
        descricao ? el('p', { class: 'drawer__descricao' }, descricao) : null,
      ]),
      el('button', {
        class: 'drawer__fechar',
        type: 'button',
        'aria-label': 'Fechar painel',
        title: 'Fechar painel',
        onclick: () => fechar(null),
      }, icone('fechar')),
    ]),
    el('div', { class: 'drawer__corpo' }, conteudo),
    rodape,
  ].filter(Boolean));

  // Clique fora fecha; clique dentro não. `::backdrop` é o próprio dialog.
  dialogo.addEventListener('click', (evento) => {
    if (evento.target === dialogo) fechar(null);
  });
  dialogo.addEventListener('close', () => dialogo.remove());

  document.body.append(dialogo);
  dialogo.showModal();

  return { elemento: dialogo, fechar };
}

export default { abrirDrawer };
