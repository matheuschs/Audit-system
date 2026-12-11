import http, { comQuery } from '../http.js';

/**
 * "Meu Desempenho" (Fase 9, seções 2-4). `meuDesempenho.resumo` não aceita
 * (e não deve aceitar) um parâmetro de auditor — cada usuário lê só a
 * própria jornada. Ver a nota de segurança em
 * `backend/src/services/desempenho/desempenhoService.js`.
 *
 * `equipe.*` é o Dashboard do Gestor (Fase 9, seções 29, 31, 32) — as duas
 * rotas SÃO por id de terceiro, e o backend valida escopo (RN-35) e a
 * permissão `desempenho.equipe_visualizar` antes de responder.
 */
export const meuDesempenho = {
  resumo: (filtros = {}) => http.get(comQuery('/desempenho/meu', filtros)),
  home: (filtros = {}) => http.get(comQuery('/desempenho/meu/home', filtros)),
};

export const equipe = {
  resumo: (filtros = {}) => http.get(comQuery('/desempenho/equipe', filtros)),
  doAuditor: (auditorId, filtros = {}) =>
    http.get(comQuery(`/desempenho/equipe/${auditorId}`, filtros)),
};

export const metas = {
  definir: (dados) => http.post('/desempenho/metas', dados),
};

export const feedback = {
  registrar: (dados) => http.post('/desempenho/feedback', dados),
};

/**
 * Navegação organizacional — Diretoria/Admin (correção de hierarquia de
 * acesso): Gestor de Auditoria → Equipe → Auditor. Exige
 * `desempenho.organizacao_visualizar`, permissão separada de
 * `equipe.*` — quem gerencia a PRÓPRIA equipe não navega a de outro gestor
 * só por isso. O último nível (auditor individual) reaproveita
 * `equipe.doAuditor` acima, sem endpoint próprio.
 */
export const organizacao = {
  pessoas: (filtros = {}) => http.get(comQuery('/desempenho/organizacao/pessoas', filtros)),
  pessoa: (usuarioId, filtros = {}) => http.get(comQuery(`/desempenho/organizacao/pessoas/${usuarioId}`, filtros)),
  erros: (usuarioId, filtros = {}) =>
    http.get(comQuery(`/desempenho/organizacao/pessoas/${usuarioId}/erros`, filtros)),
  atividade: (usuarioId, filtros = {}) =>
    http.get(comQuery(`/desempenho/organizacao/pessoas/${usuarioId}/atividade`, filtros)),
  gestores: (filtros = {}) => http.get(comQuery('/desempenho/organizacao/gestores', filtros)),
  equipesDoGestor: (gestorId) => http.get(`/desempenho/organizacao/gestores/${gestorId}/equipes`),
  resumoDaEquipe: (gestorId, tipo, equipeId, filtros = {}) =>
    http.get(comQuery(`/desempenho/organizacao/gestores/${gestorId}/equipes/${tipo}/${equipeId}`, filtros)),
};

export default { meuDesempenho, equipe, metas, feedback, organizacao };
