/**
 * Contrato de componente.
 *
 * Quatro métodos, nada mágico:
 *   render()          → constrói e devolve o elemento raiz
 *   mount(pai)        → renderiza e insere
 *   destroy()         → remove e libera listeners/inscrições
 *   aoDestruir(fn)    → registra limpeza
 *
 * `aoDestruir` existe porque vazamento de listener é o defeito clássico de
 * SPA sem framework: a tela troca, o listener continua vivo e o handler roda
 * sobre um DOM que não existe mais.
 */
export class Component {
  constructor(props = {}) {
    this.props = props;
    this.elemento = null;
    this._limpezas = [];
    this._filhos = new Set();
  }

  /** @abstract @returns {HTMLElement} */
  render() {
    throw new Error(`${this.constructor.name} precisa implementar render()`);
  }

  mount(pai) {
    this.elemento = this.render();
    pai.append(this.elemento);
    this.aoMontar?.();
    return this.elemento;
  }

  /** Substitui o conteúdo do pai por este componente. */
  montarEm(pai) {
    pai.replaceChildren();
    return this.mount(pai);
  }

  aoDestruir(fn) {
    if (typeof fn === 'function') this._limpezas.push(fn);
    return fn;
  }

  /** Registra um filho para destruição em cascata. */
  filho(componente) {
    this._filhos.add(componente);
    return componente;
  }

  /** Atalho para addEventListener já com cancelamento registrado. */
  ouvir(alvo, evento, handler, opcoes) {
    alvo.addEventListener(evento, handler, opcoes);
    this.aoDestruir(() => alvo.removeEventListener(evento, handler, opcoes));
    return handler;
  }

  destroy() {
    for (const filho of this._filhos) filho.destroy?.();
    this._filhos.clear();

    for (const limpar of this._limpezas.reverse()) {
      try {
        limpar();
      } catch (erro) {
        console.error(`[${this.constructor.name}] erro ao limpar:`, erro);
      }
    }
    this._limpezas = [];

    this.elemento?.remove();
    this.elemento = null;
    this.aoDestruirComponente?.();
  }
}

export default Component;
