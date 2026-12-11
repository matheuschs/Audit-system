import { NIVEIS_COMPLEXIDADE, ROTULO_NIVEL_COMPLEXIDADE } from '../calculo/complexidade.js';

/**
 * Comparação entre períodos e insights automáticos de "Meu Desempenho"
 * (Fase 9, seções 20 e 23).
 *
 * Separado de `desempenhoService.js` só por tamanho de arquivo — as duas
 * funções abaixo são a parte "o que mudou, e o que vale comentar" do resumo,
 * e dependem apenas dos objetos que `agregarResumo`/`agregarQualidade` já
 * produzem, nunca de banco.
 */

/** Compara duas métricas numéricas; `null` quando alguma faltar (seção 51). */
function variacao(atual, anterior) {
  if (atual === null || anterior === null || anterior === 0) return null;
  return (atual - anterior) / anterior;
}

function indiceNivel(nivel) {
  return nivel ? NIVEIS_COMPLEXIDADE.indexOf(nivel) : null;
}

export function compararResumos(atual, anterior, qualidadeAtual, qualidadeAnterior) {
  const nivelAtual = indiceNivel(atual.complexidade.nivel_medio);
  const nivelAnterior = indiceNivel(anterior.complexidade.nivel_medio);

  return {
    tempo_medio_ativo: variacao(atual.tempo.medio_ativo_seg, anterior.tempo.medio_ativo_seg),
    itens_por_hora: variacao(atual.produtividade.itens_por_hora, anterior.produtividade.itens_por_hora),
    acuracidade_sku: variacao(
      atual.nao_conformidades.acuracidade_sku_media,
      anterior.nao_conformidades.acuracidade_sku_media,
    ),
    qualidade: variacao(qualidadeAtual.qualidade, qualidadeAnterior.qualidade),
    // Só compara quando os dois períodos têm nível médio classificado — ver
    // `calculo/complexidade.js` sobre quando isso falta (seção 13, apoia o
    // insight que evita ler a variação de tempo como se fosse só ritmo).
    complexidade_mudou: (nivelAtual !== null && nivelAnterior !== null) ? nivelAtual !== nivelAnterior : null,
  };
}

/**
 * Insights de complexidade (Fase 9) — extraída de `gerarInsights` só para
 * manter a complexidade ciclomática da função principal baixa.
 */
function insightsComplexidade(atual, comparacao) {
  const insights = [];

  // Complementa o insight de variação de tempo, nunca substitui nem aparece
  // sozinho: a variação é um fato, mas comparar dois períodos com
  // complexidade média diferente pode explicar parte dela sem que o ritmo de
  // trabalho tenha mudado — a ressalva que `jornada.js:variacaoTempo` já
  // documentava desde a Fase 1 ("a comparação com a complexidade é que dá
  // sentido a ele").
  const tempoVariou = comparacao.tempo_medio_ativo !== null && Math.abs(comparacao.tempo_medio_ativo) >= 0.05;
  if (tempoVariou && comparacao.complexidade_mudou) {
    insights.push({
      tipo: 'INFORMATIVO',
      texto:
        'A complexidade média das auditorias deste período é diferente da do período '
        + 'anterior — parte da variação de tempo acima pode vir daí, não só do ritmo de trabalho.',
    });
  }

  // Produtividade por complexidade — só com pelo menos dois níveis com dado
  // real, senão "varia" não diria nada que um único número já não dissesse.
  if (atual.complexidade.produtividade_por_nivel.length >= 2) {
    const partes = atual.complexidade.produtividade_por_nivel
      .map((p) => `${ROTULO_NIVEL_COMPLEXIDADE[p.nivel].toLowerCase()}: ${p.itens_por_hora.toFixed(1).replace('.', ',')} itens/hora`)
      .join(', ');
    insights.push({
      tipo: 'INFORMATIVO',
      texto: `Sua produtividade varia conforme a complexidade da auditoria — ${partes}.`,
    });
  }

  return insights;
}

/**
 * Insights automáticos (seção 23), só a partir de números reais.
 *
 * Cada bloco é independente e só aparece quando há sinal — silêncio é a
 * resposta certa quando não há nada de real para comentar, não um insight
 * genérico preenchendo espaço.
 */
