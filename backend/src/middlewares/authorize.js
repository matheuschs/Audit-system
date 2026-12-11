import { NaoAutorizadoError } from '../errors/AppError.js';
import { ACAO_LOG } from '../config/constants.js';
import permissaoService from '../services/auth/permissaoService.js';
import auditLogRepo from '../repositories/auditLog.repository.js';
import { getLogger } from '../config/logger.js';

/**
 * Exige uma permissão (ou qualquer uma de uma lista).
 *
 *   router.post('/', authorize(PERM.AUDITORIA_CRIAR), controller.criar)
 *   router.get('/',  authorize([PERM.A, PERM.B]),     controller.listar)
 *
 * Toda negação vai para a trilha de auditoria. Num sistema de auditoria,
 * tentativa de acesso indevido é informação de negócio.
 */
export function authorize(codigos) {
  const requeridas = Array.isArray(codigos) ? codigos : [codigos];

  return function verificar(req, res, next) {
    if (!req.principal) {
      return next(new NaoAutorizadoError('Autenticação necessária.'));
    }

    if (permissaoService.temAlgumaPermissao(req.principal, requeridas)) {
      return next();
    }

    registrarNegacao(req, { permissoes_requeridas: requeridas });
    return next(
      new NaoAutorizadoError('Você não tem permissão para esta ação.', {
        permissoes_requeridas: requeridas,
      }),
    );
  };
}

/** Exige TODAS as permissões da lista. */
export function authorizeTodas(codigos) {
  return function verificar(req, res, next) {
    if (req.principal && permissaoService.temTodasPermissoes(req.principal, codigos)) {
      return next();
    }
    registrarNegacao(req, { permissoes_requeridas: codigos, modo: 'todas' });
    return next(new NaoAutorizadoError('Você não tem permissão para esta ação.'));
  };
}

/** Restringe a rota a determinados perfis, independentemente de permissões. */
export function exigirPerfil(perfis) {
  const lista = Array.isArray(perfis) ? perfis : [perfis];
  return function verificar(req, res, next) {
    if (lista.some((p) => permissaoService.temPerfil(req.principal, p))) return next();
    registrarNegacao(req, { perfis_requeridos: lista });
    return next(new NaoAutorizadoError('Perfil sem acesso a este recurso.'));
  };
}

function registrarNegacao(req, contexto) {
  auditLogRepo
    .registrar({
      usuarioId: req.principal?.sub ?? null,
      usuarioNome: req.principal?.nome ?? null,
      acao: ACAO_LOG.ACESSO_NEGADO,
      entidade: 'rota',
      contexto: {
        ...contexto,
        metodo: req.method,
        rota: req.originalUrl,
        request_id: req.contexto?.requestId,
      },
      ip: req.ip,
      userAgent: req.get('user-agent'),
    })
    // Falha ao gravar o log não pode transformar um 403 em 500.
    .catch((erro) => getLogger().error({ erro }, 'falha ao registrar acesso negado'));
}

export default authorize;
