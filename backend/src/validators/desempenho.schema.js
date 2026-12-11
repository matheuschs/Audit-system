import { z } from 'zod';
import { PERIODOS_PADRAO } from '../services/calculo/periodo.js';
import { METRICAS_META, PERIODO_META } from '../services/calculo/metas.js';
import { idSchema, dataISOSchema as dataISO, TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE } from './comum.schema.js';

/**
 * Filtro de período (seção 4). `de`/`ate` só são exigidos quando o tipo é
 * `personalizado` — o `.refine()` abaixo, não o schema de campo, garante
 * isso, porque os dois campos precisam ser opcionais nos outros sete tipos.
 *
 * Deliberadamente NÃO existe `auditor_id` neste schema. A seção 33 pede para
 * nunca aceitar esse parâmetro do cliente para o próprio dashboard — omiti-lo
 * do schema faz o Zod rejeitar automaticamente qualquer tentativa (campos
 * fora do schema são descartados por `validate`, nunca chegam ao service).
 */

export const meuResumoSchema = z
  .object({
    periodo: z.enum(PERIODOS_PADRAO).default('30d'),
    de: dataISO.optional(),
    ate: dataISO.optional(),
  })
  .refine(
    (v) => v.periodo !== 'personalizado' || (v.de && v.ate),
    { message: 'Período personalizado exige "de" e "ate".', path: ['de'] },
  );

/**
 * Definir meta (seção 24). `usuario_id` aqui é legítimo — ao contrário de
 * `meuResumoSchema`, esta rota é do GESTOR agindo sobre outra pessoa, não do
 * auditor lendo a si mesmo, e a permissão `desempenho.meta_gerenciar` (não
 * `desempenho.visualizar`) é quem autoriza isso.
 */
export const definirMetaSchema = z.object({
  usuario_id: idSchema,
  metrica: z.enum(METRICAS_META),
  alvo: z.coerce.number().positive(),
  periodo: z.enum(Object.values(PERIODO_META)).default('MENSAL'),
  vigencia_inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use o formato AAAA-MM-DD').optional(),
  observacao: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
});

/** Feedback (seção 26). `auditor_id` é quem recebe — quem registra é `req.principal`. */
export const registrarFeedbackSchema = z.object({
  auditor_id: idSchema,
  auditoria_id: idSchema.optional(),
  tipo: z.enum(['QUALIDADE', 'PRODUTIVIDADE', 'PRAZO', 'RECONHECIMENTO', 'GERAL']),
  conteudo: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).min(10),
});

/** `:auditorId` da rota de perfil individual (Fase 7, seção 32). */
export const paramsAuditorSchema = z.object({ auditorId: idSchema });

/** `:gestorId` da navegação organizacional (Diretoria/Admin — correção de hierarquia de acesso). */
export const paramsGestorSchema = z.object({ gestorId: idSchema });

/** `:gestorId/:tipo/:equipeId` — uma equipe (regional ou loja) de um gestor específico. */
export const paramsEquipeSchema = z.object({
  gestorId: idSchema,
  tipo: z.enum(['GESTOR', 'REGIONAL', 'LOJA']),
  equipeId: idSchema,
});

/** `:usuarioId` + período e paginação da atividade de uma pessoa (aba Equipes). */
export const paramsUsuarioSchema = z.object({ usuarioId: idSchema });
export const atividadeSchema = z
  .object({
    periodo: z.enum(PERIODOS_PADRAO).default('30d'),
    de: dataISO.optional(),
    ate: dataISO.optional(),
    cursor: z.string().max(200).optional(),
    limite: z.coerce.number().int().min(1).max(100).default(30),
  })
  .refine(
    (v) => v.periodo !== 'personalizado' || (v.de && v.ate),
    { message: 'Período personalizado exige "de" e "ate".', path: ['de'] },
  );

/** Lista de erros de contagem da pessoa: período, filtro por tipo e paginação por deslocamento. */
export const errosDaPessoaSchema = z
  .object({
    periodo: z.enum(PERIODOS_PADRAO).default('30d'),
    de: dataISO.optional(),
    ate: dataISO.optional(),
    tipo: z.enum(['estorno', 'nao', 'ajuste']).optional(),
    deslocamento: z.coerce.number().int().min(0).default(0),
    limite: z.coerce.number().int().min(1).max(100).default(30),
  })
  .refine(
    (v) => v.periodo !== 'personalizado' || (v.de && v.ate),
    { message: 'Período personalizado exige "de" e "ate".', path: ['de'] },
  );

export default {
  paramsUsuarioSchema, atividadeSchema, errosDaPessoaSchema,
  meuResumoSchema, definirMetaSchema, registrarFeedbackSchema, paramsAuditorSchema,
  paramsGestorSchema, paramsEquipeSchema,
};
