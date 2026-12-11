import http, { comQuery, ErroHttp } from '../http.js';
import sessao from '../sessao.js';
import { baixarArquivo } from './relatoriosApi.js';

/**
 * Cliente da tratativa: justificativas, evidências, aprovações e reabertura.
 *
 * É a Fase 5 do fluxo — depois que a apuração está pronta, cada divergência
 * acima do limite de criticidade exige explicação (e, em criticidades
 * maiores, prova) antes de a auditoria poder seguir para aprovação e
 * encerramento.
 */

export const justificativas = {
  listar: (auditoriaId, produtoId) =>
    http.get(`/auditorias/${auditoriaId}/itens/${produtoId}/justificativas`),

  registrar: (auditoriaId, produtoId, corpo) =>
    http.post(`/auditorias/${auditoriaId}/itens/${produtoId}/justificativas`, corpo),

  /**
   * Justifica vários itens com o mesmo motivo (até 200 por chamada); quem chama é
   * o autor. Devolve `{ registradas, falhas }`.
   */
  justificarEmLote: (auditoriaId, corpo) =>
    http.post(`/auditorias/${auditoriaId}/justificativas/lote`, corpo),

  /** Só funciona enquanto a justificativa está PENDENTE, e só para o autor original. */
  editar: (auditoriaId, justificativaId, corpo) =>
    http.put(`/auditorias/${auditoriaId}/justificativas/${justificativaId}`, corpo),

  /** Fila: as justificativas pendentes de avaliação da auditoria (com o produto). */
  pendentes: (auditoriaId) => http.get(`/auditorias/${auditoriaId}/justificativas/pendentes`),
  /** Aprova/reprova várias de uma vez; devolve `{ avaliadas, falhas }`. */
  avaliarEmLote: (auditoriaId, corpo) =>
    http.post(`/auditorias/${auditoriaId}/justificativas/avaliar-lote`, corpo),

  avaliar: (auditoriaId, justificativaId, corpo) =>
    http.post(`/auditorias/${auditoriaId}/justificativas/${justificativaId}/avaliar`, corpo),
};

export const itens = {
  /** Confirma um item SEM_CONSENSO (RN-20): as três contagens divergiram entre si. */
  validar: (auditoriaId, produtoId, corpo = {}) =>
    http.post(`/auditorias/${auditoriaId}/itens/${produtoId}/validar`, corpo),
};

async function enviarEvidencia(caminho, arquivo, descricao) {
  const form = new FormData();
  form.append('arquivo', arquivo);
  if (descricao) form.append('descricao', descricao);
  return http.post(caminho, form);
}

export const evidencias = {
  /** `filtros.item_resultado_id` e `filtros.escopo` (AUDITORIA|ITEM|JUSTIFICATIVA). */
  listar: (auditoriaId, filtros = {}) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/evidencias`, filtros)),

  enviarNaAuditoria: (auditoriaId, arquivo, descricao) =>
    enviarEvidencia(`/auditorias/${auditoriaId}/evidencias`, arquivo, descricao),

  enviarNoItem: (auditoriaId, produtoId, arquivo, descricao) =>
    enviarEvidencia(`/auditorias/${auditoriaId}/itens/${produtoId}/evidencias`, arquivo, descricao),

  enviarNaJustificativa: (auditoriaId, justificativaId, arquivo, descricao) =>
    enviarEvidencia(
      `/auditorias/${auditoriaId}/justificativas/${justificativaId}/evidencias`,
      arquivo,
      descricao,
    ),

  /**
   * Baixa o arquivo autenticado como blob.
   *
   * Não dá para usar `<img src>`/`<a href>` direto: a rota exige o header
   * `Authorization: Bearer`, e este app não usa cookie de sessão. Quem chamar
   * fica dono do blob URL devolvido e precisa revogá-lo com
   * `URL.revokeObjectURL` quando a visualização for destruída, senão vaza
   * memória a cada evidência aberta.
   */
  async baixar(auditoriaId, evidenciaId) {
    const resposta = await fetch(
      `/api/v1/auditorias/${auditoriaId}/evidencias/${evidenciaId}/arquivo`,
      { headers: { Authorization: `Bearer ${sessao.accessToken}` } },
    );

    if (!resposta.ok) {
      let codigo = 'ERRO_DESCONHECIDO';
      let mensagem = null;
      try {
        const dados = await resposta.json();
        codigo = dados?.error?.codigo ?? codigo;
        mensagem = dados?.error?.mensagem ?? null;
      } catch {
        /* corpo de erro não é JSON: sem texto para o usuário */
      }
      throw new ErroHttp({ status: resposta.status, codigo, mensagem });
    }

    const blob = await resposta.blob();
    const disposicao = resposta.headers.get('content-disposition') ?? '';
    const nomeArquivo = /filename="?([^";]+)"?/i.exec(disposicao)?.[1];

    return {
      blob,
      url: URL.createObjectURL(blob),
      mime: resposta.headers.get('content-type') ?? blob.type,
      nomeArquivo: nomeArquivo ?? `evidencia-${evidenciaId}`,
    };
  },

  excluir: (auditoriaId, evidenciaId, motivo) =>
    http.delete(`/auditorias/${auditoriaId}/evidencias/${evidenciaId}`, { corpo: { motivo } }),

  /** Baixa todas as evidências ativas da auditoria em um único zip (T33). */
  baixarZip: (auditoriaId, numero) =>
    baixarArquivo(
      `/auditorias/${auditoriaId}/evidencias/arquivo-zip`,
      `evidencias-auditoria-${numero ?? auditoriaId}.zip`,
    ),
};

export const aprovacoes = {
  listar: (auditoriaId) => http.get(`/auditorias/${auditoriaId}/aprovacoes`),

  /** `corpo.etapa` precisa bater com `proxima_etapa` de `listar`, senão 409 ETAPA_INCORRETA. */
  decidir: (auditoriaId, corpo) => http.post(`/auditorias/${auditoriaId}/aprovacoes`, corpo),
};

export const reaberturas = {
  listar: (auditoriaId) => http.get(`/auditorias/${auditoriaId}/reaberturas`),
  reabrir: (auditoriaId, motivo) => http.post(`/auditorias/${auditoriaId}/reabrir`, { motivo }),
};

export const encerramento = {
  /**
   * Finaliza a auditoria direto (18/11/2026): sem justificativa nem aprovação.
   * `justificativa` é opcional — texto livre de contexto sobre o encerramento.
   */
  finalizar: (auditoriaId, justificativa) =>
    http.post(`/auditorias/${auditoriaId}/finalizar`, justificativa ? { justificativa } : {}),
};

export default { justificativas, itens, evidencias, aprovacoes, reaberturas, encerramento };
