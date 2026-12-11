import { z } from 'zod';
import { ESCOPO, PERFIS } from '../config/constants.js';
import { idSchema } from './comum.schema.js';

/** Mapeamento: chave = índice da coluna no arquivo (como string) → campo do sistema. */
const mapeamentoSchema = z.record(z.string(), z.string()).optional();

export const analisarImportacaoUsuariosSchema = z.object({
  mapeamento: mapeamentoSchema,
});

const linhaRevisaoSchema = z.object({
  linha_numero: z.number().int().positive(),
  nome: z.string().trim().max(150).optional(),
  email: z.string().trim().max(180).optional(),
  matricula: z.string().trim().max(30).optional().nullable(),
  telefone_original: z.string().trim().max(20).optional().nullable(),
  cargo: z.string().trim().max(150).optional().nullable(),
  perfil: z.enum(Object.values(PERFIS)).optional().nullable(),
  perfil_editado: z.enum(Object.values(PERFIS)).optional().nullable(),
  regional_original: z.string().trim().max(100).optional().nullable(),
  unidade_original: z.string().trim().max(150).optional().nullable(),
  escopo_tipo_editado: z.enum(Object.values(ESCOPO)).optional().nullable(),
  escopo_id_editado: idSchema.optional().nullable(),
  ativo: z.boolean().optional(),
  selecionada: z.boolean().optional().default(true),
});

export const validarImportacaoUsuariosSchema = z.object({
  linhas: z.array(linhaRevisaoSchema).min(1).max(5000),
});

export const confirmarImportacaoUsuariosSchema = z.object({
  linhas: z.array(linhaRevisaoSchema).min(1).max(5000),
  // Números de linha cujo perfil privilegiado (ADMIN) o Administrador
  // confirmou explicitamente na tela de revisão (seção 19/63 do pedido).
  privilegiados_confirmados: z.array(z.number().int().positive()).optional().default([]),
});

export default {
  analisarImportacaoUsuariosSchema,
  validarImportacaoUsuariosSchema,
  confirmarImportacaoUsuariosSchema,
};
