import { z } from 'zod';

/** Contratos de entrada da integração ERP (seções 7/38). */

export const listarSincronizacoesErpSchema = z.object({
  tipo: z.enum(['SALDO', 'MOVIMENTACAO']).optional(),
});

export default { listarSincronizacoesErpSchema };
