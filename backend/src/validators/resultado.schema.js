import { z } from 'zod';
import { idSchema, paginacaoSchema, TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE } from './comum.schema.js';
import { CLASSIFICACAO } from '../services/calculo/classificador.js';
import { ORDENACOES_VALIDAS } from '../repositories/resultado.repository.js';
import { excedeQuantidade } from '../utils/limitesNumericos.js';

/** Contratos de entrada da apuração, divergências e movimentações. */

const listaDeTexto = (valores) =>
  z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => {
      if (v === undefined) return undefined;
      const lista = Array.isArray(v) ? v : String(v).split(',');
      return lista.map((x) => x.trim()).filter(Boolean);
    })
    .refine(
      (lista) => lista === undefined || lista.every((x) => valores.includes(x)),
      { message: `Valores aceitos: ${valores.join(', ')}` },
    );

export const listarResultadoSchema = paginacaoSchema.extend({
  q: z.string().trim().max(120).optional(),
  classificacao: listaDeTexto(Object.values(CLASSIFICACAO)),
  criticidade: z.string().trim().max(20).optional(),
  // Categoria do produto (`produtos.categoria`); `__SEM_CATEGORIA__` pede os que não têm.
  categoria: z.string().trim().max(100).optional(),
  status_tratativa: z
    .enum(['NAO_APLICAVEL', 'PENDENTE', 'JUSTIFICADA', 'APROVADA', 'REPROVADA'])
    .optional(),
  consenso: z.enum(['UNANIME', 'MAIORIA', 'SEM_CONSENSO']).optional(),
  exige_justificativa: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === true || v === 'true')),
  // Itens que exigem justificativa e ainda não têm nenhuma pendente de
  // avaliação nem aprovada: o que falta a loja justificar.
  falta_justificar: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === true || v === 'true')),
  requer_validacao: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === true || v === 'true')),
  ordenar: z.enum(ORDENACOES_VALIDAS).optional(),
});

/**
 * Recontagem sob demanda.
 *
 * `itens` vazio significa "tudo que o cálculo marcou". A lista explícita é o
 * caminho para o gestor mandar reconferir um produto que o critério automático
 * não pegou (RN-19).
 */
export const recontagemSchema = z.object({
  itens: z.array(idSchema).max(50_000).optional(),
  motivo: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).min(5, 'Descreva o motivo da recontagem').optional(),
  observacao: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
  // Setores atribuídos: setor(es) escolhido(s) pelo Gestor para a SKU que não
  // foi bipada em setor nenhum. Sem escolha, ela vai para todos os setores.
  destinos: z.array(z.object({
    produto_id: idSchema,
    area_ids: z.array(idSchema).min(1).max(50),
  })).max(50_000).optional(),
});

/**
 * Número vindo do JSON: aceita número ou texto numérico. `z.coerce.number()`
 * não serve — converte `null`, `""`, `[]` e `false` em 0 e `true` em 1, e a
 * quantidade de um SKU passaria a valer o que o cliente nunca informou.
 */
const numeroDaQuantidade = (esquema) => z.preprocess(
  (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v),
  esquema,
);

/**
 * Recontagem por edição (03/11/2026): a quantidade que vale para o SKU. Zero
 * é válido (o produto não está na loja); fração, só até 4 casas, como no banco.
 */
export const ajusteQuantidadeSchema = z.object({
  // Alternativa a `setores` (24/11/2026): só o total que vale para o SKU, sem dizer onde foi achado.
  // É o que a tela de Divergências manda; a de Mapeamento continua mandando os setores.
  quantidade: numeroDaQuantidade(
    z.number({ invalid_type_error: 'Informe a quantidade como número' })
      .min(0, 'A quantidade não pode ser negativa')
      .max(99_999_999, 'Quantidade alta demais')
      .refine((v) => Math.abs(Math.round(v * 10_000) - v * 10_000) < 1e-6, 'Use no máximo 4 casas decimais'),
  ).optional(),
  // Onde a recontagem encontrou o produto: uma linha por setor (um dos setores contados na
  // contagem normal; conferido no serviço, que conhece a auditoria). A quantidade final do
  // SKU é a soma. Lista vazia = não encontrado em nenhum setor (zero).
  setores: z.array(z.object({
    area_id: idSchema,
    quantidade: numeroDaQuantidade(
      z.number({ invalid_type_error: 'Informe a quantidade como número' })
        .gt(0, 'Informe uma quantidade maior que zero')
        .max(99_999_999, 'Quantidade alta demais')
        // Tolerância em vez de `Number.isInteger(v * 1e4)`: 1.1 * 1e4 dá 11000.000000000002.
        .refine((v) => Math.abs(Math.round(v * 10_000) - v * 10_000) < 1e-6, 'Use no máximo 4 casas decimais'),
    ),
  })).max(100).optional(),
  motivo: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
}).refine((d) => (d.quantidade === undefined) !== (d.setores === undefined), {
  message: 'Informe a quantidade total OU os setores, não os dois.',
  path: ['quantidade'],
});

export const movimentacaoSchema = z.object({
  produto_id: idSchema,
  tipo: z.enum(['ENTRADA', 'SAIDA']),
  origem: z.enum(['MANUAL', 'ERP', 'NF']).optional(),
  // String, e não number: a quantidade vai para uma coluna NUMERIC e passar
  // por float aqui reintroduziria o risco R-04 na porta de entrada.
  quantidade: z
    .union([z.string(), z.number()])
    .transform((v) => String(v))
    .refine((v) => /^\d+(\.\d{1,4})?$/.test(v), 'Quantidade inválida')
    .refine((v) => Number(v) > 0, 'A quantidade precisa ser maior que zero')
    .refine((v) => !excedeQuantidade(v), 'Quantidade alta demais'),
  documento: z.string().trim().max(60).optional(),
  ocorrido_em: z.string().datetime({ offset: true }),
  observacao: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
});

export const considerarMovimentacaoSchema = z.object({
  considerada: z.boolean(),
});

export const listarMovimentacoesSchema = z.object({
  produto_id: idSchema.optional(),
  apenas_consideradas: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((v) => v === true || v === 'true'),
});

export default {
  listarResultadoSchema,
  recontagemSchema,
  ajusteQuantidadeSchema,
  movimentacaoSchema,
  considerarMovimentacaoSchema,
  listarMovimentacoesSchema,
};
