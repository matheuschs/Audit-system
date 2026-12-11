/**
 * Índice de saúde da loja (0-100) — função pura.
 *
 * ## Por que ele existe
 *
 * A Central mostra seis números por loja (conformidade, risco, prazo,
 * tratativa, reincidência, evolução). Cada um responde uma pergunta
 * diferente, e nenhum deles responde "esta loja está bem?". O índice é essa
 * resposta: uma leitura só, comparável entre lojas, que o gestor usa para
 * decidir onde olhar primeiro.
 *
 * ## A fórmula
 *
 * Cada dimensão vira uma nota 0-100 (100 = melhor), e a nota final é a média
 * ponderada delas. Os pesos NÃO estão aqui: vêm do parâmetro
 * `central.saude_loja_pesos` (`config/parametros.js`), pelo mesmo motivo de
 * `score_risco.pesos` — qual dimensão pesa mais é decisão de negócio, e mudar
 * isso não pode exigir deploy.
 *
 * | Dimensão      | Nota 0-100                                                      |
 * |---------------|-----------------------------------------------------------------|
 * | conformidade  | a própria acuracidade de SKU do período                          |
 * | risco         | 100 − % de não conformidades de criticidade ALTA/CRÍTICA         |
 * | prazo         | % de auditorias iniciadas na data prevista, − 20 por atraso aberto|
 * | tratativa     | 100 − % de tratativas ainda abertas nas auditorias em aberto     |
 * | reincidência  | 100 − 10 por produto reincidente na loja (RN-26), piso 0         |
 * | evolução      | 50 + 5 × (conformidade − conformidade anterior), limitado a 0-100 |
 *
 * ## As três decisões que valem registro
 *
 * 1. **Dimensão sem dado é EXCLUÍDA, não zerada.** Uma loja recém-aberta, sem
 *    período anterior, não tem "evolução" — dar 0 a ela seria puni-la por não
 *    ter passado. Os pesos das dimensões restantes são renormalizados, e a
 *    resposta diz quais entraram (`dimensoes`), para o número nunca parecer
 *    mais completo do que é.
 *
 * 2. **Evolução é centrada em 50, não em 0.** É a única dimensão que mede
 *    VARIAÇÃO, não nível: uma loja estável (delta 0) não é ruim nem boa, é
 *    neutra. ±10 pontos percentuais de conformidade saturam a escala — acima
 *    disso a diferença é ruído de amostra, não melhora real.
 *
 * 3. **Loja sem nenhuma atividade devolve `null`, não 0.** "Não sei" e "está
 *    mal" são coisas diferentes, e um ranking que as confunde manda o gestor
 *    para a loja errada.
 */

/** Usado só se o parâmetro estiver ausente/corrompido — a fonte é o banco. */
export const PESOS_PADRAO = Object.freeze({
  conformidade: 0.35,
  risco: 0.15,
  prazo: 0.15,
  tratativa: 0.15,
  reincidencia: 0.1,
  evolucao: 0.1,
});

/** Faixas de leitura do índice — as mesmas cores semânticas do resto do sistema. */
export const FAIXAS_SAUDE = Object.freeze([
  { minimo: 85, codigo: 'SAUDAVEL', rotulo: 'Saudável' },
  { minimo: 70, codigo: 'ATENCAO', rotulo: 'Atenção' },
  { minimo: 0, codigo: 'CRITICO', rotulo: 'Crítico' },
]);

export function faixaDaSaude(indice) {
  if (indice === null || indice === undefined) return null;
  return FAIXAS_SAUDE.find((f) => indice >= f.minimo) ?? FAIXAS_SAUDE.at(-1);
}

const limitar = (v, min = 0, max = 100) => Math.min(max, Math.max(min, v));
const numeroOuNulo = (v) => (v === null || v === undefined ? null : Number(v));

/**
 * Penalidade por auditoria atrasada em aberto: 20 pontos cada, com piso 0.
 * Cinco atrasos zeram a dimensão — passado esse ponto, "mais atrasado" já não
 * muda a decisão do gestor (a loja já é prioridade máxima de prazo).
 */
const PENALIDADE_POR_ATRASO = 20;
/** Mesma lógica para reincidência: dez produtos reincidentes zeram a dimensão. */
const PENALIDADE_POR_REINCIDENCIA = 10;
/** Pontos percentuais de conformidade que saturam a escala de evolução. */
const SATURACAO_EVOLUCAO = 10;

