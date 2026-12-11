import http, { comQuery, ErroHttp } from '../http.js';
import sessao from '../sessao.js';
import { baixarArquivo } from './relatoriosApi.js';

/** Cliente de API das auditorias, importação e snapshot. */

export const auditorias = {
  listar: (filtros = {}) => http.get(comQuery('/auditorias', filtros)),
  /** Home do Auditor: as abertas dele, com os setores dele. */
  minhas: () => http.get('/auditorias/minhas'),
  obter: (id) => http.get(`/auditorias/${id}`),
  criar: (dados) => http.post('/auditorias', dados),
  atualizar: (id, dados) => http.put(`/auditorias/${id}`, dados),
  historico: (id) => http.get(`/auditorias/${id}/historico-status`),
  /** Administrador: quanto há de histórico e se uma exclusão está em andamento (RN-68). */
  resumoHistorico: () => http.get('/auditorias/historico/resumo'),
  /** Administrador: apaga TODAS as auditorias, em segundo plano. `confirmarTotal` = nº de auditorias. */
  apagarHistorico: (confirmarTotal) =>
    http.delete('/auditorias/historico', { corpo: { confirmar_total: confirmarTotal } }),
  pendencias: (id) => http.get(`/auditorias/${id}/pendencias-encerramento`),

  agendar: (id) => http.post(`/auditorias/${id}/agendar`),
  iniciar: (id) => http.post(`/auditorias/${id}/iniciar`),
  cancelar: (id, motivo) => http.post(`/auditorias/${id}/cancelar`, { motivo }),

  adicionarParticipante: (id, dados) => http.post(`/auditorias/${id}/participantes`, dados),
  removerParticipante: (id, participanteId) =>
    http.delete(`/auditorias/${id}/participantes/${participanteId}`),

  /** Antes do início: troca quem conta o setor (lista completa de ids). */
  definirAuditoresDoSetor: (id, areaId, auditores) =>
    http.put(`/auditorias/${id}/areas/${areaId}/auditores`, { usuario_ids: auditores }),
  /** Depois do início: tira um auditor do setor e põe outro, com motivo. */
  trocarAuditorDoSetor: (id, areaId, dados) =>
    http.post(`/auditorias/${id}/areas/${areaId}/trocar-auditor`, dados),

  criarArea: (id, dados) => http.post(`/auditorias/${id}/areas`, dados),
  renomearArea: (id, areaId, nome) => http.put(`/auditorias/${id}/areas/${areaId}`, { nome }),
  /** Setores livres: coluna (nome) e linha opcional; `linha: null` apaga a linha. */
  editarSetor: (id, areaId, { nome, linha }) => http.put(`/auditorias/${id}/areas/${areaId}`, { nome, linha }),
  /** Só setor sem nenhuma leitura. */
  removerArea: (id, areaId) => http.delete(`/auditorias/${id}/areas/${areaId}`),
  reordenarAreas: (id, areaIds) => http.put(`/auditorias/${id}/areas/reordenar`, { area_ids: areaIds }),
  iniciarArea: (id, areaId) => http.post(`/auditorias/${id}/areas/${areaId}/iniciar`),
  concluirArea: (id, areaId) => http.post(`/auditorias/${id}/areas/${areaId}/concluir`),
  // Setor criado pelo Auditor durante a contagem (migration 043). Rota
  // própria, com a permissão de CONTAR — não a de editar a auditoria.
  criarSetorNaContagem: (id, dados) => http.post(`/auditorias/${id}/setores`, dados),

  /** Timeline cronológica de eventos reais (Fase 9, seções 11-12). Mesma permissão de resultado (RN-07). */
  timeline: (id) => http.get(`/auditorias/${id}/jornada/timeline`),
  /** Mapeamento da auditoria finalizada: por SKU, saldo, bipado, divergência e quem bipou onde. */
  mapeamento: (id) => http.get(`/auditorias/${id}/mapeamento`),
  /** A planilha de gerenciamento (XLSX) com o mesmo conteúdo. */
  /** Planilha de lançamento (CSV: loja;SKU;quantidade bipada) que alimenta o ERP externo. */
  baixarLancamento: (id, numero) => baixarArquivo(`/auditorias/${id}/lancamento.csv`, `lancamento-${numero ?? id}.csv`),
  baixarMapeamento: (id, numero) => baixarArquivo(`/auditorias/${id}/mapeamento.xlsx`, `mapeamento-${numero ?? id}.xlsx`),
};

