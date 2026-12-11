/**
 * Metas do auditor — funções puras (Fase 9, seção 24).
 *
 * O valor ALVO é dado de gestão (`auditor_metas`, decisão humana). O valor
 * REAL precisa ser lido do mesmo resumo que "Meu Desempenho" já calcula —
 * nunca uma segunda consulta paralela que poderia divergir do que a tela
 * mostra. `valorRealDaMetrica` é a ponte entre as duas: dado o resumo
 * (`desempenhoService.agregarResumo` + `agregarQualidade`), devolve o número
 * que corresponde à métrica da meta.
 */

export const METRICA_META = Object.freeze({
  AUDITORIAS_CONCLUIDAS: 'AUDITORIAS_CONCLUIDAS',
  QUALIDADE: 'QUALIDADE',
  AUDITORIAS_NO_PRAZO_PCT: 'AUDITORIAS_NO_PRAZO_PCT',
  EVIDENCIAS_APROVACAO_PCT: 'EVIDENCIAS_APROVACAO_PCT',
});

export const METRICAS_META = Object.freeze(Object.values(METRICA_META));

export const PERIODO_META = Object.freeze({
  MENSAL: 'MENSAL',
  TRIMESTRAL: 'TRIMESTRAL',
  ANUAL: 'ANUAL',
});

/**
 * O valor real de uma métrica de meta, a partir do resumo de desempenho.
 *
 * `AUDITORIAS_NO_PRAZO_PCT` é uma aproximação documentada: a definição exata
 * de "atrasada" em `agregarResumo` é sobre auditorias AINDA não concluídas
 * (uma auditoria finalizada nunca é recontada como atrasada, mesmo se tiver
 * fechado depois do previsto — ver a nota lá). Por isso esta métrica lê
 * "fração de auditorias do período que não estão atrasadas HOJE", que é o
 * dado real disponível, não "fração concluída dentro do prazo original". A
 * diferença é pequena na prática mas real, e fica registrada aqui para quem
 * for revisar o número no futuro.
 */
export function valorRealDaMetrica(metrica, resumo) {
  switch (metrica) {
    case METRICA_META.AUDITORIAS_CONCLUIDAS:
      return resumo.auditorias.concluidas;
    case METRICA_META.QUALIDADE:
      return resumo.qualidade;
    case METRICA_META.AUDITORIAS_NO_PRAZO_PCT:
      if (resumo.auditorias.total === 0) return null;
      return ((resumo.auditorias.total - resumo.auditorias.atrasadas) / resumo.auditorias.total) * 100;
    case METRICA_META.EVIDENCIAS_APROVACAO_PCT:
      return resumo.evidencias.taxa_aprovacao === null ? null : resumo.evidencias.taxa_aprovacao * 100;
    default:
      return null;
  }
}

/**
 * Combina uma meta com o valor real, sem alterar nenhum dos dois.
 *
 * `valor_real: null` (período sem dado suficiente) devolve `atingida: null`
 * — nunca `false`. Dizer que uma meta não foi batida quando na verdade não
 * há dado ainda seria o mesmo erro de fabricar um zero.
 */
export function progressoMeta(meta, valorReal) {
  if (valorReal === null || valorReal === undefined) {
    return { ...meta, valor_real: null, atingida: null, percentual_atingido: null };
  }
  const alvo = Number(meta.alvo);
  return {
    ...meta,
    valor_real: valorReal,
    atingida: valorReal >= alvo,
    // Sem teto artificial baixo — uma meta de "1" com valor real "50" deve
    // aparecer como 5000%, não ser cortada; o frontend decide como exibir.
    percentual_atingido: alvo > 0 ? (valorReal / alvo) * 100 : null,
  };
}

export default { METRICA_META, METRICAS_META, PERIODO_META, valorRealDaMetrica, progressoMeta };
