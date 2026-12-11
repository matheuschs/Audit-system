import { LIMIAR, MINIMO_PERIODOS, TENDENCIA } from './conformidade.js';

/**
 * Insights do histórico de conformidade — funções puras.
 *
 * Cada insight é DERIVADO da série, nunca um texto fixo escolhido por um
 * `if` de fachada: o `codigo` diz qual padrão foi detectado e os `dados`
 * carregam os números que sustentam a frase. Quem consome pode reescrever o
 * texto sem perder a evidência, e um insight sem dado simplesmente não é
 * emitido — é o que impede a tela de "opinar" sobre uma loja com dois pontos.
 *
 * A ordem da saída é a ordem de leitura: primeiro o que exige ação (queda
 * persistente), depois o contexto (evolução), por último a ressalva de
 * qualidade do dado. Um painel que abre elogiando enquanto uma categoria
 * despenca há dois anos está contando a história na ordem errada.
 */

export const TOM = Object.freeze({
  POSITIVO: 'POSITIVO',
  ATENCAO: 'ATENCAO',
  NEGATIVO: 'NEGATIVO',
  NEUTRO: 'NEUTRO',
});

/**
 * Quantos períodos consecutivos de queda caracterizam um problema.
 *
 * Dois, não um: uma queda isolada é um ano ruim (uma reforma, uma troca de
 * gerência); duas seguidas é uma trajetória, e trajetória é o que merece o
 * alerta.
 */
const QUEDAS_PARA_ALERTA = 2;

/** Cobertura de categoria abaixo disto torna o recorte por categoria frágil. */
const COBERTURA_MINIMA = 0.6;

function insight(codigo, tom, texto, dados = {}) {
  return { codigo, tom, texto, dados };
}

/**
 * Conta quantas variações consecutivas no FIM da série foram na direção dada.
 * Só olha o fim: uma queda que já foi revertida não é notícia de hoje.
 */
function sequenciaFinal(historico, sinal, limiar) {
  const comDado = historico.filter((p) => p.pontuacao !== null && p.pontuacao !== undefined);
  let contagem = 0;
  for (let i = comDado.length - 1; i > 0; i -= 1) {
    const delta = comDado[i].pontuacao - comDado[i - 1].pontuacao;
    if (Math.abs(delta) < limiar) break;
    if (Math.sign(delta) !== sinal) break;
    contagem += 1;
  }
  return contagem;
}

/**
 * @param {object} entrada
 * @param {Array<{ano:number, pontuacao:number|null}>} entrada.serie
 * @param {object} entrada.analise          saída de `analisarTendencia`
 * @param {Array<object>} entrada.categorias saída de `analisarCategorias`
 * @param {object} entrada.direcoes          saída de `separarPorDirecao`
 * @param {number|null} entrada.coberturaCategorias  0..1
 * @param {boolean} entrada.temAnomalia      alguma auditoria com RN-24 anômala
 */
