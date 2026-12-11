import http, { comQuery, ErroHttp } from '../http.js';
import sessao from '../sessao.js';

/**
 * Cliente de relatórios (Fase 6): a visão estruturada de uma auditoria em
 * JSON, e as exportações em arquivo — por auditoria e, em rede, de
 * divergências.
 *
 * A exportação não passa pelo `http` comum porque a resposta não é JSON: é
 * um arquivo (`Content-Disposition: attachment`). O padrão é o mesmo de
 * `tratativaApi.evidencias.baixar` — busca autenticada como blob, e o
 * download é disparado no navegador via link sintético com `URL.
 * createObjectURL`, revogado logo em seguida.
 */

export const relatorioAuditoria = (auditoriaId) => http.get(`/relatorios/auditoria/${auditoriaId}`);

/**
 * Busca autenticada + download via link sintético.
 *
 * Exportado (era interno) porque a exportação do histórico de conformidade
 * precisa exatamente do mesmo comportamento: resposta que é ARQUIVO, não
 * JSON, e erro que continua sendo `ErroHttp` para quem chama tratar igual.
 * Uma quarta cópia deste bloco no projeto não se justificava.
 */
export async function baixarArquivo(caminho, nomePadrao) {
  const resposta = await fetch(`/api/v1${caminho}`, {
    headers: { Authorization: `Bearer ${sessao.accessToken}` },
  });

  if (!resposta.ok) {
    // Download não passa pelo cliente http (precisa do blob), mas o erro
    // precisa ser o mesmo tipo — senão quem chama não consegue tratar igual.
    let codigo = 'ERRO_DESCONHECIDO';
    let mensagem = null;
    try {
      const dados = await resposta.json();
      codigo = dados?.error?.codigo ?? codigo;
      mensagem = dados?.error?.mensagem ?? null;
    } catch {
      /* corpo de erro não é JSON: sem texto para o usuário, resolvido por código/status */
    }
    throw new ErroHttp({ status: resposta.status, codigo, mensagem });
  }

  const blob = await resposta.blob();
  const disposicao = resposta.headers.get('content-disposition') ?? '';
  const nomeArquivo = /filename="?([^";]+)"?/i.exec(disposicao)?.[1] ?? nomePadrao;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = nomeArquivo;
  document.body.append(link);
  link.click();
  link.remove();
  // O clique síncrono já iniciou o download antes desta linha rodar; revogar
  // cedo demais (antes do click) apagaria o arquivo debaixo do navegador.
  URL.revokeObjectURL(url);
}

export const exportarRelatorioAuditoria = (auditoriaId, formato, numero) =>
  baixarArquivo(
    comQuery(`/relatorios/auditoria/${auditoriaId}/export`, { formato }),
    `relatorio-${numero ?? auditoriaId}.${formato}`,
  );

export const exportarDivergenciasRede = (formato, filtros = {}) =>
  baixarArquivo(
    comQuery('/relatorios/divergencias/export', { ...filtros, formato }),
    `divergencias-rede.${formato}`,
  );

export default { relatorioAuditoria, exportarRelatorioAuditoria, exportarDivergenciasRede };
