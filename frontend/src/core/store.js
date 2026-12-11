/**
 * Estado observável mínimo.
 *
 * Sem Redux, sem proxies. Um objeto de estado, `set` que faz merge raso e
 * notifica, e `subscribe` que devolve a função de cancelamento.
 */
export class Store {
  #estado;
  #ouvintes = new Set();

  constructor(estadoInicial = {}) {
    this.#estado = { ...estadoInicial };
  }

  get estado() {
    return this.#estado;
  }

  get(chave) {
    return this.#estado[chave];
  }

  /** Merge raso. Notifica apenas se algum valor mudou de fato. */
  set(alteracoes) {
    const anterior = this.#estado;
    let mudou = false;

    for (const [chave, valor] of Object.entries(alteracoes)) {
      if (!Object.is(anterior[chave], valor)) {
        mudou = true;
        break;
      }
    }
    if (!mudou) return;

    this.#estado = { ...anterior, ...alteracoes };
    this.#notificar(anterior);
  }

  /**
   * @param {(estado, anterior) => void} ouvinte
   * @param {{ imediato?: boolean }} opcoes
   * @returns {() => void} cancelamento
   */
  subscribe(ouvinte, { imediato = false } = {}) {
    this.#ouvintes.add(ouvinte);
    if (imediato) ouvinte(this.#estado, this.#estado);
    return () => this.#ouvintes.delete(ouvinte);
  }

  /** Observa uma chave específica, notificando só quando ela muda. */
  observar(chave, ouvinte, opcoes) {
    return this.subscribe((estado, anterior) => {
      if (!Object.is(estado[chave], anterior[chave])) ouvinte(estado[chave], anterior[chave]);
    }, opcoes);
  }

  #notificar(anterior) {
    // Cópia do conjunto: um ouvinte pode cancelar a própria inscrição durante
    // a notificação sem corromper a iteração.
    for (const ouvinte of [...this.#ouvintes]) {
      try {
        ouvinte(this.#estado, anterior);
      } catch (erro) {
        console.error('[store] erro em ouvinte:', erro);
      }
    }
  }
}

/** Estado global da aplicação. */
export const appStore = new Store({
  usuario: null,
  permissoes: [],
  vinculos: [],
  carregando: false,
  online: navigator.onLine,
});

window.addEventListener('online', () => appStore.set({ online: true }));
window.addEventListener('offline', () => appStore.set({ online: false }));

export default appStore;
