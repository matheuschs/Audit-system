import { AppError, NaoAutenticadoError } from '../errors/AppError.js';
import sessaoService from '../services/auth/sessaoService.js';
import tokenService from '../services/auth/tokenService.js';

/**
 * Valida o access token e publica o "principal" na requisição.
 *
 * `req.principal` é o payload verificado do JWT — permissões e escopos já
 * resolvidos. Nenhuma camada acima consulta o banco para saber quem é o
 * usuário ou o que ele pode fazer; quem consulta (com cache curto) é a
 * revalidação abaixo, que recusa o token de usuário desativado/excluído, de
 * sessão encerrada ou com vínculos diferentes dos atuais.
 */
export async function authenticate(req, res, next) {
  const header = req.get('authorization') ?? '';
  const [esquema, token] = header.split(' ');

  if (esquema !== 'Bearer' || !token) {
    return next(new NaoAutenticadoError('Informe o token de acesso.'));
  }

  try {
    const payload = tokenService.verificarAccessToken(token);
    const { deveTrocarSenha } = await sessaoService.validar(payload);
    req.principal = payload;
    req.usuarioId = payload.sub;
    req.senhaProvisoria = deveTrocarSenha;

    if (req.contexto) {
      req.contexto.usuario = { id: payload.sub, nome: payload.nome, email: payload.email };
      req.contexto.logger = req.contexto.logger.child({ usuario_id: payload.sub });
    }

    return next();
  } catch (erro) {
    return next(erro);
  }
}

/**
 * Senha provisória (cadastro novo ou reset por administrador): até o usuário trocá-la a API só
 * atende `/auth/me`, `/auth/trocar-senha` e o logout. Fica depois de `authenticate` em toda cadeia
 * que não seja essas rotas; as exceções são declaradas ANTES dele (routes/auth.routes.js).
 */
export function exigirSenhaDefinitiva(req, res, next) {
  if (!req.senhaProvisoria) return next();
  return next(new AppError(
    'SENHA_PROVISORIA_PENDENTE',
    'Você está com uma senha provisória. Defina uma nova senha para continuar.',
    403,
  ));
}

/**
 * Autenticação opcional: popula `req.principal` quando houver token válido,
 * mas não bloqueia quando não houver. Útil em rotas públicas que mudam de
 * comportamento para usuário logado.
 */
export function authenticateOpcional(req, res, next) {
  const header = req.get('authorization') ?? '';
  if (!header.startsWith('Bearer ')) return next();
  return authenticate(req, res, next);
}

export default authenticate;
