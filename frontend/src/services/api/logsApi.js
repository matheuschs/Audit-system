import http, { comQuery, ErroHttp } from '../http.js';
import sessao from '../sessao.js';

/**
 * Trilha de auditoria do sistema.
 *
 * Só leitura — a API não expõe verbo de escrita e este cliente não inventa
 * um. Se um dia alguém procurar aqui um `excluir`, a ausência é a resposta:
 * a trilha é histórico (seção 17 do briefing).
 */

export const listar = (filtros = {}) => http.get(comQuery('/logs', filtros));

export const obter = (id) => http.get(`/logs/${id}`);

export const resumo = (filtros = {}) => http.get(comQuery('/logs/resumo', filtros));

export const catalogo = () => http.get('/logs/catalogo');

/**
 * Exportação. Mesmo padrão de `relatoriosApi.baixarArquivo`: a resposta é um
 * arquivo, não JSON, então não passa pelo cliente `http` — mas o erro
 * precisa continuar sendo um `ErroHttp`, senão quem chama não consegue
 * tratá-lo como trata qualquer outro.
 */
export async function exportar(formato, filtros = {}) {
  const caminho = comQuery('/logs/export', { ...filtros, formato });
  const resposta = await fetch(`/api/v1${caminho}`, {
    headers: { Authorization: `Bearer ${sessao.accessToken}` },
  });

  if (!resposta.ok) {
    let codigo = 'ERRO_DESCONHECIDO';
    let mensagem = null;
    try {
      const dados = await resposta.json();
      codigo = dados?.error?.codigo ?? codigo;
      mensagem = dados?.error?.mensagem ?? null;
    } catch {
      /* corpo de erro não é JSON: o texto para o usuário sai de erros.js */
    }
    throw new ErroHttp({ status: resposta.status, codigo, mensagem });
  }

  const blob = await resposta.blob();
  const disposicao = resposta.headers.get('content-disposition') ?? '';
  const nome = /filename="?([^";]+)"?/i.exec(disposicao)?.[1] ?? `trilha-auditoria.${formato}`;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = decodeURIComponent(nome);
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export default { listar, obter, resumo, catalogo, exportar };
