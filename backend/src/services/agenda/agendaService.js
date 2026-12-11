import agendaRepo from '../../repositories/agenda.repository.js';
import { montarEscopo } from '../central/comuns.js';
import { serializarEvento } from '../../serializers/agenda.serializer.js';

/**
 * Agenda de Auditorias (RN-42) — leitura pura, sem cache e sem trilha.
 *
 * Sem cache (diferente do Dashboard/Central): o dado é operacional — uma
 * auditoria recém-agendada precisa aparecer na hora, e a consulta já é
 * barata (índices de `data_prevista`/`loja_id` existem desde a Fase 2). Sem
 * `audit_logs`: navegar a agenda é leitura, mesma regra da Central.
 *
 * Escopo (RN-35) sempre via `montarEscopo(principal)` — o mesmo fragmento
 * que a Central usa sobre `a.loja_id`/`l.regional_id`; nenhuma regra
 * paralela de visibilidade é criada aqui.
 */

export async function eventos(filtros, principal) {
  const linhas = await agendaRepo.listarEventos(filtros, { montarFiltroEscopo: montarEscopo(principal) });
  return {
    de: filtros.de,
    ate: filtros.ate,
    eventos: linhas.map(serializarEvento),
  };
}

export async function resumo(filtros, principal) {
  const montarFiltroEscopo = montarEscopo(principal);
  const [contadores, proximasLinhas] = await Promise.all([
    agendaRepo.contadores(filtros, { montarFiltroEscopo }),
    agendaRepo.proximas(filtros, { montarFiltroEscopo, limite: filtros.limite }),
  ]);

  return {
    hoje: contadores.hoje,
    kpis: {
      hoje: Number(contadores.hoje_total ?? 0),
      proximas: Number(contadores.proximas ?? 0),
      em_andamento: Number(contadores.em_andamento ?? 0),
      atrasadas: Number(contadores.atrasadas ?? 0),
    },
    proximas: proximasLinhas.map(serializarEvento),
  };
}

export async function opcoes(principal) {
  const { lojas, regionais, auditores, gestores } = await agendaRepo.opcoes({
    montarFiltroEscopo: montarEscopo(principal),
  });

  return {
    lojas: lojas.map((l) => ({
      id: String(l.id),
      codigo_loja: l.codigo_loja,
      nome_loja: l.nome_loja,
      regional: l.regional_id ? { id: String(l.regional_id), nome: l.regional_nome } : null,
    })),
    regionais: regionais.map((r) => ({ id: String(r.id), nome: r.nome })),
    auditores: auditores.map((u) => ({ id: String(u.id), nome: u.nome })),
    gestores: gestores.map((u) => ({ id: String(u.id), nome: u.nome })),
  };
}

export default { eventos, resumo, opcoes };
