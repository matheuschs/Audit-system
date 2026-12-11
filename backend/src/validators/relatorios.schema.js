import { z } from 'zod';
import { idSchema } from './comum.schema.js';

/** Relatório final e exportações (Fase 6/8+, seção 39). */

const dataISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use o formato AAAA-MM-DD');
const formato = z.enum(['xlsx', 'csv', 'pdf']);

export const exportarRelatorioSchema = z.object({ formato });

export const exportarDivergenciasSchema = z.object({
  formato,
  periodo_inicio: dataISO.optional(),
  periodo_fim: dataISO.optional(),
  regional_id: idSchema.optional(),
  marca_id: idSchema.optional(),
  uf: z.string().trim().length(2).optional(),
});

export default { exportarRelatorioSchema, exportarDivergenciasSchema };
