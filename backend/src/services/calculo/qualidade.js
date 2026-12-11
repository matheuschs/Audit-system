/**
 * Qualidade, evidências e revisões — funções puras (Fase 9, seções 16-19).
 *
 * Mesmo espírito de `conformidade.js` e `jornada.js`: recebem linhas já
 * buscadas do banco e devolvem a leitura gerencial, sem acesso a banco nem a
 * `req`. Testável isolado, e reaproveitável tanto por "Meu Desempenho"
 * (auditor) quanto pelo futuro dashboard do gestor (Fase 7).
 *
 * ## Por que estes números costumam vir zerados para um AUDITOR
 *
 * `evidencia.enviar` e `justificativa.registrar`/`avaliar` são permissões do
 * GESTOR_LOJA e do GESTOR_AUDITORIA nesta versão do sistema — RN-07 separa
 * quem faz a contagem cega de quem trata a divergência depois. Um perfil
 * AUDITOR legitimamente nunca aparece como `enviado_por` de uma evidência.
 * Isso não é ausência de dado por bug: é o desenho de papéis do sistema. A
 * tela precisa dizer "você não enviou evidências neste período", não tratar
 * o zero como indicador de baixo desempenho.
 */

/** Status possíveis de uma justificativa — usados para classificar evidências. */
const STATUS_JUSTIFICATIVA = Object.freeze({
  PENDENTE: 'PENDENTE',
  APROVADA: 'APROVADA',
  REPROVADA: 'REPROVADA',
});

/**
 * Resume as evidências enviadas por alguém num período (seção 17).
 *
 * A taxa de aprovação só considera evidências vinculadas a uma justificativa
 * já avaliada (aprovada ou reprovada) — uma evidência sem justificativa (vai
 * direto no item) ou com justificativa ainda pendente não tem veredito, e
 * contá-la como reprovada ou aprovada seria inventar um resultado que ainda
 * não existe.
 */
export function resumirEvidencias(linhas) {
  let vinculadas = 0;
  let avaliadas = 0;
  let aprovadas = 0;
  let reprovadas = 0;

  for (const linha of linhas) {
    if (linha.justificativa_id) vinculadas += 1;
    if (linha.status_justificativa === STATUS_JUSTIFICATIVA.APROVADA) {
      avaliadas += 1;
      aprovadas += 1;
    } else if (linha.status_justificativa === STATUS_JUSTIFICATIVA.REPROVADA) {
      avaliadas += 1;
      reprovadas += 1;
    }
  }

  return {
    enviadas: linhas.length,
    sem_vinculo: linhas.length - vinculadas,
    avaliadas,
    aprovadas,
    reprovadas,
    // null, não 0: "não há evidência avaliada ainda" é diferente de "todas
    // foram reprovadas".
    taxa_aprovacao: avaliadas > 0 ? aprovadas / avaliadas : null,
  };
}

/**
 * Resume as decisões de aprovação e reaberturas das auditorias em que
 * alguém atuou (seção 19).
 *
 * `aprovacoesPorAuditoria` e `reaberturasPorAuditoria` já vêm agrupadas por
 * `auditoria_id` — esta função só decide, PARA CADA auditoria concluída, se
 * ela foi aprovada de primeira (nenhuma etapa devolvida/reprovada) ou não.
 *
 * "Revisão" conta a auditoria, não a pessoa: numa auditoria com mais de um
 * participante, a devolução é do trabalho coletivo. `totalAuditoresPorAuditoria`
 * seria necessário para separar o atribuível individualmente do coletivo,
 * mas ao contrário de não-conformidade (onde a distinção muda o significado
 * do número), aqui o texto da tela já deixa claro que a taxa é "das
 * auditorias em que você atuou" — não precisa duplicar a divisão.
 */
export function resumirRevisoes(auditoriaIds, aprovacoesPorAuditoria, reaberturasPorAuditoria) {
  let devolvidas = 0;
  let reprovadas = 0;
  let comRevisao = 0;
  let semDecisao = 0;

  for (const auditoriaId of auditoriaIds) {
    const decisoes = aprovacoesPorAuditoria.get(auditoriaId) ?? [];
    if (!decisoes.length) {
      semDecisao += 1;
      continue;
    }
    const teveDevolucao = decisoes.some((d) => d.decisao === 'DEVOLVIDA');
    const teveReprovacao = decisoes.some((d) => d.decisao === 'REPROVADA');
    if (teveDevolucao) devolvidas += 1;
    if (teveReprovacao) reprovadas += 1;
    if (teveDevolucao || teveReprovacao) comRevisao += 1;
  }

  const avaliadas = auditoriaIds.length - semDecisao;
  const reaberturas = auditoriaIds.reduce(
    (soma, id) => soma + (reaberturasPorAuditoria.get(id) ?? 0), 0,
  );

  return {
    auditorias_avaliadas: avaliadas,
    com_revisao: comRevisao,
    devolvidas,
    reprovadas,
    reaberturas,
    // null quando nenhuma auditoria passou por aprovação ainda no período.
    taxa_aprovacao_inicial: avaliadas > 0 ? (avaliadas - comRevisao) / avaliadas : null,
  };
}

/**
 * Qualidade geral — uma leitura combinada, não uma métrica nova inventada.
 *
 * Composta só pelos dois componentes que o sistema já mede com confiança:
 * a acuracidade de SKU (o resultado físico da contagem, RN-23) e a taxa de
 * aprovação inicial (o resultado do processo de tratativa). Cada um pesa
 * igual — 50/50 — porque não há, hoje, nenhuma justificativa de negócio para
 * um peso diferente; se o cliente quiser pesos diferentes, isso vira
 * parâmetro em `configuracoes`, no mesmo padrão de `score_risco.pesos`.
 *
 * Quando falta um dos dois componentes, a qualidade usa só o que existe — a
 * alternativa (excluir a pessoa do indicador porque um componente está
 * ausente) penalizaria quem correu bem a contagem mas ainda não teve
 * nenhuma auditoria aprovada no período. Quando faltam os DOIS, devolve
 * `null`: qualidade "0" seria uma acusação, não a ausência de dado.
 */
export function qualidadeGeral({ acuracidadeSkuMedia, taxaAprovacaoInicial }) {
  const componentes = [];
  if (acuracidadeSkuMedia !== null && acuracidadeSkuMedia !== undefined) {
    componentes.push(acuracidadeSkuMedia);
  }
  if (taxaAprovacaoInicial !== null && taxaAprovacaoInicial !== undefined) {
    componentes.push(taxaAprovacaoInicial * 100);
  }
  if (!componentes.length) return null;
  return componentes.reduce((a, b) => a + b, 0) / componentes.length;
}

export default { resumirEvidencias, resumirRevisoes, qualidadeGeral };
