import http, { comQuery, ErroHttp } from '../http.js';
import { baixarArquivo } from './relatoriosApi.js';
import sessao from '../sessao.js';

export const usuarios = {
  listar: (filtros = {}) => http.get(comQuery('/usuarios', filtros)),
  obter: (id) => http.get(`/usuarios/${id}`),
  criar: (dados) => http.post('/usuarios', dados),
  atualizar: (id, dados) => http.put(`/usuarios/${id}`, dados),
  desativar: (id) => http.delete(`/usuarios/${id}`),
  resetarSenha: (id) => http.post(`/usuarios/${id}/resetar-senha`, {}),
  vincularPerfil: (id, dados) => http.post(`/usuarios/${id}/perfis`, dados),
  removerVinculo: (id, vinculoId) => http.delete(`/usuarios/${id}/perfis/${vinculoId}`),
  listarPerfis: () => http.get('/usuarios/perfis'),
};

/**
 * Importação em massa de usuários, em três fases — mesmo desenho de
 * `cadastroApi.js#importacaoProdutos`, com um passo extra de mapeamento
 * porque a planilha normalmente não vem do modelo do sistema (seção 12 do
 * pedido: nomes de coluna variam por RH/ERP de origem).
 *
 *   enviar   → lê o arquivo, sugere o mapeamento e devolve uma amostra.
 *   analisar → confirma o mapeamento, resolve função/unidade/regional linha
 *              a linha e devolve a prévia completa. NÃO cria ninguém.
 *   confirmar → só depois da revisão: cria em lote os usuários aprovados.
 */
export const importacaoUsuarios = {
  /**
   * XMLHttpRequest, não `fetch` — mesmo motivo de `importacaoProdutos.enviar`:
   * é o único jeito de mostrar progresso de upload no navegador.
   */
  enviar(arquivo, { aoProgredir } = {}) {
    const form = new FormData();
    form.append('arquivo', arquivo);
    aoProgredir?.(0);

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/v1/usuarios/importacoes');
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
    http.post(`/usuarios/importacoes/${importacaoId}/analisar`, dados),

  validar: (importacaoId, linhas) =>
    http.post(`/usuarios/importacoes/${importacaoId}/validar`, { linhas }),

  confirmar: (importacaoId, { linhas, privilegiadosConfirmados = [] }) =>
    http.post(`/usuarios/importacoes/${importacaoId}/confirmar`, {
      linhas, privilegiados_confirmados: privilegiadosConfirmados,
    }),

  obter: (importacaoId) => http.get(`/usuarios/importacoes/${importacaoId}`),

  baixarModelo: () =>
    baixarArquivo('/usuarios/importacoes/modelo', 'modelo-importacao-usuarios.xlsx'),

  baixarRelatorio: (importacaoId) =>
    baixarArquivo(`/usuarios/importacoes/${importacaoId}/relatorio`, `importacao-${importacaoId}-nao-importados.xlsx`),

  // Uma única chamada possível — o backend apaga a senha da memória no
  // primeiro download (seção 50 do pedido: credencial nunca fica guardada).
  baixarCredenciais: (importacaoId) =>
    baixarArquivo(`/usuarios/importacoes/${importacaoId}/credenciais`, `importacao-${importacaoId}-credenciais.xlsx`),
};

export default usuarios;
