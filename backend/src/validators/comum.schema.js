import { z } from 'zod';
import { ESCOPO, PERFIS } from '../config/constants.js';

/** Schemas reutilizados por vários recursos. */

/** Maior valor de uma coluna BIGINT do PostgreSQL: acima disso a consulta falha com 500. */
const BIGINT_MAX = 9223372036854775807n;

export const idSchema = z
  .union([
    z.string().refine((v) => /^\d+$/.test(v) && BigInt(v) <= BIGINT_MAX, 'ID inválido'),
    z.number().int().positive().max(Number.MAX_SAFE_INTEGER, 'ID inválido'),
  ])
  .transform((v) => String(v));

/**
 * Data AAAA-MM-DD que existe no calendário. Só o formato não basta: `2026-02-30`
 * passava e o PostgreSQL recusava com 500.
 */
/**
 * Teto dos textos livres de entrada (motivo, observação, descrição) —
 * o `20–2000 caracteres` documentado em docs/05-api.md. Uma definição só,
 * para nenhum campo ficar sem limite por esquecimento.
 */
export const TETO_TEXTO_LIVRE = 2000;
export const MENSAGEM_TETO_TEXTO_LIVRE = `Use no máximo ${TETO_TEXTO_LIVRE} caracteres`;

export const dataISOSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use o formato AAAA-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= '0001-01-01';
  }, 'Data inexistente');

export const paramsIdSchema = z.object({ id: idSchema });

/**
 * Política de senha.
 *
 * Comprimento pesa mais que variedade de símbolos, então o mínimo é 10 e não
 * exigimos caractere especial — regra que na prática empurra o usuário para
 * "Senha@123". Letra + dígito barra as senhas triviais sem esse efeito.
 */
export const senhaSchema = z
  .string()
  .min(10, 'A senha precisa ter ao menos 10 caracteres')
  .max(128, 'A senha é longa demais')
  .refine((s) => /[a-zA-Z]/.test(s), 'A senha precisa conter ao menos uma letra')
  .refine((s) => /\d/.test(s), 'A senha precisa conter ao menos um número');

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('E-mail inválido')
  .max(180);

export const perfilSchema = z.enum(Object.values(PERFIS));
export const escopoTipoSchema = z.enum(Object.values(ESCOPO));

export const paginacaoSchema = z.object({
  cursor: z.string().optional(),
  limit: z
    .union([z.string().regex(/^\d+$/), z.number()])
    .optional()
    .transform((v) => (v === undefined ? 50 : Math.min(Number(v), 200))),
});

export const booleanoOpcional = z
  .union([z.boolean(), z.enum(['true', 'false'])])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === true || v === 'true'));
