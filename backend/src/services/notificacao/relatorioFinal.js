import relatorioRepo from '../../repositories/relatorioFinal.repository.js';

/**
 * Corpo do e-mail "relatório do resultado" da auditoria finalizada.
 *
 * Montado uma vez, no encerramento, e levado no contexto da notificação como `relatorio`.
 * Quem não pode ver divergência (contagem cega) recebe o e-mail sem este bloco: o template
 * checa `ctx.restrito`, e `contextoSeguro` já tira as chaves proibidas (`valor_*`,
 * `quantidade_*`, `acuracidade*`).
 */
const n = (v) => Number(v ?? 0);

export async function montarRelatorioFinal(auditoriaId, consolidado = {}, { client } = {}) {
  const [t, categorias, maiores, exec] = await Promise.all([
    relatorioRepo.totais(auditoriaId, { client }),
    relatorioRepo.porCategoria(auditoriaId, { client }),
    relatorioRepo.maioresDivergencias(auditoriaId, { client }),
    relatorioRepo.execucao(auditoriaId, { client }),
  ]);

  const divergentes = n(t.skus) - n(t.conformes);
  return {
    acuracidade_unidades: consolidado.acuracidade_sku == null ? null : n(consolidado.acuracidade_sku),
    skus: n(t.skus),
    skus_divergentes: divergentes,
    skus_conformes: n(t.conformes),
    skus_falta: n(t.skus_falta),
    skus_sobra: n(t.skus_sobra),
    skus_criticos: n(t.criticas),
    unidades_esperadas: n(t.unidades_esperadas),
    unidades_contadas: n(t.unidades_contadas),
    unidades_falta: n(t.unidades_falta),
    unidades_sobra: n(t.unidades_sobra),
    valor_falta: n(t.valor_falta),
    valor_sobra: n(t.valor_sobra),
    categorias: categorias.map((c) => ({
      categoria: c.categoria, skus_divergentes: n(c.skus_divergentes), valor: n(c.valor),
    })),
    maiores: maiores.map((m) => ({
      codigo: m.codigo_produto, descricao: m.descricao,
      esperado: n(m.esperado), contado: n(m.contado), valor: n(m.valor),
    })),
    execucao: {
      auditores: exec.auditores ?? [],
      setores: n(exec.setores),
      segundos_ativo: n(exec.segundos_ativo),
      ajustes: n(exec.ajustes),
    },
  };
}

export default { montarRelatorioFinal };