export function gerarInsights(atual, comparacao, etapas, qualidade) {
  const insights = [];

  if (comparacao.qualidade !== null && Math.abs(comparacao.qualidade) >= 0.05) {
    const pct = Math.abs(Math.round(comparacao.qualidade * 100));
    insights.push({
      tipo: comparacao.qualidade > 0 ? 'POSITIVO' : 'ATENCAO',
      texto: comparacao.qualidade > 0
        ? `Sua qualidade aumentou ${pct}% em relação ao período anterior.`
        : `Sua qualidade caiu ${pct}% em relação ao período anterior.`,
    });
  }

  // Só quando há evidência de verdade enviada por esta pessoa — perfis sem
  // `evidencia.enviar` (AUDITOR, nesta versão) nunca geram este insight, e
  // está correto: não há o que comentar sobre um número que não é deles.
  if (qualidade.evidencias.avaliadas > 0) {
    const pct = Math.round(qualidade.evidencias.taxa_aprovacao * 100);
    insights.push({
      tipo: pct >= 90 ? 'POSITIVO' : 'INFORMATIVO',
      texto: `Sua taxa de aprovação de evidências está em ${pct}%.`,
    });
  }

  if (qualidade.revisoes.auditorias_avaliadas > 0 && qualidade.revisoes.com_revisao > 0) {
    insights.push({
      tipo: 'ATENCAO',
      texto:
        `${qualidade.revisoes.com_revisao} de ${qualidade.revisoes.auditorias_avaliadas} `
        + 'auditorias no período foram devolvidas ou reprovadas antes de aprovar.',
    });
  }

  if (comparacao.tempo_medio_ativo !== null && Math.abs(comparacao.tempo_medio_ativo) >= 0.05) {
    const pct = Math.abs(Math.round(comparacao.tempo_medio_ativo * 100));
    insights.push({
      tipo: comparacao.tempo_medio_ativo < 0 ? 'POSITIVO' : 'ATENCAO',
      texto: comparacao.tempo_medio_ativo < 0
        ? `Seu tempo ativo médio caiu ${pct}% em relação ao período anterior.`
        : `Seu tempo ativo médio subiu ${pct}% em relação ao período anterior.`,
    });
  }

  insights.push(...insightsComplexidade(atual, comparacao));

  // Só as etapas de FASE entram na comparação: FASE e AREA medem a mesma
  // linha do tempo por dois recortes diferentes (uma auditoria com áreas tem
  // "Contagem" e "Loja (geral)" cobrindo quase o mesmo intervalo), então
  // somá-las juntas dobraria o tempo contado e a "maior etapa" compararia
  // duas coisas que não são a mesma unidade — exatamente o que a migration
  // deste módulo documenta como proibido.
  const etapasDeFase = etapas.filter((e) => e.escopo === 'FASE');
  if (etapasDeFase.length) {
    const totalAtivo = etapasDeFase.reduce((s, e) => s + Number(e.segundos_ativo ?? 0), 0);
    const maior = etapasDeFase.reduce(
      (m, e) => (Number(e.segundos_ativo) > Number(m.segundos_ativo) ? e : m),
    );
    if (totalAtivo > 0) {
      const fracao = Math.round((Number(maior.segundos_ativo) / totalAtivo) * 100);
      if (fracao >= 30) {
        insights.push({
          tipo: 'INFORMATIVO',
          texto: `A etapa "${maior.rotulo}" representa ${fracao}% do seu tempo ativo no período.`,
        });
      }
    }
  }

  if (atual.tempo.sessoes_desatualizadas > 0) {
    insights.push({
      tipo: 'INFORMATIVO',
      texto:
        `${atual.tempo.sessoes_desatualizadas} auditoria(s) deste período ainda não foram `
        + 'recalculadas na versão atual da regra de tempo.',
    });
  }

  if (!insights.length) {
    insights.push({
      tipo: 'INFORMATIVO',
      texto: 'Dados históricos insuficientes para gerar comparações neste período.',
    });
  }

  return insights;
}

export default { compararResumos, gerarInsights };
