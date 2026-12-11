/** Whitelist de justificativas, evidências, aprovações e reaberturas. */

export function serializarJustificativa(j) {
  return {
    id: String(j.id),
    item_resultado_id: String(j.item_resultado_id),
    motivo: {
      id: String(j.motivo_id),
      codigo: j.motivo_codigo ?? null,
      nome: j.motivo_nome ?? null,
    },
    observacao: j.observacao ?? null,
    quantidade_justificada: j.quantidade_justificada ?? null,
    usuario: { id: String(j.usuario_id), nome: j.usuario_nome ?? null },
    status: j.status,
    avaliacao: j.avaliada_em
      ? {
          por: j.avaliada_por ? { id: String(j.avaliada_por), nome: j.avaliada_por_nome ?? null } : null,
          em: j.avaliada_em,
          parecer: j.parecer ?? null,
        }
      : null,
    created_at: j.created_at,
    updated_at: j.updated_at,
  };
}

/**
 * `arquivo_path` nunca sai daqui — é o caminho no disco, não informação do
 * cliente. Quem quer o conteúdo usa a rota de download, que abre o stream
 * pelo lado do servidor depois de conferir acesso.
 */
export function serializarEvidencia(e) {
  return {
    id: String(e.id),
    auditoria_id: String(e.auditoria_id),
    escopo: e.escopo,
    item_resultado_id: e.item_resultado_id ? String(e.item_resultado_id) : null,
    justificativa_id: e.justificativa_id ? String(e.justificativa_id) : null,
    arquivo_nome: e.arquivo_nome,
    mime_type: e.mime_type,
    tamanho_bytes: e.tamanho_bytes,
    hash_sha256: e.hash_sha256,
    descricao: e.descricao ?? null,
    enviado_por: e.enviado_por ? { id: String(e.enviado_por), nome: e.enviado_por_nome ?? null } : null,
    created_at: e.created_at,
    excluida: Boolean(e.deleted_at),
  };
}

export function serializarAprovacao(a) {
  return {
    id: String(a.id),
    etapa: a.etapa,
    ordem: a.ordem,
    usuario: { id: String(a.usuario_id), nome: a.usuario_nome ?? null },
    decisao: a.decisao,
    observacao: a.observacao ?? null,
    decidida_em: a.decidida_em,
  };
}

export function serializarReabertura(r) {
  return {
    id: String(r.id),
    motivo: r.motivo,
    autorizado_por: { id: String(r.autorizado_por), nome: r.autorizado_por_nome ?? null },
    status_anterior: r.status_anterior,
    reencerrada_em: r.reencerrada_em ?? null,
    created_at: r.created_at,
    // O conteúdo integral congelado (itens + indicadores) não sai na
    // listagem: é grande, e serve como prova arquivada, não como tela.
  };
}

export default {
  serializarJustificativa,
  serializarEvidencia,
  serializarAprovacao,
  serializarReabertura,
};
