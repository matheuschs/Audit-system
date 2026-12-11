/**
 * Detecção de mobile para decidir EXPERIÊNCIA, nunca autorização.
 *
 * Regra do briefing da contagem visual por IA (item 66): o backend aceita a
 * operação independente do dispositivo; só o frontend decide qual interface
 * mostrar. `userAgent` é frágil (falsificável, varia por navegador/SO) e não
 * é usado aqui — a combinação de viewport estreito + ponteiro grosso
 * (touch, sem mouse de precisão) é o sinal real de "celular na mão", tablet
 * incluso quando a tela é pequena o bastante para a UI compacta fazer sentido.
 *
 * `--toque-min`/breakpoint 768px em `contagem.css` já tratam a mesma divisa
 * como "tela pequena vs. grande" — esta função só nomeia a mesma fronteira
 * para decisão de JS, sem duplicar o valor.
 */
const LARGURA_MOBILE = '(max-width: 767px)';
const PONTEIRO_GROSSO = '(hover: none) and (pointer: coarse)';

export function ehMobile() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia(LARGURA_MOBILE).matches
    && window.matchMedia(PONTEIRO_GROSSO).matches;
}

export default { ehMobile };
