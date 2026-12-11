import { el } from '../../utils/dom.js';
import { icone } from './icones.js';

/**
 * Notificações (seção 56 do briefing).
 *
 * Mensagens de erro persistem até o usuário fechar; sucesso some sozinho.
 * Numa contagem, uma falha de sincronização que desaparece antes de ser lida
 * é pior que nenhuma mensagem.
 */

const TEMPO_PADRAO = { sucesso: 4000, info: 5000, aviso: 8000, erro: 0 };

let container = null;

const temPopover = typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;

function obterContainer() {
  if (!container?.isConnected) {
    // `popover="manual"`: o contêiner entra na CAMADA DE TOPO do navegador,
    // a mesma do `<dialog>` aberto com showModal(). Sem isso o aviso ficava
    // ATRÁS de qualquer modal e da câmera da contagem — "Contagem pausada",
    // "Tire a foto…" e "Sincronização interrompida" sumiam com a câmera
    // aberta. Sem suporte a popover, segue como antes (no body).
    container = el('div', {
      class: 'toasts', role: 'status', 'aria-live': 'polite', popover: temPopover ? 'manual' : null,
    });
    document.body.append(container);
  }
  trazerParaFrente();
  return container;
}

/**
 * Elementos da camada de topo empilham na ordem em que foram abertos: um
 * modal aberto DEPOIS do contêiner fica por cima dele. Reabrir o popover o
 * põe no topo da pilha de novo.
 */
function trazerParaFrente() {
  if (!temPopover) return;
  try {
    if (container.matches(':popover-open')) container.hidePopover();
    container.showPopover();
  } catch { /* fora do documento: o próximo aviso tenta de novo */ }
}

export function notificar(mensagem, { tipo = 'info', titulo, duracao, acao } = {}) {
  const raiz = obterContainer();
  const tempo = duracao ?? TEMPO_PADRAO[tipo] ?? 5000;

  let temporizador;
  const fechar = () => {
    clearTimeout(temporizador);
    toast.classList.add('toast--saindo');
    toast.addEventListener('animationend', () => toast.remove(), { once: true });
    // Fallback caso a animação esteja desabilitada por prefers-reduced-motion.
    setTimeout(() => toast.remove(), 400);
  };

  const toast = el('div', { class: `toast toast--${tipo}`, role: tipo === 'erro' ? 'alert' : null }, [
    el('div', { class: 'toast__corpo' }, [
      titulo ? el('strong', { class: 'toast__titulo' }, titulo) : null,
      el('span', { class: 'toast__msg' }, mensagem),
    ]),
    acao
      ? el('button', { class: 'toast__acao', type: 'button', onclick: () => { acao.executar(); fechar(); } }, acao.rotulo)
      : null,
    el('button', {
      class: 'toast__fechar',
      type: 'button',
      'aria-label': 'Fechar notificação',
      title: 'Fechar notificação',
      onclick: fechar,
    }, icone('fechar', { tamanho: 18 })),
  ]);

  raiz.append(toast);
  if (tempo > 0) temporizador = setTimeout(fechar, tempo);

  return fechar;
}

export const toast = {
  sucesso: (m, o) => notificar(m, { ...o, tipo: 'sucesso' }),
  erro: (m, o) => notificar(m, { ...o, tipo: 'erro' }),
  aviso: (m, o) => notificar(m, { ...o, tipo: 'aviso' }),
  info: (m, o) => notificar(m, { ...o, tipo: 'info' }),
};

export default toast;
