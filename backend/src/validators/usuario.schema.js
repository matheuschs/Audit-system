import { z } from 'zod';
import {
  booleanoOpcional,
  emailSchema,
  escopoTipoSchema,
  idSchema,
  paginacaoSchema,
  perfilSchema,
  senhaSchema,
} from './comum.schema.js';

export const criarUsuarioSchema = z.object({
  nome: z.string().trim().min(3, 'Informe o nome completo').max(150),
  email: emailSchema,
  senha: senhaSchema.optional(), // ausente ⇒ senha provisória gerada pelo sistema
  matricula: z.string().trim().max(30).optional(),
  telefone: z.string().trim().max(20).optional(),
  ativo: z.boolean().optional().default(true),
  perfis: z
    .array(
      z.object({
        perfil: perfilSchema,
        escopo_tipo: escopoTipoSchema.default('GLOBAL'),
        escopo_id: idSchema.optional(),
      }),
    )
    .optional()
    .default([]),
});

export const atualizarUsuarioSchema = z
  .object({
    nome: z.string().trim().min(3).max(150).optional(),
    email: emailSchema.optional(),
    matricula: z.string().trim().max(30).optional(),
    telefone: z.string().trim().max(20).optional(),
    ativo: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'Informe ao menos um campo' });

export const listarUsuariosSchema = paginacaoSchema.extend({
  q: z.string().trim().max(120).optional(),
  ativo: booleanoOpcional,
  perfil: perfilSchema.optional(),
});

export const vincularPerfilSchema = z
  .object({
    perfil: perfilSchema,
    escopo_tipo: escopoTipoSchema.default('GLOBAL'),
    escopo_id: idSchema.optional(),
  })
  // Espelha a CHECK constraint do banco: GLOBAL não tem alvo, os demais têm.
  .refine((d) => (d.escopo_tipo === 'GLOBAL') === (d.escopo_id === undefined), {
    message: 'Escopo GLOBAL não aceita escopo_id; REGIONAL e LOJA exigem escopo_id',
    path: ['escopo_id'],
  });

export const resetarSenhaSchema = z.object({
  senha: senhaSchema.optional(), // ausente ⇒ o sistema gera uma provisória
});
