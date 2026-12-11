import http from '../http.js';
import sessao from '../sessao.js';
import painelCache from '../offline/painelCache.js';
import { ultimoUsuario } from '../offline/politicaDeEnvio.js';

export async function login(email, senha, { lembrar = true } = {}) {
  const dados = await http.post('/auth/login', { email, senha }, { autenticar: false });
  const anterior = ultimoUsuario();
  sessao.salvar(dados, { lembrar });
  // Outra pessoa entrou neste aparelho: o painel guardado era de quem saiu.
  if (anterior !== null && dados.usuario && String(anterior) !== String(dados.usuario.id)) await painelCache.limpar();
  return dados;
}

export function eu() {
  return http.get('/auth/me');
}

export function trocarSenha(senhaAtual, senhaNova) {
  return http.post('/auth/trocar-senha', { senha_atual: senhaAtual, senha_nova: senhaNova });
}

export async function logout() {
  const refresh = sessao.refreshToken;
  try {
    await http.post('/auth/logout', { refresh_token: refresh ?? undefined });
  } catch {
    // Falha ao avisar o servidor não pode impedir o logout local.
  } finally {
    sessao.encerrar('LOGOUT');
    // Espera apagar o painel guardado antes de o chamador seguir para o login.
    await painelCache.limpar();
  }
}

export function logoutTodos() {
  return http.post('/auth/logout-all');
}

export default { login, eu, trocarSenha, logout, logoutTodos };
