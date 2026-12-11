/**
 * Aviso de "algo mudou na caixa de notificações" entre partes independentes
 * da interface.
 *
 * O problema que resolve: o sino (`components/notificacoes/SinoNotificacoes.js`)
 * e a central completa (`pages/notificacoes/NotificacoesPage.js`) são
 * instâncias diferentes, sem referência uma à outra — mas vivem na MESMA
 * página quando alguém abre `/notificacoes` (a central é conteúdo dentro do
 * mesmo shell que desenha o sino). Marcar uma notificação como lida na central
 * precisa refletir no contador do sino na hora, não só no próximo ciclo de
 * 45s de `SinoNotificacoes`.
 *
 * Em vez de acoplar os dois componentes (passar callback, guardar referência),
 * um evento simples no `document` — o mesmo mecanismo que `appStore` usa para
 * estado verdadeiramente global, só que aqui não há estado para guardar,
 * apenas um sinal de "recalcule".
 */
const EVENTO = 'notificacoes:mudou';

export function notificarMudanca() {
  document.dispatchEvent(new CustomEvent(EVENTO));
}

export function aoMudar(alvo, handler) {
  alvo.addEventListener(EVENTO, handler);
  return () => alvo.removeEventListener(EVENTO, handler);
}

export default { notificarMudanca, aoMudar };
