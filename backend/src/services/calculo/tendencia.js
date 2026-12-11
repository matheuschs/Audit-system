/**
 * Regressão linear simples (mínimos quadrados) sobre uma série de pontos.
 *
 * Usada pela evolução de acuracidade por loja (seção 32): o eixo X é a
 * ORDEM das auditorias finalizadas, não a data — auditorias não acontecem em
 * intervalos regulares, e um espaçamento por data faria duas auditorias
 * próximas no calendário pesarem menos que duas espaçadas, distorcendo a
 * inclinação sem que o espaçamento em si signifique nada de negócio.
 *
 * Função pura: recebe números, devolve números. Nenhum acesso a banco.
 */

/**
 * @param {number[]} valores  y de cada ponto, na ordem em que ocorreram
 * @returns {{ inclinacao: number, intercepto: number, pontos: number[] } | null}
 *   `pontos[i]` é o valor da reta de tendência na mesma posição de `valores[i]`.
 *   `null` quando não há pontos suficientes para uma tendência (menos de 2).
 */
export function regressaoLinear(valores) {
  const serie = valores
    .map((v, indice) => ({ x: indice, y: Number(v) }))
    .filter((p) => Number.isFinite(p.y));

  if (serie.length < 2) return null;

  const n = serie.length;
  const somaX = serie.reduce((acc, p) => acc + p.x, 0);
  const somaY = serie.reduce((acc, p) => acc + p.y, 0);
  const somaXY = serie.reduce((acc, p) => acc + p.x * p.y, 0);
  const somaX2 = serie.reduce((acc, p) => acc + p.x * p.x, 0);

  const denominador = n * somaX2 - somaX * somaX;
  // Todos os pontos no mesmo x (não deveria acontecer aqui, mas uma função
  // pura não assume o formato de quem chama) — sem inclinação definida.
  if (denominador === 0) return null;

  const inclinacao = (n * somaXY - somaX * somaY) / denominador;
  const intercepto = (somaY - inclinacao * somaX) / n;

  return {
    inclinacao,
    intercepto,
    pontos: valores.map((_, indice) => intercepto + inclinacao * indice),
  };
}

export default { regressaoLinear };
