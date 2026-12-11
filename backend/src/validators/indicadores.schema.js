import { z } from 'zod';
import { idSchema, dataISOSchema as dataISO } from './comum.schema.js';

/** Filtros do painel executivo — dashboard, rankings e distribuições (Fase 6). */

const limite = z.coerce.number().int().min(1).max(100).optional();

const filtrosRede = {
  periodo_inicio: dataISO.optional(),
  periodo_fim: dataISO.optional(),
  regional_id: idSchema.optional(),
  marca_id: idSchema.optional(),
  uf: z.string().trim().length(2).optional(),
  loja_id: idSchema.optional(),
};

export const dashboardExecutivoSchema = z.object({ ...filtrosRede });

export const rankingLojasSchema = z.object({
  ...filtrosRede,
  // `conformidade_asc`/`_desc`: pela acuracidade de SKU (a "conformidade" da
  // tela de Indicadores), pior e melhor primeiro. `acuracidade` continua
  // ordenando pela financeira, como antes — a tela de ranking depende disso.
  ordenar: z.enum(['acuracidade', 'perda', 'conformidade_asc', 'conformidade_desc']).optional(),
  limit: limite,
});

export const rankingProdutosSchema = z.object({
  ...filtrosRede,
  tipo: z.enum(['perda', 'falta', 'sobra', 'reincidencia', 'risco']).optional(),
  limit: limite,
});

export const evolucaoLojaSchema = z.object({
  periodo_inicio: dataISO.optional(),
  periodo_fim: dataISO.optional(),
  // A evolução parte desta auditoria finalizada (ela e as seguintes da mesma loja).
  auditoria_inicial_id: idSchema.optional(),
});

/**
 * Histórico de conformidade por loja.
 *
 * Não há filtro de status: por RN-31 só auditoria FINALIZADA tem indicador
 * congelado, então um select de status teria um único valor útil. O recorte
 * de período é por ANO (e não por data) porque a agregação é anual — pedir
 * dia/mês sugeriria uma granularidade que a resposta não tem.
 *
 * Os campos vivem num objeto solto, e não num schema pronto, porque a versão
 * de exportação precisa ACRESCENTAR `formato`: `.refine()` devolve um
 * ZodEffects, que não aceita `.extend()`. Montar os dois a partir da mesma
 * base mantém uma definição só dos filtros.
 */
const ano = z.coerce.number().int().min(2000).max(2100);

const filtrosHistorico = {
  ano_inicio: ano.optional(),
  ano_fim: ano.optional(),
  categoria: z.string().trim().min(1).max(80).optional(),
  tipo: z.enum(['GERAL', 'PARCIAL', 'CICLICA', 'DIRIGIDA']).optional(),
};

/** Ano invertido devolveria série vazia sem explicar por quê. */
const anoCoerente = (d) => !d.ano_inicio || !d.ano_fim || d.ano_inicio <= d.ano_fim;
const mensagemAno = {
  message: 'O ano inicial não pode ser posterior ao final',
  path: ['ano_inicio'],
};

export const historicoConformidadeSchema = z
  .object(filtrosHistorico)
  .refine(anoCoerente, mensagemAno);

export const exportarHistoricoSchema = z
  .object({ ...filtrosHistorico, formato: z.enum(['csv', 'xlsx', 'pdf']).default('csv') })
  .refine(anoCoerente, mensagemAno);

export default {
  dashboardExecutivoSchema,
  rankingLojasSchema,
  rankingProdutosSchema,
  evolucaoLojaSchema,
  historicoConformidadeSchema,
  exportarHistoricoSchema,
};
