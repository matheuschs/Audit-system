import {
  absoluto, arredondar, dividir, ehZero, maior, menor, multiplicar, somar, subtrair,
} from '../../utils/decimal.js';
import { CLASSIFICACAO, ehConforme } from './classificador.js';

/**
 * Indicadores da auditoria (RN-23, RN-24, RN-25) — função pura.
 *
 * Três decisões deste módulo carregam quase toda a honestidade dos números:
 *
 * · **O item inesperado entra no denominador** da acuracidade de SKU (RN-23).
 *   Sem isso, uma loja cheia de produto que o sistema não conhece teria
 *   acuracidade alta — a métrica premiaria justamente o descontrole.
 *
 * · **Líquida e absoluta andam juntas** (RN-25). Mil reais de falta com mil de
 *   sobra dão zero líquido, e isso não é uma auditoria perfeita: é uma
 *   auditoria com dois mil reais de erro. Quem publicar só a líquida está
 *   escondendo o problema, e por isso as duas saem sempre no mesmo objeto.
 *
 * · **Acuracidade financeira negativa é truncada em 0% e sinalizada** (RN-24).
 *   Divergência maior que o próprio estoque é anomalia grave; virar "-38%"
 *   num painel só geraria discussão sobre a escala do gráfico.
 */

export function consolidar(itens = []) {
  const contadores = {
    total_skus: 0,
    skus_conformes: 0,
    skus_conformes_pos_recontagem: 0,
    skus_divergentes: 0,
    skus_falta: 0,
    skus_sobra: 0,
    skus_nao_localizados: 0,
    skus_inesperados: 0,
    itens_requer_validacao: 0,
    itens_exige_justificativa: 0,
  };

  let quantidadeTeorica = '0';
  let quantidadeFisica = '0';
  // Conformidade por unidades (01/12/2026): por SKU entram o menor e o maior entre o saldo e o
  // contado. `corretas` = o que bate nos dois lados; `base` = o que existe em qualquer um deles.
  let unidadesCorretas = '0';
  let unidadesBase = '0';
  let valorTeoricoCusto = '0';
  let valorTeoricoVenda = '0';
  let valorInesperadoCusto = '0';
  let valorInesperadoVenda = '0';
  let faltaCusto = '0';
  let sobraCusto = '0';
  let faltaVenda = '0';
  let sobraVenda = '0';
  let liquidaCusto = '0';
  let liquidaVenda = '0';

  for (const item of itens) {
    contadores.total_skus += 1;

    const teorica = item.quantidade_teorica_ajustada ?? '0';
    const final = item.quantidade_final ?? '0';
    const custo = item.custo_unitario ?? '0';
    const preco = item.preco_venda ?? '0';
    const divCusto = item.valor_divergencia_custo ?? '0';
    const divVenda = item.valor_divergencia_venda ?? '0';

    quantidadeTeorica = somar(quantidadeTeorica, teorica);
    quantidadeFisica = somar(quantidadeFisica, final);

    const finalMenor = menor(final, teorica);
    unidadesCorretas = somar(unidadesCorretas, finalMenor ? final : teorica);
    unidadesBase = somar(unidadesBase, finalMenor ? teorica : final);

    valorTeoricoCusto = somar(valorTeoricoCusto, arredondar(multiplicar(teorica, custo), 2));
    valorTeoricoVenda = somar(valorTeoricoVenda, arredondar(multiplicar(teorica, preco), 2));

    if (item.classificacao === CLASSIFICACAO.INESPERADO) {
      valorInesperadoCusto = somar(valorInesperadoCusto, arredondar(multiplicar(final, custo), 2));
      valorInesperadoVenda = somar(valorInesperadoVenda, arredondar(multiplicar(final, preco), 2));
    }

    liquidaCusto = somar(liquidaCusto, divCusto);
    liquidaVenda = somar(liquidaVenda, divVenda);

    if (menor(divCusto, '0')) faltaCusto = somar(faltaCusto, absoluto(divCusto));
    if (maior(divCusto, '0')) sobraCusto = somar(sobraCusto, divCusto);
    if (menor(divVenda, '0')) faltaVenda = somar(faltaVenda, absoluto(divVenda));
    if (maior(divVenda, '0')) sobraVenda = somar(sobraVenda, divVenda);

    if (item.requer_validacao_manual) contadores.itens_requer_validacao += 1;
    if (item.exige_justificativa) contadores.itens_exige_justificativa += 1;

    switch (item.classificacao) {
      case CLASSIFICACAO.CONFORME:
        contadores.skus_conformes += 1;
        break;
      case CLASSIFICACAO.CONFORME_APOS_RECONTAGEM:
        contadores.skus_conformes_pos_recontagem += 1;
        break;
      case CLASSIFICACAO.FALTA:
        contadores.skus_falta += 1;
        break;
      case CLASSIFICACAO.SOBRA:
        contadores.skus_sobra += 1;
        break;
      case CLASSIFICACAO.NAO_LOCALIZADO:
        contadores.skus_nao_localizados += 1;
        break;
      case CLASSIFICACAO.INESPERADO:
        contadores.skus_inesperados += 1;
        break;
      default:
        break;
    }

    if (!ehConforme(item.classificacao)) contadores.skus_divergentes += 1;
  }

  const absolutaCusto = somar(faltaCusto, sobraCusto);
  const absolutaVenda = somar(faltaVenda, sobraVenda);

  // Base da acuracidade financeira: o que havia para auditar. Inclui o valor
  // dos itens inesperados, pelo mesmo motivo da RN-23 — senão o denominador
  // ignora justamente o estoque que ninguém sabia que existia.
  const baseCusto = somar(valorTeoricoCusto, valorInesperadoCusto);
  const baseVenda = somar(valorTeoricoVenda, valorInesperadoVenda);

  const financeiraCusto = acuracidadeFinanceira(absolutaCusto, baseCusto);
  const financeiraVenda = acuracidadeFinanceira(absolutaVenda, baseVenda);

  // A escala da saída é fixada aqui, e não herdada da entrada: somar valores
  // com casas diferentes produziria "0" numa auditoria e "0.00" em outra, e o
  // mesmo indicador mudaria de forma sem mudar de significado. Dinheiro sai
  // com 2 casas, quantidade com 4 — as escalas das próprias colunas.
  const dinheiro = (v) => arredondar(v, 2);
  const quantidade = (v) => arredondar(v, 4);

  return {
    ...contadores,

    quantidade_teorica: quantidade(quantidadeTeorica),
    quantidade_fisica: quantidade(quantidadeFisica),
    unidades_corretas: quantidade(unidadesCorretas),
    unidades_base: quantidade(unidadesBase),

    valor_teorico_custo: dinheiro(valorTeoricoCusto),
    valor_teorico_venda: dinheiro(valorTeoricoVenda),
    valor_inesperado_custo: dinheiro(valorInesperadoCusto),
    valor_inesperado_venda: dinheiro(valorInesperadoVenda),

    valor_falta_custo: dinheiro(faltaCusto),
    valor_sobra_custo: dinheiro(sobraCusto),
    valor_falta_venda: dinheiro(faltaVenda),
    valor_sobra_venda: dinheiro(sobraVenda),

    // RN-25: as duas, sempre, no mesmo objeto.
    divergencia_liquida_custo: dinheiro(liquidaCusto),
    divergencia_absoluta_custo: dinheiro(absolutaCusto),
    divergencia_liquida_venda: dinheiro(liquidaVenda),
    divergencia_absoluta_venda: dinheiro(absolutaVenda),

    // `acuracidade_sku` é o nome histórico da coluna; desde 01/12/2026 mede UNIDADES (RN-23).
    acuracidade_sku: acuracidadeUnidades({
      total_skus: contadores.total_skus,
      unidades_corretas: quantidade(unidadesCorretas),
      unidades_base: quantidade(unidadesBase),
    }),
    acuracidade_financeira_custo: financeiraCusto.valor,
    acuracidade_financeira_venda: financeiraVenda.valor,
    // A divergência passou do próprio estoque: o painel precisa destacar,
    // não maquiar.
    acuracidade_custo_anomala: financeiraCusto.anomala,
    acuracidade_venda_anomala: financeiraVenda.anomala,
  };
}

