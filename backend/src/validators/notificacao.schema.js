import { z } from 'zod';

/** Contratos de entrada da central de notificações e das preferências. */

const ABAS = [
  'NAO_LIDAS', 'LIDAS', 'TODAS', 'CRITICAS',
  'AUDITORIAS', 'ESTOQUE', 'USUARIOS', 'SISTEMA',
];

/** Canais configuráveis. CENTRAL não entra: não é opt-out. */
const CANAIS = ['EMAIL', 'WHATSAPP', 'PUSH'];

export const listarNotificacoesSchema = z.object({
  aba: z.enum(ABAS).default('NAO_LIDAS'),
  limite: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const idNotificacaoSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const preferenciaCanalParamsSchema = z.object({
  canal: z.enum(CANAIS),
});

export const preferenciaEventoParamsSchema = z.object({
  // O código é validado contra o catálogo no service, que é quem sabe quais
  // existem; aqui só se garante o formato.
  tipo: z.string().min(1).max(48).regex(/^[A-Z_]+$/),
  canal: z.enum(CANAIS),
});

export const preferenciaBodySchema = z.object({
  habilitado: z.boolean(),
});

// --- Regras administrativas de envio ("Regras de envio") -------------------

const ALVO_TIPOS = ['PERFIL', 'USUARIO', 'PARTICIPANTE', 'RELACAO'];

export const criarRegraSchema = z.object({
  tipoCodigo: z.string().min(1).max(48).regex(/^[A-Z_]+$/),
  alvoTipo: z.enum(ALVO_TIPOS),
  alvoValor: z.string().min(1).max(64),
  canalPush: z.boolean().default(false),
  canalEmail: z.boolean().default(false),
  canalWhatsapp: z.boolean().default(false),
});

export const idRegraSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const atualizarRegraSchema = z.object({
  canalPush: z.boolean().optional(),
  canalEmail: z.boolean().optional(),
  canalWhatsapp: z.boolean().optional(),
});

export const testeEmailSchema = z.object({
  para: z.string().email(),
});

export const testeWhatsappSchema = z.object({
  numero: z.string().min(8).max(20),
});

export const listarEnviosSchema = z.object({
  tipo: z.string().min(1).max(48).regex(/^[A-Z_]+$/).optional(),
  limite: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  canal: z.enum(['PUSH', 'EMAIL', 'WHATSAPP']).optional(),
  status: z.enum(['PENDENTE', 'ENVIANDO', 'ENVIADA', 'FALHOU', 'DESCARTADA']).optional(),
  busca: z.string().trim().min(1).max(80).optional(),
  de: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const resumoEnviosSchema = z.object({
  de: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const idEnvioSchema = z.object({ id: z.coerce.number().int().positive() });

export default {
  listarNotificacoesSchema,
  idNotificacaoSchema,
  preferenciaCanalParamsSchema,
  preferenciaEventoParamsSchema,
  preferenciaBodySchema,
  criarRegraSchema,
  idRegraSchema,
  atualizarRegraSchema,
  testeEmailSchema,
  testeWhatsappSchema,
  listarEnviosSchema,
  resumoEnviosSchema,
  idEnvioSchema,
};
