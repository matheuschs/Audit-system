import http, { comQuery } from '../http.js';

/**
 * Cliente da Agenda de Auditorias (RN-42).
 *
 * Três rotas, todas atrás de `agenda.visualizar` no servidor — quem não tem a
 * permissão recebe 403 mesmo com o token válido (o AUDITOR a tem desde 18/11/2026).
 * `opcoes()` nunca lista loja/pessoa fora do escopo do token: os filtros da
 * tela só RESTRINGEM o que o usuário já pode ver, nunca ampliam.
 */

export const eventos = (filtros = {}) => http.get(comQuery('/agenda', filtros));

export const resumo = (filtros = {}) => http.get(comQuery('/agenda/resumo', filtros));

export const opcoes = () => http.get('/agenda/opcoes');

export default { eventos, resumo, opcoes };
