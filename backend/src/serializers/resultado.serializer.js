/**
 * Whitelist do resultado apurado.
 *
 * Ao contrário das rotas de contagem, aqui os valores APARECEM — é o relatório
 * de divergências, e escondê-los tornaria a tela inútil. O que protege a
 * contagem cega é o controle de permissão: quem tem `auditoria.contar` e nada
 * mais não alcança nenhuma destas rotas.
 *
 * A regra de exibição que este serializador carrega: **o caminho até o número
 * sai junto com o número**. Snapshot, entradas, saídas, cada contagem e o
 * final viajam sempre juntos, porque um saldo divergente sem o histórico de
 * como se chegou nele não é auditável — é só uma afirmação.
 */

export function serializarItemResultado(r) {
  if (!r) return null;

  return {
    id: String(r.id),
    produto: {
      id: String(r.produto_id),
      codigo_produto: r.codigo_produto,
      descricao: r.produto_descricao,
      unidade_medida: r.unidade_medida ?? null,
      categoria: r.categoria ?? null,
      marcado_critico: r.marcado_critico ?? false,
    },

    // RN-15: os três valores do teórico, sempre.
    teorico: {
      quantidade_snapshot: r.quantidade_snapshot,
      quantidade_entradas: r.quantidade_entradas,
      quantidade_saidas: r.quantidade_saidas,
      quantidade_teorica_ajustada: r.quantidade_teorica_ajustada,
    },

    contagens: {
      c1: r.quantidade_contagem_1 ?? null,
      c2: r.quantidade_contagem_2 ?? null,
      c3: r.quantidade_contagem_3 ?? null,
      extras: r.contagens_extras ?? null,
      final: r.quantidade_final,
      numero_final: r.contagem_final_numero ?? null,
      consenso: r.consenso ?? null,
      // Recontagem por edição: a quantidade corrigida na tela de divergências,
      // que é o `final` acima. Nulo quando ninguém editou.
      ajustada: r.quantidade_ajustada ?? null,
    },

    divergencia: {
      quantidade: r.divergencia_quantidade,
      percentual: r.divergencia_percentual ?? null,
      valor_custo: r.valor_divergencia_custo,
      valor_venda: r.valor_divergencia_venda,
    },

    valores: {
      custo_unitario: r.custo_unitario,
      preco_venda: r.preco_venda,
      // Sinaliza que o custo não veio do saldo desta loja (RN-21). Sem este
      // aviso, o valor da divergência de um item inesperado pareceria tão
      // firme quanto o dos demais.
      custo_estimado: r.custo_estimado,
    },

    // Onde este SKU foi bipado, para quem analisa saber onde mandar
    // reconferir. Sai da MESMA fonte que roteia a recontagem; vazio quando a
    // consulta não pediu (ver `com_setores` em resultado.repository).
    setores_bipados: (r.setores_bipados ?? []).map((x) => ({
      id: String(x.id), codigo: x.codigo, nome: x.nome,
      linha: x.linha ?? null, rack: x.rack ?? null, tipo: x.tipo ?? 'SETOR',
    })),
    classificacao: r.classificacao,
    criticidade: r.criticidade_codigo
      ? {
          codigo: r.criticidade_codigo,
          nome: r.criticidade_nome,
          cor_hex: r.criticidade_cor_hex,
          ordem: r.criticidade_ordem,
        }
      : null,

    exige_justificativa: r.exige_justificativa,
    exige_evidencia: r.exige_evidencia,
    exige_recontagem: r.exige_recontagem,
    requer_validacao_manual: r.requer_validacao_manual,
    status_tratativa: r.status_tratativa,

    calculado_em: r.calculado_em,
    versao_calculo: r.versao_calculo,
  };
}

export function serializarResumoClassificacao(linha) {
  return {
    classificacao: linha.classificacao,
    total: linha.total,
    divergencia_quantidade: linha.divergencia_quantidade,
    // RN-25: líquida e absoluta sempre juntas, nunca uma sem a outra.
    liquida_custo: linha.liquida_custo,
    absoluta_custo: linha.absoluta_custo,
    liquida_venda: linha.liquida_venda,
    absoluta_venda: linha.absoluta_venda,
  };
}

export function serializarMovimentacao(m) {
  return {
    id: String(m.id),
    produto: {
      id: String(m.produto_id),
      codigo_produto: m.codigo_produto ?? null,
      descricao: m.produto_descricao ?? null,
    },
    tipo: m.tipo,
    origem: m.origem,
    quantidade: m.quantidade,
    documento: m.documento ?? null,
    ocorrido_em: m.ocorrido_em,
    considerada: m.considerada,
    observacao: m.observacao ?? null,
    registrado_por_nome: m.registrado_por_nome ?? null,
    created_at: m.created_at,
  };
}

export function serializarContagemResumida(c) {
  return {
    id: String(c.id),
    numero: c.numero,
    escopo: c.escopo,
    motivo_geracao: c.motivo_geracao ?? null,
    status: c.status,
    total_itens_previstos: c.total_itens_previstos,
    iniciada_em: c.iniciada_em,
    finalizada_em: c.finalizada_em ?? null,
    total_scans: c.total_scans ?? null,
  };
}

export default {
  serializarItemResultado,
  serializarResumoClassificacao,
  serializarMovimentacao,
  serializarContagemResumida,
};
