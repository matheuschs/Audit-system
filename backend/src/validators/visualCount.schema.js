import { z } from 'zod';
import { idSchema } from './comum.schema.js';

/**
 * Contratos de entrada da contagem visual por IA (docs/10-contagem-visual-ia.md).
 *
 * Os três corpos chegam como campos de texto de um multipart/form-data (a
 * imagem vai em `req.file`, tratada por `receberFotoContagem` antes de
 * chegar aqui) — por isso `quantidade`/`tentativa` aceitam string numérica,
 * como o resto do multipart no projeto (ver `finalizarContagemSchema`).
 */

const numeroDeCampoTexto = (min, max) =>
  z.union([z.number(), z.string().regex(/^\d+$/)])
    .transform((v) => Number(v))
    .pipe(z.number().int().min(min).max(max));

export const analisarFotoSchema = z.object({
  codigo_produto: z.string().trim().min(1, 'Código do produto vazio').max(60),
  area_id: idSchema.optional(),
  contagem_id: idSchema.optional(),
  // Gerado no dispositivo antes do envio (regra 59) — idempotência de
  // captura, mesmo papel do client_uuid do scan.
  capture_uuid: z.string().uuid('capture_uuid precisa ser um UUID'),
  // Não existe mais campo `tentativa` de entrada: o servidor calcula a
  // tentativa a partir do histórico real (VisualCountingService.analisar),
  // nunca confiando num contador que o cliente pode perder num F5.
});

export const confirmarFotoSchema = z.object({
  // Teto ABSOLUTO, igual ao CHECK da coluna — não é o limite de negócio.
  // Este schema é estático (montado no import) e não tem como conhecer o
  // `visual_count.max_itens_por_foto` congelado naquela auditoria, que varia
  // por loja. Quem aplica o limite real é o VisualCountingService, com a
  // mensagem dizendo o número vigente; aqui só barramos o absurdo.
  confirmed_quantity: numeroDeCampoTexto(0, 100),
});

export const finalizarSkuVisualSchema = z.object({
  codigo_produto: z.string().trim().min(1, 'Código do produto vazio').max(60),
  area_id: idSchema,
  contagem_id: idSchema,
  quantidade_total: numeroDeCampoTexto(1, 1_000_000),
  dispositivo_id: z.string().trim().max(64).optional(),
});

export const acumuladoSkuVisualSchema = z.object({
  codigo_produto: z.string().trim().min(1, 'Código do produto vazio').max(60),
  area_id: idSchema,
  contagem_id: idSchema,
});

export default {
  analisarFotoSchema,
  confirmarFotoSchema,
  finalizarSkuVisualSchema,
  acumuladoSkuVisualSchema,
};
