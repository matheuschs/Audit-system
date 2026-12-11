import {
  arredondar, maior, multiplicar, paraDecimalSimples, somarLista,
} from './decimal.js';

/**
 * Teto de cada coluna NUMERIC que recebe valor digitado ou importado.
 *
 * Um valor acima do teto estoura no INSERT e vira 500 `ERRO_INTERNO`, derrubando
 * a operação inteira por causa de um número. Quem grava nessas colunas valida
 * ANTES, com estes limites — todos derivados da precisão/escala do banco, de
 * um lugar só.
 *
 *   quantidade (saldo, estoque mín./máx., movimentação)  NUMERIC(18,4)
 *   custo_unitario / preco_venda                          NUMERIC(18,6)
 *   valor_total_custo / valor_total_venda (= qtd × valor) NUMERIC(18,2), gerada
 */
export const COLUNA = Object.freeze({
  QUANTIDADE: { precisao: 18, escala: 4 },
  PRECO_UNITARIO: { precisao: 18, escala: 6 },
  VALOR_TOTAL: { precisao: 18, escala: 2 },
});

/** Maior valor que a coluna guarda: `NUMERIC(18,4)` → '99999999999999.9999'. */
function maximoDa({ precisao, escala }) {
  return `${'9'.repeat(precisao - escala)}.${'9'.repeat(escala)}`;
}

export const LIMITE = Object.freeze({
  QUANTIDADE: maximoDa(COLUNA.QUANTIDADE),
  PRECO_UNITARIO: maximoDa(COLUNA.PRECO_UNITARIO),
  VALOR_TOTAL: maximoDa(COLUNA.VALOR_TOTAL),
});

/**
 * `true` se o valor, já arredondado à escala da coluna (é o que o banco faz),
 * passa do teto. Aceita notação científica ("1e+21", "1e-7": é o que o JS gera
 * para número nativo de planilha); o que não é número também não cabe.
 */
function excede(valor, coluna, limite) {
  const decimal = paraDecimalSimples(valor);
  if (decimal === null) return true;
  return maior(arredondar(decimal.replace(/^[+-]/, ''), coluna.escala), limite);
}

export const excedeQuantidade = (valor) => excede(valor, COLUNA.QUANTIDADE, LIMITE.QUANTIDADE);
export const excedePrecoUnitario = (valor) => excede(valor, COLUNA.PRECO_UNITARIO, LIMITE.PRECO_UNITARIO);

/** Quantidade × valor unitário cabe na coluna gerada `valor_total_*`? Valores já dentro dos tetos. */
export function excedeValorTotal(quantidade, valorUnitario) {
  const q = paraDecimalSimples(quantidade);
  const v = paraDecimalSimples(valorUnitario);
  if (q === null || v === null) return true;
  return excede(multiplicar(q, v), COLUNA.VALOR_TOTAL, LIMITE.VALOR_TOTAL);
}

/**
 * O SALDO INTEIRO cabe nas colunas agregadas do snapshot (`total_quantidade` NUMERIC(18,4),
 * `total_valor_custo`/`total_valor_venda` NUMERIC(18,2))? Cada linha pode caber no seu teto e a
 * SOMA não: o estouro aparecia só ao consolidar o snapshot (500). O teto é o mesmo `LIMITE` de
 * cada coluna, que também vale para as somas de divergência (que não passam do saldo).
 *
 * @param {{ quantidade: string, custo_unitario?: string, preco_venda?: string }[]} itens
 * @returns {('quantidade'|'valor_custo'|'valor_venda')[]} os totais que excedem
 */
export function totaisDoSaldoQueExcedem(itens) {
  const valorDaLinha = (item, campo) => arredondar(multiplicar(item.quantidade, item[campo] ?? '0'), COLUNA.VALOR_TOTAL.escala);
  const totais = {
    quantidade: [somarLista(itens.map((i) => i.quantidade)), LIMITE.QUANTIDADE],
    valor_custo: [somarLista(itens.map((i) => valorDaLinha(i, 'custo_unitario'))), LIMITE.VALOR_TOTAL],
    valor_venda: [somarLista(itens.map((i) => valorDaLinha(i, 'preco_venda'))), LIMITE.VALOR_TOTAL],
  };
  return Object.entries(totais).filter(([, [soma, limite]]) => maior(soma, limite)).map(([nome]) => nome);
}

export default {
  COLUNA, LIMITE, excedeQuantidade, excedePrecoUnitario, excedeValorTotal, totaisDoSaldoQueExcedem,
};
