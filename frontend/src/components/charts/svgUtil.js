/**
 * Utilitários compartilhados pelos componentes de gráfico SVG.
 *
 * `el()` (utils/dom.js) não serve para nós SVG: ele atribui `node.className`,
 * que em um `SVGElement` é um `SVGAnimatedString` somente-leitura, não uma
 * string comum. `svgEl` usa `createElementNS` + `setAttribute` para tudo,
 * que é o único caminho que funciona igual em `<svg>`, `<path>`, `<text>` etc.
 */

const NS = 'http://www.w3.org/2000/svg';

export function svgEl(tag, atributos = {}, filhos = []) {
  const node = document.createElementNS(NS, tag);

  for (const [chave, valor] of Object.entries(atributos)) {
    if (valor === null || valor === undefined || valor === false) continue;
    node.setAttribute(chave, valor);
  }

  const lista = Array.isArray(filhos) ? filhos : [filhos];
  for (const filho of lista) {
    if (filho) node.append(filho);
  }

  return node;
}

/** `true` se o valor pode ser plotado — descarta `null`/`undefined`/NaN. */
export function ehNumeroValido(valor) {
  return valor !== null && valor !== undefined && Number.isFinite(Number(valor));
}

/**
 * Converte uma série de pontos `{x, y}|null` em um ou mais comandos de path
 * SVG ("M x y L x y ...") — um trecho por sequência contínua de pontos
 * válidos. Um `null` no meio da série quebra a linha em vez de interpolar
 * por cima do buraco, porque um buraco em dado real (ex.: acuracidade
 * ausente numa auditoria antiga) não é o mesmo que uma transição suave.
 */
export function segmentosPath(pontos) {
  const segmentos = [];
  let atual = [];

  for (const p of pontos) {
    if (!p) {
      if (atual.length > 1) segmentos.push(atual);
      atual = [];
      continue;
    }
    atual.push(p);
  }
  if (atual.length > 1) segmentos.push(atual);

  return segmentos.map((seg) =>
    seg.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' '));
}

/** Mapeia `valor` de `[min, max]` para `[destinoMin, destinoMax]`. */
export function escalaLinear(valor, min, max, destinoMin, destinoMax) {
  if (max === min) return (destinoMin + destinoMax) / 2;
  return destinoMin + ((valor - min) / (max - min)) * (destinoMax - destinoMin);
}

export default { svgEl, ehNumeroValido, segmentosPath, escalaLinear };