export function gerarInsights({
  serie, analise, categorias = [], direcoes, coberturaCategorias = null, temAnomalia = false,
}) {
  const insights = [];

  // --- 1. o que exige ação -------------------------------------------------
  for (const categoria of direcoes?.deterioracoes ?? []) {
    const quedas = sequenciaFinal(categoria.historico, -1, LIMIAR.CATEGORIA_PP);
    if (quedas >= QUEDAS_PARA_ALERTA) {
      insights.push(insight(
        'CATEGORIA_QUEDA_PERSISTENTE',
        TOM.NEGATIVO,
        `${categoria.categoria} caiu pelo ${quedas}º período consecutivo `
        + `(${formatarDelta(categoria.delta)} desde ${categoria.historico.find((h) => h.pontuacao !== null)?.ano}).`,
        { categoria: categoria.categoria, periodos: quedas, delta: categoria.delta },
      ));
    }
  }

  if (analise.tendencia === TENDENCIA.DETERIORACAO) {
    insights.push(insight(
      'LOJA_EM_DETERIORACAO',
      TOM.NEGATIVO,
      `A conformidade da loja recua ${formatarDelta(analise.inclinacao)} por período `
      + `na média dos ${analise.periodos_considerados} períodos analisados.`,
      { inclinacao: analise.inclinacao, periodos: analise.periodos_considerados },
    ));
  }

  // Pior categoria atual: só vale como insight se houver com o que comparar.
  const piorAtual = categorias.find((c) => c.pontuacao_atual !== null);
  if (piorAtual && categorias.filter((c) => c.pontuacao_atual !== null).length > 1) {
    insights.push(insight(
      'CATEGORIA_MENOR_CONFORMIDADE',
      TOM.ATENCAO,
      `${piorAtual.categoria} é hoje a categoria de menor conformidade `
      + `(${formatarPercentual(piorAtual.pontuacao_atual)}).`,
      { categoria: piorAtual.categoria, pontuacao: piorAtual.pontuacao_atual },
    ));
  }

  // --- 2. o que está indo bem ----------------------------------------------
  if (analise.tendencia === TENDENCIA.EVOLUCAO) {
    const altas = sequenciaFinal(serie, 1, LIMIAR.TENDENCIA_PP_ANO);
    const texto = altas >= QUEDAS_PARA_ALERTA
      ? `A loja apresentou evolução consistente nos últimos ${altas + 1} períodos `
        + `(${formatarDelta(analise.delta_total)} no total).`
      : `A conformidade da loja avança ${formatarDelta(analise.inclinacao)} por período.`;
    insights.push(insight('LOJA_EM_EVOLUCAO', TOM.POSITIVO, texto, {
      inclinacao: analise.inclinacao,
      delta_total: analise.delta_total,
      periodos_em_alta: altas,
    }));
  }

  const melhorEvolucao = direcoes?.melhorias?.[0];
  if (melhorEvolucao) {
    insights.push(insight(
      'CATEGORIA_MAIOR_EVOLUCAO',
      TOM.POSITIVO,
      `${melhorEvolucao.categoria} é a categoria de maior evolução histórica `
      + `(${formatarDelta(melhorEvolucao.delta)}).`,
      { categoria: melhorEvolucao.categoria, delta: melhorEvolucao.delta },
    ));
  }

  // --- 3. ressalvas sobre a qualidade do dado ------------------------------
  // Vêm por último e são explícitas: um indicador cuja base é frágil precisa
  // dizer isso na mesma tela em que mostra o número, não num rodapé de manual.
  if (analise.periodos_considerados < MINIMO_PERIODOS) {
    insights.push(insight(
      'HISTORICO_INSUFICIENTE',
      TOM.NEUTRO,
      analise.periodos_considerados === 0
        ? 'Ainda não há auditoria finalizada desta loja no recorte selecionado.'
        : 'Há apenas um período com auditoria finalizada — são necessários ao menos '
          + 'dois para calcular tendência.',
      { periodos: analise.periodos_considerados },
    ));
  }

  if (coberturaCategorias !== null && coberturaCategorias < COBERTURA_MINIMA) {
    insights.push(insight(
      'COBERTURA_CATEGORIA_BAIXA',
      TOM.ATENCAO,
      `Apenas ${formatarPercentual(coberturaCategorias * 100)} dos itens auditados têm `
      + 'categoria cadastrada — o recorte por categoria representa parte do estoque.',
      { cobertura: coberturaCategorias },
    ));
  }

  if (temAnomalia) {
    insights.push(insight(
      'ACURACIDADE_ANOMALA',
      TOM.ATENCAO,
      'Ao menos uma auditoria do período teve divergência financeira maior que o próprio '
      + 'estoque teórico (RN-24) — a acuracidade financeira do período está truncada em 0%.',
      {},
    ));
  }

  return insights;
}

function formatarDelta(valor) {
  if (valor === null || valor === undefined) return '—';
  const n = Number(valor);
  return `${n > 0 ? '+' : ''}${n.toFixed(1).replace('.', ',')} p.p.`;
}

function formatarPercentual(valor) {
  if (valor === null || valor === undefined) return '—';
  return `${Number(valor).toFixed(1).replace('.', ',')}%`;
}

export default { gerarInsights, TOM };
