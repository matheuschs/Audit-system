/**
 * Bipes da contagem.
 *
 * `navigator.vibrate` não existe no iOS, exatamente nos aparelhos que mais
 * dependem de retorno: com leitor físico ou teclado o auditor não recebia
 * confirmação nenhuma de que a leitura entrou. O som resolve, e um bipe
 * DIFERENTE para o código não reconhecido avisa sem ele ter de olhar a tela.
 *
 * Um botão na contagem liga e desliga TODOS os bipes (decisão do usuário,
 * 30/10/2026); a escolha fica guardada no aparelho. Vibração e destaque
 * visual continuam valendo com o som desligado.
 *
 * O `AudioContext` é único e criado/retomado dentro de um gesto do usuário
 * (`prepararSom`): navegadores móveis recusam áudio fora disso.
 */

const CHAVE = 'sl.som';

/**
 * Os tons de cada bipe. Pura, para testar sem áudio: o de erro é mais grave
 * e em dois tempos, impossível de confundir com o seco do acerto.
 *
 * @returns {{ freq: number, inicio: number, dur: number, vol: number }[]}
 */
export function tonsDe(tipo) {
  if (tipo === 'erro') {
    return [
      { freq: 330, inicio: 0, dur: 0.12, vol: 0.1 },
      { freq: 220, inicio: 0.15, dur: 0.2, vol: 0.1 },
    ];
  }
  return [{ freq: 1720, inicio: 0, dur: 0.09, vol: 0.08 }];
}

let contexto = null;
const ouvintes = new Set();
// Quando o armazenamento falha, `somLigado()` não lembraria da escolha.
let somEmMemoria = null;

export function somLigado() {
  try {
    return localStorage.getItem(CHAVE) !== '0';
  } catch {
    return true;
  }
}

export function definirSom(ligado) {
  try {
    localStorage.setItem(CHAVE, ligado ? '1' : '0');
  } catch { /* armazenamento bloqueado: vale só nesta sessão */ }
  somEmMemoria = ligado;
  for (const fn of ouvintes) fn(ligado);
}

const lerSom = () => (somEmMemoria ?? somLigado());

export function alternarSom() {
  const novo = !lerSom();
  definirSom(novo);
  return novo;
}

/** Avisa quando o som é ligado/desligado (para o ícone do botão). */
export function aoMudarSom(fn) {
  ouvintes.add(fn);
  return () => ouvintes.delete(fn);
}

/** Cria/retoma o áudio. Chamar de dentro de um toque ou tecla. */
export function prepararSom() {
  try {
    if (!contexto) {
      const Contexto = window.AudioContext ?? window.webkitAudioContext;
      if (!Contexto) return null;
      contexto = new Contexto();
    }
    contexto.resume?.().catch(() => {});
    return contexto;
  } catch {
    return null;
  }
}

function tocar(tipo) {
  if (!lerSom()) return;
  const audio = prepararSom();
  if (!audio) return;
  try {
    for (const { freq, inicio, dur, vol } of tonsDe(tipo)) {
      const t0 = audio.currentTime + inicio;
      const oscilador = audio.createOscillator();
      const ganho = audio.createGain();
      oscilador.frequency.value = freq;
      // Envelope curtinho: bipe seco de leitor de caixa, não alarme.
      ganho.gain.setValueAtTime(0.0001, t0);
      ganho.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
      ganho.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      oscilador.connect(ganho).connect(audio.destination);
      oscilador.start(t0);
      oscilador.stop(t0 + dur + 0.02);
    }
  } catch { /* som bloqueado pelo navegador: vibração e destaque visual cobrem */ }
}

export const bipeAcerto = () => tocar('acerto');
export const bipeErro = () => tocar('erro');

export default {
  tonsDe, somLigado, definirSom, alternarSom, aoMudarSom, prepararSom, bipeAcerto, bipeErro,
};
