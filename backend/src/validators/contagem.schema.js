import { z } from 'zod';
import { idSchema, paginacaoSchema, TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE } from './comum.schema.js';

/**
 * Contratos de entrada da contagem.
 *
 * O lote de bipagens é o corpo mais crítico da API: chega de um dispositivo
 * que pode estar com relógio errado, com versão antiga do aplicativo ou com
 * dados guardados desde ontem. Validar aqui, com limites explícitos, evita
 * que qualquer uma dessas situações vire uma linha estranha no banco.
 */

const TIPOS_ENTRADA = ['SCANNER', 'MANUAL', 'CAMERA'];

/** Quantidade de uma leitura: positiva e com no máximo 4 casas, como a coluna. */
const quantidadeLeituraSchema = z
  .number()
  .positive('A quantidade da leitura precisa ser maior que zero')
  .max(1_000_000, 'Quantidade implausível para uma única leitura')
  // NUMERIC(18,4): o que tem mais de 4 casas arredondaria para 0 ou perderia
  // precisão no banco. Compara o valor com ele mesmo arredondado a 4 casas (toFixed, exato em
  // decimal) e só perdoa o ruído de ponto flutuante (~1e-16 relativo, ex.: 0.1 + 0.2); a menor
  // sobra real de casas é 1e-5, muito acima da tolerância de 1e-12 relativa.
  .refine(
    (v) => Math.abs(v - Number(v.toFixed(4))) <= 1e-12 * Math.max(1, Math.abs(v)),
    'A quantidade aceita no máximo 4 casas decimais',
  )
  .refine((v) => Number.isFinite(v), 'Quantidade inválida');

export const scanSchema = z.object({
  // Gerado no dispositivo antes de qualquer rede — é a chave da idempotência
  // (RN-09). Sem ele, o reenvio de um lote duplicaria a contagem.
  client_uuid: z.string().uuid('client_uuid precisa ser um UUID'),
  codigo_lido: z.string().trim().min(1, 'Código vazio').max(60),
  quantidade: quantidadeLeituraSchema.default(1),
  tipo_entrada: z.enum(TIPOS_ENTRADA).default('SCANNER'),
  // Relógio do aparelho: guardado como informação, nunca usado para ordenar
  // os fatos — quem ordena é `registrado_em`, do servidor.
  lido_em: z.string().datetime({ offset: true }),
});

export const loteScansSchema = z.object({
  contagem_id: idSchema.optional(),
  area_id: idSchema.optional(),
  dispositivo_id: z.string().trim().max(64).optional(),
  dispositivo_info: z
    .object({
      ua: z.string().max(300).optional(),
      plataforma: z.string().max(60).optional(),
      modelo: z.string().max(60).optional(),
    })
    .partial()
    .optional(),
  scans: z
    .array(scanSchema)
    .min(1, 'O lote precisa conter ao menos uma leitura')
    .max(500, 'O lote não pode passar de 500 leituras'),
});

/**
 * Leituras que o servidor recusou em definitivo e o aparelho devolve para o gestor decidir (RN-70).
 * O usuário vem do token, nunca do corpo.
 */
export const leituraRecusadaSchema = z.object({
  client_uuid: z.string().uuid('client_uuid precisa ser um UUID'),
  codigo_lido: z.string().trim().min(1, 'Código vazio').max(60),
  quantidade: quantidadeLeituraSchema.default(1),
  tipo_entrada: z.enum(TIPOS_ENTRADA).default('SCANNER'),
  lido_em: z.string().datetime({ offset: true }),
  area_id: idSchema.optional(),
  area_nome: z.string().trim().max(160).optional(),
  motivo_recusa: z.string().trim().min(1).max(40),
  mensagem_recusa: z.string().trim().max(500).optional(),
});

export const loteLeiturasRecusadasSchema = z.object({
  dispositivo_id: z.string().trim().max(64).optional(),
  leituras: z.array(leituraRecusadaSchema).min(1).max(500, 'O lote não pode passar de 500 leituras'),
});

