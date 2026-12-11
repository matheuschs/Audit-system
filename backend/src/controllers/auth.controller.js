import authService from '../services/auth/authService.js';
import { serializarUsuario, serializarVinculos } from '../serializers/usuario.serializer.js';

/** Camada HTTP. Sem regra de negócio, sem SQL. */

export async function login(req, res) {
  const sessao = await authService.login({
    email: req.body.email,
    senha: req.body.senha,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  });
  res.json(sessao);
}

export async function renovar(req, res) {
  const sessao = await authService.renovar({
    refreshToken: req.body.refresh_token,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  });
  res.json(sessao);
}

export async function logout(req, res) {
  await authService.logout({
    refreshToken: req.body?.refresh_token,
    usuarioId: req.principal?.sub,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  });
  res.status(204).end();
}

export async function logoutTodos(req, res) {
  const sessoes = await authService.logoutTodos({
    usuarioId: req.principal.sub,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  });
  res.json({ sessoes_encerradas: sessoes });
}

export async function eu(req, res) {
  const { usuario, permissoes, vinculos } = await authService.contextoDoUsuario(req.principal.sub);
  res.json({
    usuario: serializarUsuario(usuario),
    permissoes,
    vinculos: serializarVinculos(vinculos),
  });
}

export async function trocarSenha(req, res) {
  await authService.trocarSenha({
    usuarioId: req.principal.sub,
    senhaAtual: req.body.senha_atual,
    senhaNova: req.body.senha_nova,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  });
  // Todas as sessões foram revogadas: o cliente precisa autenticar de novo.
  res.json({ mensagem: 'Senha alterada. Faça login novamente.', sessoes_encerradas: true });
}

export default { login, renovar, logout, logoutTodos, eu, trocarSenha };
