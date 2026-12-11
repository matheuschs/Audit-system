/**
 * Comparação com o período anterior — função pura.
 *
 * A regra que justifica este arquivo existir em vez de uma subtração solta:
 * **subir nem sempre é melhorar.** Conformidade que sobe é boa notícia;
 * auditoria atrasada que sobe é má notícia. Sem essa distinção explícita, a
 * seta verde acabaria apontando para cima em "planos atrasados" — que é
 * exatamente o erro que o pedido (seção 8) manda não cometer.
 *
 * `sentido` diz o que é bom:
 *   'maior_melhor' → conformidade, cumprimento de prazo, concluídas
 *   'menor_melhor' → atrasos, não conformidades, tratativas pendentes
 */

/** Variação relativa abaixo disto é ruído de amostra, não tendência. */
const LIMIAR_ESTAVEL = 0.005;

/**
 * @param {number|string|null} atual
 * @param {number|string|null} anterior
 * @param {{sentido?: 'maior_melhor'|'menor_melhor'}} [opcoes]
 */
export function comparar(atual, anterior, { sentido = 'maior_melhor' } = {}) {
  const a = numero(atual);
  const b = numero(anterior);

  if (a === null) return vazio(a, b);
  if (b === null) {
    // Sem período anterior não existe tendência — e "0%" seria uma mentira
    // simpática: sugere estabilidade onde não há com o que comparar.
    return { atual: a, anterior: null, variacao: null, variacao_percentual: null, direcao: null };
  }

  const variacao = a - b;
  const variacaoPercentual = b === 0 ? null : (variacao / Math.abs(b)) * 100;

  const relativa = b === 0 ? (variacao === 0 ? 0 : 1) : Math.abs(variacao / b);
  let direcao = 'estavel';
  if (relativa > LIMIAR_ESTAVEL) {
    const subiu = variacao > 0;
    direcao = (sentido === 'maior_melhor') === subiu ? 'melhora' : 'piora';
  }

  return {
    atual: a,
    anterior: b,
    variacao,
    variacao_percentual: variacaoPercentual,
    direcao,
  };
}

function vazio(a, b) {
  return { atual: a, anterior: b, variacao: null, variacao_percentual: null, direcao: null };
}

function numero(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

export default { comparar };