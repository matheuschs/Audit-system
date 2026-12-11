/**
 * Utilitários de DOM.
 *
 * Substituem o que um framework faria, em ~60 linhas. Manipulação direta de
 * DOM é mais rápida que virtual DOM para as tabelas grandes deste sistema, e
 * mantém o código depurável no navegador sem sourcemap.
 */

/**
 * Cria um elemento.
 *   el('button', { class: 'btn', onclick: salvar }, 'Salvar')
 *   el('div', { class: 'card' }, [titulo, corpo])
 */
export function el(tag, props = {}, filhos = []) {
  const node = document.createElement(tag);

  for (const [chave, valor] of Object.entries(props)) {
    if (valor === null || valor === undefined || valor === false) continue;

    if (chave === 'class') node.className = valor;
    else if (chave === 'dataset') Object.assign(node.dataset, valor);
    else if (chave === 'style' && typeof valor === 'object') Object.assign(node.style, valor);
    else if (chave.startsWith('on') && typeof valor === 'function') {
      node.addEventListener(chave.slice(2), valor);
    } else if (chave === 'html') node.innerHTML = valor;
    else if (chave in node && chave !== 'list') node[chave] = valor;
    else node.setAttribute(chave, valor === true ? '' : valor);
  }

  anexar(node, filhos);
  return node;
}

export function anexar(pai, filhos) {
  const lista = Array.isArray(filhos) ? filhos : [filhos];
  for (const filho of lista) {
    if (filho === null || filho === undefined || filho === false) continue;
    pai.append(filho instanceof Node ? filho : document.createTextNode(String(filho)));
  }
  return pai;
}

export function limpar(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

export const $ = (seletor, raiz = document) => raiz.querySelector(seletor);
export const $$ = (seletor, raiz = document) => [...raiz.querySelectorAll(seletor)];

/**
 * Delegação de eventos: um listener no container atende N filhos.
 * Em listas de milhares de itens, é a diferença entre um listener e milhares.
 */
export function delegar(container, evento, seletor, handler) {
  const listener = (e) => {
    const alvo = e.target.closest(seletor);
    if (alvo && container.contains(alvo)) handler(e, alvo);
  };
  container.addEventListener(evento, listener);
  return () => container.removeEventListener(evento, listener);
}

/** Escapa texto para uso em `html:` — nunca interpolar dado do servidor sem isto. */
export function escapar(texto) {
  const div = document.createElement('div');
  div.textContent = String(texto ?? '');
  return div.innerHTML;
}
