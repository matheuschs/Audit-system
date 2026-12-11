import { randomUUID } from 'node:crypto';
import logger, { contextoRequisicao } from '../config/logger.js';

/**
 * Abre o AsyncLocalStorage da requisição. A partir daqui, qualquer camada
 * consegue chamar getLogger()/getContexto() e obter request_id, usuário e IP
 * sem que esses dados precisem trafegar como parâmetro.
 */
export function requestContext(req, res, next) {
  const requestId = req.get('x-request-id') || randomUUID();
  res.set('x-request-id', requestId);

  const ctx = {
    requestId,
    ip: req.ip,
    userAgent: req.get('user-agent') ?? null,
    usuario: null, // preenchido pelo middleware authenticate
    logger: logger.child({ request_id: requestId }),
  };

  req.contexto = ctx;
  contextoRequisicao.run(ctx, () => next());
}

export default requestContext;
