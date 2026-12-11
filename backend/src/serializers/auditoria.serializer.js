import { podeVerSaldo } from '../services/auditoria/saldoVisivel.js';

/** Whitelist do que sai nas rotas de auditoria, importação e snapshot. */

// `TIME` chega do driver `pg` como string 'HH:MM:SS' — cortar os segundos é
// o único tratamento que falta para bater com o `<input type="time">` do
// formulário e com o schema HH:MM. Reaproveitada pela Agenda de Auditorias.
export function hora(v) {
  return v ? String(v).slice(0, 5) : null;
}

/**
 * @param {object} a
 * @param {object} opcoes
 * @param {boolean} [opcoes.incluirParametros]
 * @param {boolean} [opcoes.incluirSaldo] (uso interno: rotas usam `serializarAuditoriaPara`)
 *   Padrão `false` (seguro, uso interno). Quando `false`, o bloco de snapshot sai sem quantidade teórica nem valores.
 *   Quem decide é `podeVerSaldo` (status + perfil, RN-07), via
 *   `serializarAuditoriaPara`. `total_skus` permanece porque é o denominador do
 *   progresso e não revela a quantidade de produto nenhum (RN-08).
 */
export function serializarAuditoria(a, { incluirParametros = false, incluirSaldo = false } = {}) {
  if (!a) return null;

  return {
    id: String(a.id),
    numero: a.numero,
    tipo: a.tipo,
    categorias: a.categorias ?? null,
    status: a.status,
    descricao: a.descricao ?? null,
    data_prevista: a.data_prevista,
    hora_inicio_prevista: hora(a.hora_inicio_prevista),
    hora_fim_prevista: hora(a.hora_fim_prevista),
    usa_areas: a.usa_areas,
    setores_atribuidos: Boolean(a.setores_atribuidos),
    // Migration 043: libera criar setor durante a contagem e bipar em
    // qualquer um. A tela usa para mostrar (ou não) o botão "Novo setor".
    setores_livres: Boolean(a.setores_livres),
    observacoes: a.observacoes ?? null,
    justificativa_encerramento: a.justificativa_encerramento ?? null,

    loja: {
      id: String(a.loja_id),
      codigo_loja: a.codigo_loja,
      nome_loja: a.nome_loja,
      canal: a.loja_canal ?? null,
      estado: a.loja_estado ?? null,
      cidade: a.loja_cidade ?? null,
      regional: a.regional_id
        ? { id: String(a.regional_id), nome: a.regional_nome ?? null }
        : null,
      marca: a.marca_id ? { id: String(a.marca_id), nome: a.marca_nome ?? null } : null,
    },

    snapshot: a.snapshot_id
      ? {
          id: String(a.snapshot_id),
          versao: a.snapshot_versao ?? null,
          congelado_em: a.snapshot_congelado_em ?? null,
          gerado_em: a.snapshot_gerado_em ?? null,
          hash: a.snapshot_hash ?? null,
          total_skus: a.total_skus ?? null,
          ...(incluirSaldo
            ? {
                total_quantidade: a.total_quantidade ?? null,
                total_valor_custo: a.total_valor_custo ?? null,
                total_valor_venda: a.total_valor_venda ?? null,
              }
            : { saldo_oculto: true }),
        }
      : null,

    marcos: {
      iniciada_em: a.iniciada_em ?? null,
      contagem_finalizada_em: a.contagem_finalizada_em ?? null,
      analise_iniciada_em: a.analise_iniciada_em ?? null,
      finalizada_em: a.finalizada_em ?? null,
      cancelada_em: a.cancelada_em ?? null,
    },
    motivo_cancelamento: a.motivo_cancelamento ?? null,
    // RN-33: uma auditoria reaberta precisa se destacar em todo relatório e
    // dashboard — nunca voltar a parecer uma finalização comum.
    reaberta: Number(a.total_reaberturas ?? 0) > 0,

    ...(a.participantes ? { participantes: a.participantes.map(serializarParticipante) } : {}),
    ...(a.areas ? { areas: a.areas.map(serializarArea) } : {}),
    ...(a.total_participantes !== undefined
      ? { total_participantes: a.total_participantes }
      : {}),

    // Conformidade e auditor responsável só saem de quem os SELECIONA — hoje
    // apenas `auditoriaRepo.listar`. A guarda `!== undefined` (e não `??`) é o
    // que importa: este serializer também atende o detalhe, o ciclo de vida, o
    // encerramento e a reabertura, que não trazem essas colunas. Sem ela, todos
    // passariam a devolver `conformidade: null` — prometendo um campo que
    // aquela consulta nunca apurou, que é diferente de "não há conformidade".
    //
    // `acuracidade_sku` é NUMERIC(7,4) e o driver `pg` devolve NUMERIC como
    // string para não perder precisão; `Number()` aqui evita que a tela receba
    // "97.5000" e tente formatar texto como número.
    ...(a.acuracidade_sku !== undefined
      ? { conformidade: a.acuracidade_sku === null ? null : Number(a.acuracidade_sku) }
      : {}),
    ...(a.auditor_id !== undefined
      ? {
          auditor: a.auditor_id
            ? { id: String(a.auditor_id), nome: a.auditor_nome }
            : null,
        }
      : {}),

    // Quem abriu (criou) a auditoria — o "Responsável" da listagem.
    ...(a.criador_id !== undefined
      ? { criador: a.criador_id ? { id: String(a.criador_id), nome: a.criador_nome } : null }
      : {}),

    // Os parâmetros congelados só saem quando pedidos: são um objeto grande e
    // interessam à tela de auditoria, não à listagem.
    ...(incluirParametros ? { parametros_congelados: a.parametros_congelados ?? null } : {}),

    created_at: a.created_at,
    updated_at: a.updated_at,
  };
}

