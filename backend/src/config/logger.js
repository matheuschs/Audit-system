/**
 * Logger estruturado (pino) com contexto de requisição propagado via
 * AsyncLocalStorage — o request_id acompanha o log de qualquer camada
 * sem precisar ser passado como parâmetro por services e repositories.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import pino from 'pino';
import env from './env.js';

export const contextoRequisicao = new AsyncLocalStorage();

const REDACTED = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.body.senha',
  'req.body.senha_atual',
  'req.body.senha_nova',
  'req.body.refresh_token',
  'senha',
  'senha_hash',
  'token',
  'refresh_token',
];

const base = pino({
  level: env.LOG_LEVEL,
  redact: { paths: REDACTED, censor: '[oculto]' },
  formatters: {
    level: (label) => ({ level: label }),
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  transport: env.isProducao
    ? undefined
    : {
        target: 'pino-pretty',
        options: { colorize: true, translateTime: 'HH:MM:ss.l', ignore: 'pid,hostname' },
      },
});

/**
 * Retorna o logger já enriquecido com o contexto da requisição atual,
 * quando houver uma.
 */
export function getLogger() {
  const ctx = contextoRequisicao.getStore();
  return ctx?.logger ?? base;
}

export function getContexto() {
  return contextoRequisicao.getStore() ?? null;
}

export default base;
