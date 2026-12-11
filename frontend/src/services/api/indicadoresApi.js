import http, { comQuery } from '../http.js';

/**
 * Cliente dos indicadores de rede (Fase 6): dashboard executivo, rankings de
 * lojas e produtos, evolução de uma loja ao longo das auditorias, e o
 * gatilho manual de recálculo de reincidência.
 *
 * Todas as rotas abaixo exigem `indicador.visualizar`, exceto
 * `atualizarReincidencia`, restrita a ADMIN (`configuracao.editar`).
 */

export const dashboard = {
  /**
   * Painel executivo (seção 44) — KPIs com tendência vs. período anterior,
   * distribuições (classificação, criticidade, motivos, status de auditoria,
   * tipo de auditoria, status de tratativa), conformidade por regional,
   * evolução da divergência financeira e o top 5 da equipe. Um único
   * request: os blocos que antes exigiriam chamadas separadas (equipe,
   * evolução financeira) já vêm dentro desta resposta.
   */
  executivo: (filtros = {}) => http.get(comQuery('/dashboard/executivo', filtros)),
};

export const ranking = {
  /** `filtros.ordenar`: 'acuracidade' (pior primeiro) | 'perda' (maior primeiro). */
  lojas: (filtros = {}) => http.get(comQuery('/indicadores/ranking-lojas', filtros)),

  /** `filtros.tipo`: 'perda' | 'falta' | 'sobra' | 'reincidencia'. */
  produtos: (filtros = {}) => http.get(comQuery('/indicadores/ranking-produtos', filtros)),
};

export const evolucao = {
  /**
   * Conformidade da REDE ao longo do tempo (não de uma loja).
   *
   * Mora nos Indicadores porque a ANÁLISE da série é desta tela — a
   * Central mostra só o número e a variação, e manda para cá.
   */
  conformidade: (filtros = {}) =>
    http.get(comQuery('/indicadores/evolucao-conformidade', filtros)),

  loja: (lojaId, filtros = {}) =>
    http.get(comQuery(`/indicadores/evolucao-loja/${lojaId}`, filtros)),
};

/** Força o recálculo da reincidência (RN-26) fora do ciclo automático. */
export const atualizarReincidencia = () => http.post('/indicadores/atualizar-reincidencia');

export default { dashboard, ranking, evolucao, atualizarReincidencia };