/**
 * Serializa a auditoria para quem pediu: o saldo sai ou não conforme
 * `podeVerSaldo` (status + perfil). Toda rota que devolve uma auditoria passa
 * por aqui; `serializarAuditoria` direto só serve a quem já decidiu o saldo.
 */
export function serializarAuditoriaPara(principal, a, opcoes = {}) {
  return serializarAuditoria(a, { ...opcoes, incluirSaldo: podeVerSaldo(principal, a) });
}

export function serializarParticipante(p) {
  return {
    id: String(p.id),
    usuario: {
      id: String(p.usuario_id),
      nome: p.usuario_nome,
      email: p.usuario_email ?? null,
    },
    papel: p.papel,
    area: p.area_id
      ? { id: String(p.area_id), codigo: p.area_codigo ?? null, nome: p.area_nome ?? null }
      : null,
    ativo: p.ativo,
  };
}

export function serializarArea(a) {
  return {
    id: String(a.id),
    codigo: a.codigo,
    nome: a.nome,
    linha: a.linha ?? null,
    rack: a.rack ?? null,
    tipo: a.tipo ?? 'SETOR',
    ordem: a.ordem,
    status: a.status,
    padrao: a.padrao,
    iniciada_em: a.iniciada_em ?? null,
    concluida_em: a.concluida_em ?? null,
    ...camposDoSetor(a),
  };
}

/**
 * Setores atribuídos (migration 041): auditores do setor e a parte de quem
 * pediu. Só aparecem nas auditorias do modelo novo (`montarSetores`).
 */
export function camposDoSetor(a) {
  if (!a.auditores) return {};
  return {
    // Horários reais de cada pessoa no setor (04/11/2026).
    auditores: a.auditores.map((x) => ({
      usuario_id: String(x.usuario_id), nome: x.nome, status: x.status,
      iniciada_em: x.iniciada_em ?? null, concluida_em: x.concluida_em ?? null,
    })),
    minha_parte: a.minha_parte ?? null,
  };
}

export function serializarHistorico(h) {
  return {
    id: String(h.id),
    status_anterior: h.status_anterior,
    status_novo: h.status_novo,
    motivo: h.motivo ?? null,
    metadados: h.metadados ?? null,
    usuario: h.usuario_id ? { id: String(h.usuario_id), nome: h.usuario_nome } : null,
    created_at: h.created_at,
  };
}

export function serializarImportacao(i) {
  if (!i) return null;
  return {
    id: String(i.id),
    arquivo_nome: i.arquivo_nome,
    formato: i.formato,
    status: i.status,
    // Mapa de colunas escolhido na validação; a tela o reaproveita para reabrir a conferência.
    mapeamento: i.mapeamento ?? null,
    total_linhas: i.total_linhas,
    linhas_validas: i.linhas_validas,
    linhas_erro: i.linhas_erro,
    linhas_aviso: i.linhas_aviso,
    mensagem_erro: i.mensagem_erro ?? null,
    usuario_nome: i.usuario_nome ?? null,
    created_at: i.created_at,
    validada_em: i.validada_em ?? null,
    aplicada_em: i.aplicada_em ?? null,
    // arquivo_path e arquivo_hash não saem: caminho interno não é do cliente.
  };
}

export function serializarOcorrencia(o) {
  return {
    id: String(o.id),
    linha_numero: o.linha_numero,
    coluna: o.coluna ?? null,
    valor_original: o.valor_original ?? null,
    codigo: o.erro_codigo,
    mensagem: o.mensagem,
    severidade: o.severidade,
  };
}

export function serializarLinhaImportacao(l) {
  return {
    id: String(l.id),
    linha_numero: l.linha_numero,
    codigo_produto: l.codigo_produto ?? null,
    descricao: l.descricao ?? null,
    quantidade: l.quantidade ?? null,
    custo_unitario: l.custo_unitario ?? null,
    preco_venda: l.preco_venda ?? null,
    situacao: l.situacao,
    mensagens: l.mensagens ?? [],
  };
}

export function serializarSnapshotItem(i) {
  return {
    id: String(i.id),
    produto: {
      id: String(i.produto_id),
      codigo: i.codigo_produto_origem,
      descricao: i.produto_descricao ?? i.descricao_origem ?? null,
    },
    quantidade: i.quantidade,
    custo_unitario: i.custo_unitario,
    preco_venda: i.preco_venda,
    valor_total_custo: i.valor_total_custo,
    valor_total_venda: i.valor_total_venda,
    linha_origem: i.linha_origem ?? null,
  };
}

export default {
  hora,
  serializarAuditoria,
  serializarAuditoriaPara,
  serializarParticipante,
  serializarArea,
  serializarHistorico,
  serializarImportacao,
  serializarOcorrencia,
  serializarLinhaImportacao,
  serializarSnapshotItem,
};
