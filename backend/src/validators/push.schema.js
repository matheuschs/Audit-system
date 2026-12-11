import { z } from 'zod';

import { endpointPushPermitido } from '../utils/pushEndpoint.js';

/** Contratos de entrada do push web (Fase 8+) — o formato que `PushManager.subscribe()` devolve. */

const endpointSchema = z
  .string()
  .url()
  .max(2048)
  .refine(endpointPushPermitido, 'Endpoint de push não reconhecido.');

export const inscricaoPushSchema = z.object({
  endpoint: endpointSchema,
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

export const cancelarPushSchema = z.object({
  endpoint: z.string().url(),
});

export default { inscricaoPushSchema, cancelarPushSchema };
