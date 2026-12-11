import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import pinoHttp from 'pino-http';

import env from './config/env.js';
import logger from './config/logger.js';
import requestContext from './middlewares/requestContext.js';
import errorHandler from './middlewares/errorHandler.js';
import notFound from './middlewares/notFound.js';
import healthRoutes from './routes/health.routes.js';
import apiRoutes from './routes/index.js';
import { registrarMensagensZod } from './errors/zodMensagens.js';

// Antes de qualquer schema ser usado: troca as mensagens de fábrica do zod
// (em inglês, escritas para quem programa) por texto de usuário final.
registrarMensagensZod();

export function criarApp() {
  const app = express();

  // Atrás do nginx (e, em produção, do proxy de borda): req.ip precisa refletir
  // o cliente real, não o proxy. Sem isso, o rate limit por IP e o audit_log
  // gravam sempre o mesmo endereço. Quantidade de hops em TRUST_PROXY_HOPS.
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGINS,
      credentials: true,
      exposedHeaders: ['x-request-id'],
    }),
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: false }));

  app.use(requestContext);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.contexto?.requestId,
      autoLogging: {
        ignore: (req) => req.url === '/health',
      },
    }),
  );

  app.use(healthRoutes);
  app.use('/api/v1', apiRoutes);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

export default criarApp;