export const listarLeiturasRecusadasSchema = z.object({
  estado: z.enum(['ABERTA', 'RESOLVIDA', 'DESCARTADA']).optional(),
});

export const vincularLeituraRecusadaSchema = z.object({ area_id: idSchema });

export const descartarLeituraRecusadaSchema = z.object({
  motivo: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).min(10, 'Informe o motivo do descarte (mínimo de 10 caracteres)'),
});

export const estornoSchema = z.object({
  scan_id: idSchema,
  // Opcional desde 30/11/2026: ninguém precisa justificar um estorno.
  motivo: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
  dispositivo_id: z.string().trim().max(64).optional(),
});

/**
 * "Apagar histórico" de um setor. Sem `usuario_id` nem `todos`, apaga as
 * leituras de quem pede; o resto exige quem responde pela contagem.
 */
export const estornoLoteSchema = z.object({
  area_id: idSchema,
  usuario_id: idSchema.optional(),
  todos: z.boolean().default(false),
  motivo: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
  dispositivo_id: z.string().trim().max(64).optional(),
});

/** `?area_id=` no painel da contagem: as últimas leituras passam a ser as do setor. */
export const painelContagemSchema = z.object({
  area_id: idSchema.optional(),
});

export const vincularPendenciaSchema = z.object({
  produto_id: idSchema,
  // Resolver o mesmo código uma vez, não trinta: quando o gestor reconhece a
  // etiqueta, a decisão vale para todas as leituras daquele código.
  aplicar_a_todos_do_codigo: z.boolean().default(true),
});

export const descartarPendenciaSchema = z.object({
  motivo: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
  aplicar_a_todos_do_codigo: z.boolean().default(true),
});

export const pausarContagemSchema = z.object({
  observacao: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
});

export const finalizarContagemSchema = z.object({
  // O servidor não tem como saber o que ainda está na fila do aparelho.
  // O cliente informa, e o encerramento é bloqueado se houver algo (RN-14).
  scans_pendentes_no_dispositivo: z
    .union([z.number().int().min(0), z.string().regex(/^\d+$/)])
    .optional()
    .transform((v) => (v === undefined ? 0 : Number(v))),
  // Setores atribuídos: o Gestor confirmou finalizar com setor aberto — os
  // abertos fecham como estão e isso fica na trilha. Sem a confirmação, setor
  // aberto continua bloqueando (AREAS_PENDENTES).
  fechar_setores_abertos: z.boolean().optional(),
});

export const listarItensContagemSchema = paginacaoSchema.extend({
  q: z.string().trim().max(80).optional(),
  area_id: idSchema.optional(),
  apenas_meus: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((v) => v === true || v === 'true'),
});

/**
 * Catálogo offline — paginação própria, muito maior que a das telas.
 *
 * A `paginacaoSchema` padrão devolve 50 itens por página, o que faz sentido
 * numa tabela que alguém lê. Aqui é um download de dezenas de milhares de
 * produtos para o aparelho: com 50 por vez, seriam mil requisições sobre a
 * rede de uma loja. Mil páginas de 1.000 viram cinquenta.
 */
export const catalogoSchema = z.object({
  cursor: z.string().optional(),
  desde: z.string().trim().max(120).optional(),
  limit: z
    .union([z.string().regex(/^\d+$/), z.number()])
    .optional()
    .transform((v) => (v === undefined ? 1000 : Math.min(Number(v), 1000))),
});

export const buscaCatalogoSchema = z.object({
  q: z.string().trim().min(2, 'Informe ao menos dois caracteres').max(80),
});

export default {
  scanSchema,
  loteScansSchema,
  estornoSchema,
  vincularPendenciaSchema,
  descartarPendenciaSchema,
  loteLeiturasRecusadasSchema,
  pausarContagemSchema,
  finalizarContagemSchema,
  listarItensContagemSchema,
  catalogoSchema,
  buscaCatalogoSchema,
};