export const importacao = {
  listar: (auditoriaId) => http.get(`/auditorias/${auditoriaId}/importacoes`),

  /** Planilha padrão — o MESMO arquivo da importação de SKUs por loja. */
  baixarModelo: () => baixarArquivo('/auditorias/importacoes/modelo', 'modelo-planilha-padrao.xlsx'),

  /**
   * Envia a planilha.
   *
   * Usa XMLHttpRequest, não `fetch`: é o único jeito de saber o progresso de
   * UPLOAD no navegador (`fetch` só expõe progresso de download). O corpo
   * continua FormData — o navegador define o boundary do multipart sozinho,
   * por isso nenhum Content-Type é setado manualmente aqui.
   */
  enviar(auditoriaId, arquivo, { aoProgredir } = {}) {
    const form = new FormData();
    form.append('arquivo', arquivo);
    aoProgredir?.(0);

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/v1/auditorias/${auditoriaId}/importacoes`);
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.setRequestHeader('Authorization', `Bearer ${sessao.accessToken}`);

      xhr.upload.addEventListener('progress', (evento) => {
        if (evento.lengthComputable) aoProgredir?.(Math.round((evento.loaded / evento.total) * 100));
      });

      xhr.addEventListener('load', () => {
        let dados = null;
        try {
          dados = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          // Resposta não-JSON (ex. erro 502 de proxy) — segue com dados nulo.
        }

        if (xhr.status >= 200 && xhr.status < 300) {
          aoProgredir?.(100);
          resolve(dados);
          return;
        }

        reject(new ErroHttp({
          status: xhr.status,
          codigo: dados?.error?.codigo,
          mensagem: dados?.error?.mensagem ?? 'Falha ao enviar o arquivo.',
          detalhes: dados?.error?.detalhes,
        }));
      });

      xhr.addEventListener('error', () => {
        reject(new ErroHttp({ status: 0, mensagem: 'Falha de rede ao enviar o arquivo.' }));
      });

      xhr.send(form);
    });
  },

  validar: (auditoriaId, importacaoId, corpo) =>
    http.post(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/validar`, corpo),

  aplicar: (auditoriaId, importacaoId) =>
    http.post(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/aplicar`),

  ocorrencias: (auditoriaId, importacaoId, filtros = {}) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/ocorrencias`, filtros)),

  linhas: (auditoriaId, importacaoId, filtros = {}) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/linhas`, filtros)),
};

export const snapshot = {
  resumo: (auditoriaId) => http.get(`/auditorias/${auditoriaId}/snapshot/resumo`),
  itens: (auditoriaId, filtros = {}) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/snapshot`, filtros)),
};

/** Integração ERP (Fase 8+, seções 7/38) — alternativa ao arquivo, quando a loja liga o parâmetro. */
export const erp = {
  sincronizarSaldo: (auditoriaId) => http.post(`/auditorias/${auditoriaId}/erp/saldo/sincronizar`),
  sincronizarMovimentacoes: (auditoriaId) =>
    http.post(`/auditorias/${auditoriaId}/erp/movimentacoes/sincronizar`),
  sincronizacoes: (auditoriaId, filtros = {}) =>
    http.get(comQuery(`/auditorias/${auditoriaId}/erp/sincronizacoes`, filtros)),
};

export default { auditorias, importacao, snapshot, erp };
