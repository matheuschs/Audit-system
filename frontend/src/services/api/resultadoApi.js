import http, { comQuery } from '../http.js';
import { baixarArquivo } from './relatoriosApi.js';

/**
 * Cliente da apuração: resultado, divergências, indicadores e movimentações.
 *
 * Ao contrário do `contagemApi`, aqui os valores vêm — é o relatório da
 * auditoria. Desde 03/11/2026 o AUDITOR lê as divergências e edita a
 * quantidade (`auditoria.ajustar_quantidade`); o resto continua 403 para ele.
 */

export const resultado = {
  listar: (auditoriaId, filtros = {}) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/resultado`, filtros)),

  divergencias: (auditoriaId, filtros = {}) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/divergencias`, filtros)),

  resumo: (auditoriaId) => http.get(`/auditorias/${auditoriaId}/divergencias/resumo`),

  /** PDF com todos os produtos em divergência (falta ou sobra), separados por categoria. */
  baixarDivergenciasPdf: (auditoriaId, numero) =>
    baixarArquivo(`/auditorias/${auditoriaId}/divergencias/export.pdf`, `divergencias-${numero ?? auditoriaId}.pdf`),

  indicadores: (auditoriaId) => http.get(`/auditorias/${auditoriaId}/indicadores`),

  /** Detalhe de um item: snapshot, movimentações, cada contagem e as leituras. */
  item: (auditoriaId, produtoId) =>
    http.get(`/auditorias/${auditoriaId}/itens/${produtoId}`),

  recalcular: (auditoriaId) => http.post(`/auditorias/${auditoriaId}/recalcular`),

  /** Setores atribuídos: para onde cada produto iria, sem gravar nada. */
  previaRecontagem: (auditoriaId) => http.get(`/auditorias/${auditoriaId}/recontagem/previa`),
  recontagem: (auditoriaId, corpo) =>
    http.post(`/auditorias/${auditoriaId}/recontagem`, corpo),

  analisar: (auditoriaId) => http.post(`/auditorias/${auditoriaId}/analisar`),

  /** Os setores contados na contagem normal: de onde a recontagem pode dizer que achou o produto. */
  setoresContados: (auditoriaId, produtoId = null) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/divergencias/setores`, produtoId ? { produto_id: produtoId } : {})),

  /** Recontagem por edição: a quantidade que vale para o SKU (as leituras não mudam). Corpo: `{ setores: [{ area_id, quantidade }], motivo? }` — a soma é a quantidade final. */
  ajustarQuantidade: (auditoriaId, produtoId, corpo) =>
    http.put(`/auditorias/${auditoriaId}/itens/${produtoId}/quantidade`, corpo),
};

export const movimentacoes = {
  listar: (auditoriaId, filtros = {}) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/movimentacoes`, filtros)),

  registrar: (auditoriaId, corpo) =>
    http.post(`/auditorias/${auditoriaId}/movimentacoes`, corpo),

  considerar: (auditoriaId, movimentacaoId, considerada) =>
    http.patch(`/auditorias/${auditoriaId}/movimentacoes/${movimentacaoId}`, { considerada }),
};

export default { resultado, movimentacoes };
