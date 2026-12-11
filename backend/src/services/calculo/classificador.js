import {
  absoluto, arredondar, dividir, ehZero, maior, multiplicar, sinal, subtrair,
} from '../../utils/decimal.js';

/**
 * Classificação da divergência (RN-16) — função pura.
 *
 * A conta é uma subtração. O que exige cuidado é o vocabulário: FALTA e SOBRA
 * são achados de grau; NÃO LOCALIZADO e INESPERADO são achados de natureza
 * diferente, e misturá-los esconde os dois casos que mais interessam a uma
 * auditoria — o produto que sumiu inteiro e o produto que apareceu do nada.
 */

export const CLASSIFICACAO = Object.freeze({
  CONFORME: 'CONFORME',
  CONFORME_APOS_RECONTAGEM: 'CONFORME_APOS_RECONTAGEM',
  FALTA: 'FALTA',
  SOBRA: 'SOBRA',
  NAO_LOCALIZADO: 'NAO_LOCALIZADO',
  INESPERADO: 'INESPERADO',
});

/** Classificações que contam como acerto na acuracidade (RN-23). */
export const CONFORMES = Object.freeze([
  CLASSIFICACAO.CONFORME,
  CLASSIFICACAO.CONFORME_APOS_RECONTAGEM,
]);

/** Teto da coluna `divergencia_percentual` — NUMERIC(9,4). */
const PERCENTUAL_MAXIMO = '99999.9999';

export function ehConforme(classificacao) {
  return CONFORMES.includes(classificacao);
}

/**
 * @param {object} entrada
 * @param {string} entrada.teorica    quantidade teórica ajustada
 * @param {string} entrada.final      quantidade final apurada
 * @param {string} [entrada.toleranciaQuantidade]  diferença absoluta tolerada
 * @param {string} [entrada.toleranciaPercentual]  tolerância sobre a teórica
 * @param {boolean} [entrada.conformeAposRecontagem]
 * @returns {{
 *   classificacao: string,
 *   divergencia: string,
 *   divergencia_percentual: string|null,
 *   dentro_da_tolerancia: boolean
 * }}
 */
export function classificar({
  teorica,
  final,
  toleranciaQuantidade = '0',
  toleranciaPercentual = '0',
  conformeAposRecontagem = false,
}) {
  const divergencia = subtrair(final, teorica);
  const divergenciaAbsoluta = absoluto(divergencia);

  const dentroDaTolerancia = toleraDiferenca({
    divergenciaAbsoluta, teorica, toleranciaQuantidade, toleranciaPercentual,
  });

  const resultado = (classificacao) => ({
    classificacao,
    divergencia,
    divergencia_percentual: percentualSobre(divergencia, teorica),
    dentro_da_tolerancia: dentroDaTolerancia,
  });

  const conforme = () => resultado(
    conformeAposRecontagem ? CLASSIFICACAO.CONFORME_APOS_RECONTAGEM : CLASSIFICACAO.CONFORME,
  );

  // A tolerância vem antes dos casos particulares, e isso é decisão, não
  // detalhe: com ela configurada, um item some por completo e ainda assim é
  // CONFORME. O valor real da diferença continua gravado na linha, para quem
  // quiser conferir. Com o padrão (tolerância zero), este caminho não é usado.
  if (dentroDaTolerancia) return conforme();

  // Produto que o sistema não esperava: não é erro, é achado (RN-11/RN-16).
  if (ehZero(teorica) && maior(final, '0')) return resultado(CLASSIFICACAO.INESPERADO);

  // Produto que deveria existir e não foi encontrado em lugar nenhum.
  if (maior(teorica, '0') && ehZero(final)) return resultado(CLASSIFICACAO.NAO_LOCALIZADO);

  if (sinal(divergencia) < 0) return resultado(CLASSIFICACAO.FALTA);
  if (sinal(divergencia) > 0) return resultado(CLASSIFICACAO.SOBRA);

  return conforme();
}

/**
 * A diferença cabe na tolerância configurada?
 *
 * As duas tolerâncias são alternativas, não cumulativas: basta uma acomodar a
 * diferença. Exigir as duas transformaria a tolerância percentual em letra
 * morta justamente nos itens de saldo alto, que é onde ela serve.
 */
function toleraDiferenca({
  divergenciaAbsoluta, teorica, toleranciaQuantidade, toleranciaPercentual,
}) {
  if (ehZero(divergenciaAbsoluta)) return true;

  if (!ehZero(toleranciaQuantidade) && !maior(divergenciaAbsoluta, toleranciaQuantidade)) {
    return true;
  }

  if (!ehZero(toleranciaPercentual) && !ehZero(teorica)) {
    const limite = dividir(multiplicar(absoluto(teorica), toleranciaPercentual), '100', 6);
    if (limite !== null && !maior(divergenciaAbsoluta, limite)) return true;
  }

  return false;
}

/**
 * Divergência em percentual da quantidade teórica.
 *
 * Sem teórica não há base de comparação — e "infinito por cento" não ajudaria
 * ninguém a priorizar. O teto existe porque a coluna é NUMERIC(9,4): um saldo
 * teórico de 0,0001 com 1.000 contados produziria um número que não cabe, e
 * derrubaria o cálculo da auditoria inteira por causa de uma linha.
 */
function percentualSobre(divergencia, teorica) {
  if (ehZero(teorica)) return null;

  const fracao = dividir(divergencia, teorica, 8);
  if (fracao === null) return null;

  const percentual = arredondar(multiplicar(fracao, '100'), 4);
  if (maior(absoluto(percentual), PERCENTUAL_MAXIMO)) {
    return sinal(percentual) < 0 ? `-${PERCENTUAL_MAXIMO}` : PERCENTUAL_MAXIMO;
  }
  return percentual;
}

/**
 * Este item entra na próxima contagem?
 *
 * Depois da 1ª, entra tudo que não é conforme — a recontagem existe para
 * separar erro de contagem de divergência real (RN-17).
 *
 * Depois da 2ª, o critério muda: recontar tudo de novo não acrescentaria nada,
 * porque a 2ª já cumpriu esse papel. Só volta o que ficou sem consenso, o que
 * a faixa de criticidade manda reconferir, o que o cadastro marcou como
 * crítico, e o que o gestor pedir na mão (RN-19).
 */
export function exigeRecontagem({
  classificacao,
  rodada = 1,
  semConsenso = false,
  faixaExigeTerceira = false,
  produtoCritico = false,
  solicitadaPeloGestor = false,
}) {
  if (solicitadaPeloGestor) return true;
  if (semConsenso) return true;
  if (ehConforme(classificacao)) return false;

  if (rodada <= 1) return true;
  return faixaExigeTerceira || produtoCritico;
}

export default { CLASSIFICACAO, CONFORMES, ehConforme, classificar, exigeRecontagem };
