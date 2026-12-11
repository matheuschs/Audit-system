import http, { comQuery, ErroHttp } from '../http.js';
import { baixarArquivo } from './relatoriosApi.js';
import sessao from '../sessao.js';

/** Clientes de API dos cadastros e da parametrização. */

export const lojas = {
  listar: (filtros = {}) => http.get(comQuery('/lojas', filtros)),
  /** Lojas do próprio vínculo — sem exigir `loja.listar` (ver lojaService.minhasLojas). */
  minhas: (filtros = {}) => http.get(comQuery('/lojas/minha', filtros)),
  obter: (id) => http.get(`/lojas/${id}`),
  criar: (dados) => http.post('/lojas', dados),
  atualizar: (id, dados) => http.put(`/lojas/${id}`, dados),
  desativar: (id) => http.delete(`/lojas/${id}`),
  /** Usuários ativos (id, nome, e-mail) para escolher responsável da loja ou gestor da regional. */
  responsaveis: (filtros = {}) => http.get(comQuery('/lojas/opcoes/responsaveis', filtros)),
};

export const produtos = {
  listar: (filtros = {}) => http.get(comQuery('/produtos', filtros)),
  obter: (id) => http.get(`/produtos/${id}`),
  criar: (dados) => http.post('/produtos', dados),
  atualizar: (id, dados) => http.put(`/produtos/${id}`, dados),
  desativar: (id) => http.delete(`/produtos/${id}`),
  resolverCodigo: (codigo, lojaId) =>
    http.get(comQuery(`/produtos/resolver/${encodeURIComponent(codigo)}`, { loja_id: lojaId })),
  categorias: () => http.get('/produtos/categorias'),
  /** Totais do catálogo único: total, ativos, provisórios e sem código de barras. */
  resumo: () => http.get('/produtos/resumo'),
  /** Apaga o catálogo INTEIRO — só o Administrador. */
  apagarCatalogo: () => http.delete('/produtos'),
  adicionarCodigoBarras: (id, dados) => http.post(`/produtos/${id}/codigos-barras`, dados),
  removerCodigoBarras: (codigoId) => http.delete(`/produtos/codigos-barras/${codigoId}`),
};

/**
 * Importação em massa de SKUs.
 *
 * Duas fases, como a importação de saldo: `enviar` só valida e devolve a
 * prévia; nada é gravado antes de `confirmar`.
 */
export const importacaoProdutos = {
  /**
   * Envia a planilha para validação.
   *
   * XMLHttpRequest, e não `fetch`, pelo mesmo motivo de
   * `auditoriaApi.importacao.enviar`: é o único jeito de saber o progresso de
   * UPLOAD no navegador. Numa rede de loja, um arquivo de milhares de SKUs
   * leva segundos e a barra é o que diz que não travou.
   */
  enviar(arquivo, { somenteComEstoque = false, aoProgredir } = {}) {
    const form = new FormData();
    form.append('arquivo', arquivo);
    form.append('somente_com_estoque', String(Boolean(somenteComEstoque)));
    aoProgredir?.(0);

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/v1/produtos/importacoes');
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
          // Resposta não-JSON (ex. 502 de proxy) — segue com dados nulo.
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

  confirmar: (importacaoId) => http.post(`/produtos/importacoes/${importacaoId}/confirmar`),

  baixarModelo: () =>
    baixarArquivo('/produtos/importacoes/modelo', 'modelo-planilha-padrao.xlsx'),
};

/**
 * Importação em massa de lojas, em quatro fases — mesmo desenho de
 * `importacaoUsuarios` em `usuariosApi.js`, com o passo de mapeamento
 * (a planilha normalmente não vem do modelo do sistema):
 *
 *   enviar    → lê o arquivo, sugere o mapeamento e devolve uma amostra.
 *   analisar  → confirma o mapeamento, resolve Regional/Marca linha a
 *               linha e devolve a prévia completa. NÃO cria loja nenhuma.
 *   validar   → revalida linha(s) editada(s) manualmente, sem gravar.
 *   confirmar → só depois da revisão: cria em lote as lojas aprovadas.
 */
export const importacaoLojas = {
  /**
   * XMLHttpRequest, não `fetch` — único jeito de mostrar progresso de
   * upload no navegador (mesmo motivo de `importacaoProdutos.enviar`).
   */
  enviar(arquivo, { aoProgredir } = {}) {
    const form = new FormData();
    form.append('arquivo', arquivo);
    aoProgredir?.(0);

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/v1/lojas/importacoes');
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
          // Resposta não-JSON (ex. 502 de proxy) — segue com dados nulo.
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

  analisar: (importacaoId, dados = {}) =>
    http.post(`/lojas/importacoes/${importacaoId}/analisar`, dados),

  validar: (importacaoId, linhas) =>
    http.post(`/lojas/importacoes/${importacaoId}/validar`, { linhas }),

  confirmar: (importacaoId, linhas) =>
    http.post(`/lojas/importacoes/${importacaoId}/confirmar`, { linhas }),

  obter: (importacaoId) => http.get(`/lojas/importacoes/${importacaoId}`),

  baixarModelo: () =>
    baixarArquivo('/lojas/importacoes/modelo', 'modelo-importacao-lojas.xlsx'),

  baixarRelatorio: (importacaoId) =>
    baixarArquivo(`/lojas/importacoes/${importacaoId}/relatorio`, `importacao-${importacaoId}-nao-importadas.xlsx`),
};

export const regionais = {
  listar: () => http.get('/regionais'),
  /** Sem exigir `loja.listar` — ver `routerBasico` em `cadastros.routes.js`. */
  minhas: () => http.get('/regionais/minhas'),
  criar: (dados) => http.post('/regionais', dados),
  atualizar: (id, dados) => http.put(`/regionais/${id}`, dados),
};

export const marcas = {
  listar: () => http.get('/marcas'),
  /** Sem exigir `loja.listar` — ver `routerBasico` em `cadastros.routes.js`. */
  minhas: () => http.get('/marcas/minhas'),
  criar: (dados) => http.post('/marcas', dados),
  atualizar: (id, dados) => http.put(`/marcas/${id}`, dados),
};

export const configuracoes = {
  listar: (filtros = {}) => http.get(comQuery('/configuracoes', filtros)),
  definir: (chave, dados) => http.put(`/configuracoes/${chave}`, dados),
};

export const criticidades = {
  listar: (filtros = {}) => http.get(comQuery('/criticidades', filtros)),
  criar: (dados) => http.post('/criticidades', dados),
  atualizar: (id, dados) => http.put(`/criticidades/${id}`, dados),
};

export const motivos = {
  listar: (filtros = {}) => http.get(comQuery('/motivos-divergencia', filtros)),
  criar: (dados) => http.post('/motivos-divergencia', dados),
  atualizar: (id, dados) => http.put(`/motivos-divergencia/${id}`, dados),
};

/** Motivos de devolução/reprovação de etapa (T32) — domínio à parte de `motivos` acima. */
export const motivosDevolucao = {
  listar: (filtros = {}) => http.get(comQuery('/motivos-devolucao', filtros)),
};

export default {
  lojas, produtos, importacaoProdutos, importacaoLojas, regionais, marcas,
  configuracoes, criticidades, motivos, motivosDevolucao,
};
