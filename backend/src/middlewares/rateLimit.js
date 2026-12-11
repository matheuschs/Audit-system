import rateLimit from 'express-rate-limit';
import env from '../config/env.js';

const resposta = (codigo, mensagem) => (req, res) =>
  res.status(429).json({ error: { codigo, mensagem } });

/** Limite geral da API, por usuário autenticado (ou por IP, se anônimo). */
export const limitePadrao = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.principal?.sub ?? req.ip,
  handler: resposta('LIMITE_EXCEDIDO', 'Muitas requisições. Aguarde um instante.'),
});

/**
 * Login: janela curta e limite baixo, chaveado por IP + e-mail.
 * Trabalha junto com o bloqueio por e-mail+IP e o atraso global por e-mail, em memória
 * (services/auth/bloqueioLogin.js) — este protege a infraestrutura, aquele o login.
 */
export const limiteLogin = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${req.ip}:${String(req.body?.email ?? '').toLowerCase()}`,
  handler: resposta(
    'LIMITE_LOGIN_EXCEDIDO',
    'Muitas tentativas de login. Tente novamente em alguns minutos.',
  ),
});

/**
 * Sincronização de bipagens: limite alto de propósito.
 * 120 lotes/min × 500 leituras = 60 mil leituras por minuto por auditor,
 * folgado para qualquer ritmo humano e ainda assim um teto contra loop
 * de cliente com defeito.
 */
export const limiteScans = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.principal?.sub ?? req.ip,
  handler: resposta('LIMITE_EXCEDIDO', 'Sincronização acima do limite. Aguarde um instante.'),
});

/**
 * Login por IP, somando TODOS os e-mails. O limite acima chaveia por IP+e-mail
 * e protege uma conta; este protege contra quem testa uma senha em muitas
 * contas sem nunca repetir a chave. Só falhas contam.
 */
export const limiteLoginPorIp = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.RATE_LIMIT_LOGIN_IP_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => req.ip,
  handler: resposta(
    'LIMITE_LOGIN_EXCEDIDO',
    'Muitas tentativas de login. Tente novamente em alguns minutos.',
  ),
});

/** Renovação de sessão é anônima (o token vai no corpo): limita por IP. */
export const limiteRefresh = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.RATE_LIMIT_REFRESH_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.ip,
  handler: resposta('LIMITE_EXCEDIDO', 'Muitas requisições. Aguarde um instante.'),
});

/** Cada análise de foto é uma chamada PAGA à OpenAI: teto por usuário. */
export const limiteIA = rateLimit({
  windowMs: 60 * 1000,
  max: env.RATE_LIMIT_IA_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.principal?.sub ?? req.ip,
  handler: resposta('LIMITE_IA_EXCEDIDO', 'Muitas análises de foto seguidas. Aguarde um instante.'),
});

/** Uploads gastam memória e disco: teto por usuário, mais folgado que o da IA. */
export const limiteUpload = rateLimit({
  windowMs: 60 * 1000,
  max: env.RATE_LIMIT_UPLOAD_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.principal?.sub ?? req.ip,
  handler: resposta('LIMITE_UPLOAD_EXCEDIDO', 'Muitos envios de arquivo seguidos. Aguarde um instante.'),
});

export const limiteExport = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.principal?.sub ?? req.ip,
  handler: resposta('LIMITE_EXPORT_EXCEDIDO', 'Aguarde antes de gerar outra exportação.'),
});

export default {
  limitePadrao, limiteLogin, limiteLoginPorIp, limiteRefresh, limiteIA, limiteUpload, limiteScans, limiteExport,
};
