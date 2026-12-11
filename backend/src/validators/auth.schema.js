import { z } from 'zod';
import { emailSchema, senhaSchema } from './comum.schema.js';

export const loginSchema = z.object({
  email: emailSchema,
  // No login não aplicamos a política de senha: validar formato aqui só
  // informaria a um atacante qual formato o sistema espera.
  senha: z.string().min(1, 'Informe a senha').max(128),
});

export const refreshSchema = z.object({
  refresh_token: z.string().min(20, 'Token de renovação inválido'),
});

export const logoutSchema = z.object({
  refresh_token: z.string().min(20).optional(),
});

export const trocarSenhaSchema = z
  .object({
    senha_atual: z.string().min(1, 'Informe a senha atual'),
    senha_nova: senhaSchema,
  })
  .refine((d) => d.senha_atual !== d.senha_nova, {
    message: 'A nova senha precisa ser diferente da atual',
    path: ['senha_nova'],
  });