/**
 * @param {object} loja linha de `centralRepo.saudeLojas`
 * @param {number} [produtosReincidentes] quantos produtos da loja cruzaram o limiar da RN-26
 * @returns {{conformidade,risco,prazo,tratativa,reincidencia,evolucao}} notas 0-100 ou null
 */
export function dimensoesDaLoja(loja, produtosReincidentes = 0) {
  const auditorias = Number(loja.auditorias ?? 0);
  const abertas = Number(loja.auditorias_abertas ?? 0);
  const atrasadas = Number(loja.auditorias_atrasadas ?? 0);
  const ncTotal = Number(loja.nao_conformidades ?? 0);
  const ncGraves = Number(loja.nao_conformidades_graves ?? 0);
  const tratativasAbertas = Number(loja.tratativas_abertas ?? 0);
  const tratativasTotal = Number(loja.tratativas_total ?? 0);
  const noPrazo = Number(loja.concluidas_no_prazo ?? 0);
  const comInicio = Number(loja.concluidas_com_inicio ?? 0);
  const conformidade = numeroOuNulo(loja.conformidade);
  const conformidadeAnterior = numeroOuNulo(loja.conformidade_anterior);

  // Sem auditoria finalizada no período e sem nada em aberto, não há do que
  // falar — nenhuma dimensão é observável.
  if (auditorias === 0 && abertas === 0) {
    return {
      conformidade: null, risco: null, prazo: null,
      tratativa: null, reincidencia: null, evolucao: null,
    };
  }

  let prazo = null;
  if (comInicio > 0) prazo = (noPrazo / comInicio) * 100;
  if (atrasadas > 0) prazo = limitar((prazo ?? 100) - atrasadas * PENALIDADE_POR_ATRASO);

  return {
    conformidade: conformidade === null ? null : limitar(conformidade),

    // Sem nenhuma não conformidade apurada no período, o risco é o melhor
    // possível — não "desconhecido": a apuração aconteceu e não achou nada.
    risco: auditorias === 0 ? null : limitar(ncTotal === 0 ? 100 : 100 - (ncGraves / ncTotal) * 100),

    prazo,

    // Só faz sentido onde existe tratativa a fazer. Auditoria aberta sem
    // nenhum item exigindo justificativa ainda não chegou nessa etapa.
    tratativa: tratativasTotal === 0
      ? null
      : limitar(100 - (tratativasAbertas / tratativasTotal) * 100),

    reincidencia: auditorias === 0
      ? null
      : limitar(100 - produtosReincidentes * PENALIDADE_POR_REINCIDENCIA),

    evolucao: conformidade === null || conformidadeAnterior === null
      ? null
      : limitar(50 + (conformidade - conformidadeAnterior) * (50 / SATURACAO_EVOLUCAO)),
  };
}

/**
 * O índice consolidado.
 *
 * @returns {{indice: number|null, faixa: object|null, dimensoes: object, pesos_aplicados: object}}
 */
export function calcularSaudeLoja(loja, { pesos, produtosReincidentes = 0 } = {}) {
  const efetivos = { ...PESOS_PADRAO, ...(pesos ?? {}) };
  const dimensoes = dimensoesDaLoja(loja, produtosReincidentes);

  const presentes = Object.entries(dimensoes).filter(([, nota]) => nota !== null);
  const somaPesos = presentes.reduce((s, [nome]) => s + (efetivos[nome] ?? 0), 0);

  if (!presentes.length || somaPesos <= 0) {
    return { indice: null, faixa: null, dimensoes, pesos_aplicados: {} };
  }

  const soma = presentes.reduce((s, [nome, nota]) => s + nota * (efetivos[nome] ?? 0), 0);
  const indice = Math.round(soma / somaPesos);

  return {
    indice,
    faixa: faixaDaSaude(indice),
    dimensoes,
    // Renormalizados: é isso que a tela precisa mostrar para explicar o número.
    pesos_aplicados: Object.fromEntries(
      presentes.map(([nome]) => [nome, Number(((efetivos[nome] ?? 0) / somaPesos).toFixed(4))]),
    ),
  };
}

export default { calcularSaudeLoja, dimensoesDaLoja, faixaDaSaude, FAIXAS_SAUDE, PESOS_PADRAO };