import http, { comQuery } from '../http.js';

/**
 * Não Conformidades — a tela de REDE sobre divergência e tratativa.
 *
 * É de leitura. Agir sobre um item (justificar, anexar evidência,
 * avaliar) continua em `/auditorias/:id/divergencias` via `tratativaApi` —
 * esta tela linka para lá em vez de reimplementar o fluxo.
 *
 * Exigem `auditoria.analisar` OU `relatorio.visualizar`, as mesmas das rotas
 * de resultado por auditoria: nenhuma permissão nova, e o AUDITOR (que não
 * tem nenhuma das duas) recebe 403 do servidor.
 */

export const naoConformidades = {
  /** Lista paginada por cursor. */
  listar: (filtros = {}) => http.get(comQuery('/nao-conformidades', filtros)),
  /** Uma entrada por loja do escopo, com a última auditoria finalizada. */
  lojas: (filtros = {}) => http.get(comQuery('/nao-conformidades/lojas', filtros)),
  /** Resumo por gravidade + principais causas + reincidência (RN-26). */
  panorama: (filtros = {}) => http.get(comQuery('/nao-conformidades/panorama', filtros)),
};

export default { naoConformidades };
