/**
 * Política da renovação do access token — o que cada resposta do
 * `POST /auth/refresh` significa para a sessão.
 *
 * Só o servidor dizendo que o refresh token não vale (401/403: inválido,
 * expirado, revogado, reuso detectado) encerra a sessão. Qualquer outra coisa
 * (503, 429, 5xx, falha de rede, timeout) é transitória: o refresh token
 * continua sendo o único jeito de voltar a autenticar e apagá-lo por uma
 * oscilação do servidor transformaria um minuto ruim em logout — e, com a
 * fila offline cheia, em leituras presas atrás de um login.
 */

/** O refresh respondeu que o token NÃO vale mais? (e só nesse caso a sessão acaba) */
export function statusEncerraSessao(status) {
  return status === 401 || status === 403;
}

/** Classifica o resultado de uma tentativa de refresh: 'ok' | 'invalida' | 'transitoria'. */
export function classificarRefresh({ status }) {
  if (status >= 200 && status < 300) return 'ok';
  return statusEncerraSessao(status) ? 'invalida' : 'transitoria';
}

const BASE_MS = 2_000;
const TETO_MS = 60_000;

/**
 * Espera antes da próxima tentativa depois de `falhas` falhas transitórias
 * seguidas (1ª: 2 s, 2ª: 4 s, ... teto de 60 s). Enquanto durar, nenhuma
 * requisição dispara outro refresh — sem tempestade contra um servidor que já
 * está mal.
 */
export function recuoRefreshMs(falhas) {
  const n = Math.max(1, Math.floor(falhas));
  return Math.min(TETO_MS, BASE_MS * 2 ** (n - 1));
}

export default { statusEncerraSessao, classificarRefresh, recuoRefreshMs };
