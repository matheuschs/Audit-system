import { SITUACAO } from '../services/calculo/agenda.js';
import { hora } from './auditoria.serializer.js';

/** Whitelist do que sai nas rotas da Agenda de Auditorias (RN-42). */

export function serializarEvento(e) {
  return {
    id: String(e.id),
    numero: e.numero,
    descricao: e.descricao ?? null,
    tipo: e.tipo,
    status: e.status,
    situacao: e.situacao,
    data_prevista: e.data_prevista,
    hora_inicio_prevista: hora(e.hora_inicio_prevista),
    hora_fim_prevista: hora(e.hora_fim_prevista),
    // Só interessa quando a Agenda mostra a auditoria como atrasada — nos
    // demais casos o número (dias desde a data prevista) não tem leitura.
    dias_de_atraso: e.situacao === SITUACAO.ATRASADA ? Number(e.dias_de_atraso) : null,
    loja: {
      id: String(e.loja_id),
      codigo_loja: e.codigo_loja,
      nome_loja: e.nome_loja,
      regional: e.regional_id ? { id: String(e.regional_id), nome: e.regional_nome ?? null } : null,
    },
    auditores: e.auditores ?? [],
    gestores: e.gestores ?? [],
    total_skus: e.total_skus ?? null,
    observacoes: e.observacoes ?? null,
    iniciada_em: e.iniciada_em ?? null,
    created_at: e.created_at,
  };
}

export default { serializarEvento };
