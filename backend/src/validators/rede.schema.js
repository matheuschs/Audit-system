import { z } from 'zod';
import { PERIODOS_PADRAO } from '../services/calculo/periodo.js';
import { STATUS } from '../services/auditoria/statusMachine.js';
import { idSchema, paginacaoSchema, dataISOSchema as dataISO } from './comum.schema.js';

/**
 * Filtros das telas de REDE — Central, Não Conformidades e a evolução da
 * conformidade nos Indicadores.
 *
 * Um arquivo só porque as três compartilham o mesmo recorte
 * (`services/calculo/recorte.js` faz a tradução para os nomes internos). Duas
 * definições do que é "período" ou "regional_id" acabariam divergindo na
 * primeira vez que alguém acrescentasse uma opção.
 *
 * Todos os campos RESTRINGEM — nenhum amplia. `loja_id`/`regional_id` entram
 * como mais uma condição do MESMO WHERE que já carrega o filtro de escopo
 * (RN-35), então pedir uma loja fora do próprio alcance não devolve dado
 * nenhum. Deliberadamente NÃO existe um campo de escopo ("ver como", "todas
 * as lojas"): seria a única forma de um filtro alargar visibilidade.
 */


const listaDeStatus = z
  .string()
  .optional()
  .transform((v) => (v ? v.split(',').map((s) => s.trim().toUpperCase()) : undefined))
  .refine(
    (lista) => !lista || lista.every((s) => Object.values(STATUS).includes(s)),
    'Status inválido',
  );

/** O recorte comum a todas as telas de rede. */
export const filtrosDeRede = {
  periodo: z.enum(PERIODOS_PADRAO).default('30d'),
  de: dataISO.optional(),
  ate: dataISO.optional(),
  regional_id: idSchema.optional(),
  loja_id: idSchema.optional(),
  marca_id: idSchema.optional(),
  uf: z.string().trim().length(2).optional(),
  auditor_id: idSchema.optional(),
  // "Risco" na linguagem executiva é a faixa de criticidade que a apuração já
  // congelou em cada item (RN-06). Não é uma classificação nova.
  criticidade: z.enum(['BAIXA', 'MEDIA', 'ALTA', 'CRITICA']).optional(),
};

const periodoCoerente = (v) => v.periodo !== 'personalizado' || (v.de && v.ate);
const mensagemPeriodo = {
  message: 'Período personalizado exige "de" e "ate".',
  path: ['de'],
};

/** Central — o recorte comum mais o status da auditoria (o funil é dela). */
export const panoramaCentralSchema = z
  .object({ ...filtrosDeRede, status: listaDeStatus })
  .refine(periodoCoerente, mensagemPeriodo);

/**
 * Evolução da conformidade da rede (Indicadores). A granularidade é derivada
 * do período no service, não pedida ao cliente — pedir "day" numa janela de
 * 12 meses devolveria 365 pontos ilegíveis.
 */
export const evolucaoConformidadeSchema = z
  .object(filtrosDeRede)
  .refine(periodoCoerente, mensagemPeriodo);

// ---------------------------------------------------------------------------
// Não conformidades
// ---------------------------------------------------------------------------

const filtrosNaoConformidade = {
  ...filtrosDeRede,
  // Alarga o universo padrão (auditoria FINALIZADA, número congelado pela
  // RN-31) para incluir o que ainda está em andamento. É o único filtro que
  // muda o UNIVERSO e não apenas o subconjunto — por isso vem explícito.
  status_auditoria: listaDeStatus,
  classificacao: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((s) => s.trim().toUpperCase()) : undefined))
    .refine(
      (lista) => !lista
        || lista.every((c) => ['FALTA', 'SOBRA', 'NAO_LOCALIZADO', 'INESPERADO'].includes(c)),
      'Classificação inválida',
    ),
  status_tratativa: z
    .enum(['NAO_APLICAVEL', 'PENDENTE', 'JUSTIFICADA', 'APROVADA', 'REPROVADA'])
    .optional(),
  q: z.string().trim().max(120).optional(),
};

export const panoramaNaoConformidadeSchema = z
  .object(filtrosNaoConformidade)
  .refine(periodoCoerente, mensagemPeriodo);

/** Cards de loja da aba Conformidade: só os filtros que fazem sentido para "uma linha por loja". */
export const lojasNaoConformidadeSchema = z.object({
  regional_id: idSchema.optional(),
  uf: z.string().trim().length(2).optional(),
  q: z.string().trim().max(120).optional(),
});

export const listarNaoConformidadeSchema = paginacaoSchema
  .extend({
    ...filtrosNaoConformidade,
    ordenar: z.enum(['impacto_desc', 'impacto_asc', 'criticidade_desc', 'recente']).optional(),
  })
  .refine(periodoCoerente, mensagemPeriodo);

export default {
  filtrosDeRede,
  panoramaCentralSchema,
  evolucaoConformidadeSchema,
  panoramaNaoConformidadeSchema,
  listarNaoConformidadeSchema,
  lojasNaoConformidadeSchema,
};