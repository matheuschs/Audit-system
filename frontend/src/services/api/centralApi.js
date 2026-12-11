import http, { comQuery } from '../http.js';

/**
 * Cliente da Central de Auditoria.
 *
 * Duas rotas, uma por tela, e a separação é a mesma do servidor: o Dashboard
 * (`/central`) devolve agregados e séries; a aba de ação
 * (`/central/prioridades`) devolve a fila. Juntá-las obrigaria a recalcular
 * todos os gráficos para atualizar uma pendência resolvida.
 *
 * Cada uma cabe numa requisição só porque nenhuma devolve lista longa — o que
 * é listagem tem cliente próprio no módulo dono: `redeApi` (não
 * conformidades), `auditoriaApi`, `cadastroApi`,
 * `indicadoresApi`, `desempenhoApi`, `logsApi`.
 *
 * As duas exigem `indicador.visualizar` — a mesma permissão do painel
 * executivo. O AUDITOR não tem, e recebe 403 do servidor.
 */

export const panorama = (filtros = {}) => http.get(comQuery('/central', filtros));

export const prioridades = (filtros = {}) => http.get(comQuery('/central/prioridades', filtros));

export default { panorama, prioridades };
