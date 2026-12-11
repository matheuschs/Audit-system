/**
 * Normalização de código de produto (SKU) — a MESMA para a importação de
 * saldo, a importação de SKUs por loja e a leitura na contagem.
 *
 * Antes cada caminho tratava o código do seu jeito (um só aparava as pontas,
 * outro removia todo espaço), e o mesmo SKU podia entrar por um lado e não
 * casar pelo outro. Esta é a regra única:
 *
 *   · remove espaços (inclusive internos — o coletor e o Excel inserem);
 *   · NÃO muda maiúsculas/minúsculas: SKU do ERP pode ser sensível a isso
 *     (ver `services/contagem/resolvedorCodigo.js`);
 *   · NÃO mexe em zero à esquerda: "000123" e "123" podem ser SKUs distintos;
 *   · recusa notação científica ("7,89E+12") — é o Excel que estragou o
 *     código ao salvar como CSV, e o dígito original já se perdeu;
 *   · recusa código acima de 50 caracteres (o tamanho da coluna no banco),
 *     com mensagem, em vez de estourar como erro 500 na gravação.
 */

export const TAMANHO_MAXIMO_CODIGO = 50;

const NOTACAO_CIENTIFICA = /^\d+([.,]\d+)?e[+-]?\d+$/i;

/**
 * @returns {{ codigo: string } | { codigo: string, erro: 'VAZIO'|'NOTACAO_CIENTIFICA'|'LONGO_DEMAIS', mensagem: string }}
 */
export function normalizarCodigoProduto(valor) {
  const codigo = String(valor ?? '').replace(/\s+/g, '');

  if (!codigo) return { codigo, erro: 'VAZIO', mensagem: 'Código do produto vazio.' };

  if (NOTACAO_CIENTIFICA.test(codigo)) {
    return {
      codigo,
      erro: 'NOTACAO_CIENTIFICA',
      mensagem: `O código "${codigo}" está em notação científica — o Excel converteu o número `
        + 'ao salvar e os dígitos originais se perderam. Formate a coluna como Texto e exporte de novo.',
    };
  }

  if (codigo.length > TAMANHO_MAXIMO_CODIGO) {
    return {
      codigo,
      erro: 'LONGO_DEMAIS',
      mensagem: `O código tem ${codigo.length} caracteres; o limite é ${TAMANHO_MAXIMO_CODIGO}.`,
    };
  }

  return { codigo };
}

export default { normalizarCodigoProduto, TAMANHO_MAXIMO_CODIGO };