/**
 * RN-23 — conformidade por UNIDADES (01/12/2026).
 *
 *   Σ min(contado, saldo) ÷ Σ max(contado, saldo) × 100, somado sobre todos os SKUs.
 *
 * Cada produto pesa pela quantidade, não por 1: um SKU com 60 de 70 unidades faltando derruba mais
 * a conformidade do que um com 1 unidade de diferença. Falta e sobra se tratam igual (as duas
 * afastam o contado do saldo), e o inesperado entra na base pelo que foi encontrado.
 * Sem item nenhum não há acuracidade (`null`); com itens, mas nenhuma unidade de nenhum lado
 * (tudo 0 contra 0), tudo bateu: 100%.
 */
export function acuracidadeUnidades({ total_skus: total, unidades_corretas: corretas, unidades_base: base }) {
  if (!total) return null;
  if (ehZero(base)) return '100.0000';
  const fracao = dividir(corretas, base, 8);
  return fracao === null ? null : arredondar(multiplicar(fracao, '100'), 4);
}

/**
 * Acuracidade por CONTAGEM de SKUs (o cálculo antigo, RN-23 até 30/11/2026). Fica só como apoio
 * para quem precisar comparar; os painéis usam `acuracidadeUnidades`.
 *
 * Denominador: todos os SKUs auditados, o que inclui os inesperados. Auditoria
 * sem item nenhum não tem acuracidade: devolve `null`, e não 100%, porque
 * "acertou tudo" e "não havia nada" são coisas diferentes.
 */
export function acuracidadeSku({
  total_skus: total, skus_conformes: conformes, skus_conformes_pos_recontagem: posRecontagem,
}) {
  if (!total) return null;
  const acertos = String(conformes + posRecontagem);
  const fracao = dividir(acertos, String(total), 8);
  return fracao === null ? null : arredondar(multiplicar(fracao, '100'), 4);
}

/**
 * RN-24 — acuracidade financeira: `(1 − |divergência| / base) × 100`.
 *
 * Sem base não há percentual — uma auditoria cujo estoque teórico vale zero
 * não tem do que ser 90% precisa.
 */
export function acuracidadeFinanceira(divergenciaAbsoluta, base) {
  if (ehZero(base)) return { valor: null, anomala: false };

  const fracao = dividir(divergenciaAbsoluta, base, 8);
  if (fracao === null) return { valor: null, anomala: false };

  const bruto = arredondar(multiplicar(subtrair('1', fracao), '100'), 4);

  if (menor(bruto, '0')) return { valor: '0.0000', anomala: true };
  return { valor: bruto, anomala: false };
}

export default { consolidar, acuracidadeSku, acuracidadeUnidades, acuracidadeFinanceira };
