import { z } from 'zod';
import { ACAO_LOG, MODULOS_LOG } from '../config/constants.js';
import { idSchema, paginacaoSchema } from './comum.schema.js';

/** Filtros da trilha de auditoria do sistema. Só leitura — não há schema de escrita. */

const dataSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use o formato AAAA-MM-DD')
  .optional();

const moduloSchema = z.enum(MODULOS_LOG.map((m) => m.codigo)).optional();
const acaoSchema = z.enum(Object.values(ACAO_LOG)).optional();

const filtrosBase = {
  q: z.string().trim().min(1).max(120).optional(),
  modulo: moduloSchema,
  acao: acaoSchema,
  usuario_id: idSchema.optional(),
  auditoria_id: idSchema.optional(),
  // Recorte por registro específico: é como se chega em "tudo que já
  // aconteceu com esta loja" a partir de outra tela.
  entidade: z.string().trim().max(60).optional(),
  entidade_id: idSchema.optional(),
  de: dataSchema,
  ate: dataSchema,
};

/**
 * Período invertido devolve lista vazia sem explicação nenhuma — é um erro
 * de digitação comum o bastante para merecer a mensagem, não o silêncio.
 */
const periodoCoerente = (dados) => !dados.de || !dados.ate || dados.de <= dados.ate;
const mensagemPeriodo = {
  message: 'A data inicial não pode ser posterior à final',
  path: ['de'],
};

export const listarLogsSchema = paginacaoSchema.extend(filtrosBase).refine(periodoCoerente, mensagemPeriodo);

export const resumoLogsSchema = z.object(filtrosBase).refine(periodoCoerente, mensagemPeriodo);

export const exportarLogsSchema = z
  .object({ ...filtrosBase, formato: z.enum(['csv', 'xlsx']).default('csv') })
  .refine(periodoCoerente, mensagemPeriodo);

export default { listarLogsSchema, resumoLogsSchema, exportarLogsSchema };
