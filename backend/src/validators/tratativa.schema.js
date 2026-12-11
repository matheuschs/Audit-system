import { z } from 'zod';
import { idSchema, TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE } from './comum.schema.js';
import { excedeQuantidade } from '../utils/limitesNumericos.js';

export const listarEvidenciasSchema = z.object({
  item_resultado_id: idSchema.optional(),
  escopo: z.enum(['AUDITORIA', 'ITEM', 'JUSTIFICATIVA']).optional(),
});

/** Contratos de entrada da tratativa, aprovação e reabertura (Fase 5). */

export const justificativaSchema = z.object({
  motivo_id: idSchema,
  observacao: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
  // String, não number: alimenta uma coluna NUMERIC, e passar por float aqui
  // reintroduziria o risco R-04 na porta de entrada — a mesma razão de
  // `movimentacaoSchema.quantidade` em resultado.schema.js.
  quantidade_justificada: z
    .union([z.string(), z.number()])
    .transform((v) => String(v))
    .refine((v) => /^\d+(\.\d{1,4})?$/.test(v), 'Quantidade inválida')
    .refine((v) => !excedeQuantidade(v), 'Quantidade alta demais')
    .optional(),
});

/** Justificar vários itens com o mesmo motivo. Máximo por chamada: a tela envia em blocos. */
export const justificarLoteSchema = z.object({
  produto_ids: z.array(idSchema).min(1, 'Escolha ao menos um item').max(200, 'No máximo 200 itens por chamada'),
  motivo_id: idSchema,
  observacao: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
});

export const editarJustificativaSchema = justificativaSchema.partial().refine(
  (d) => Object.keys(d).length > 0,
  { message: 'Informe ao menos um campo' },
);

export const avaliarJustificativaSchema = z
  .object({
    decisao: z.enum(['APROVADA', 'REPROVADA']),
    parecer: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
  })
  .refine(
    (d) => d.decisao !== 'REPROVADA' || (d.parecer ?? '').length >= 5,
    { message: 'Descreva o motivo da reprovação (ao menos 5 caracteres)', path: ['parecer'] },
  );

export const avaliarLoteSchema = z
  .object({
    ids: z.array(z.union([z.string(), z.number()])).min(1, 'Escolha ao menos uma justificativa').max(200),
    decisao: z.enum(['APROVADA', 'REPROVADA']),
    parecer: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
  })
  .refine(
    (d) => d.decisao !== 'REPROVADA' || (d.parecer ?? '').length >= 5,
    { message: 'Descreva o motivo da reprovação (ao menos 5 caracteres)', path: ['parecer'] },
  );

export const evidenciaSchema = z.object({
  descricao: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
});

export const excluirEvidenciaSchema = z.object({
  motivo: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).min(5, 'Descreva o motivo da exclusão'),
});

export const validarItemSchema = z.object({
  observacao: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
});

export const aprovacaoSchema = z.object({
  etapa: z.enum(['ANALISE', 'GESTOR', 'DIRETORIA']),
  decisao: z.enum(['APROVADA', 'REPROVADA', 'DEVOLVIDA']),
  // O tamanho mínimo exato (quando exigido) depende de parâmetro congelado
  // na auditoria — variável em tempo de execução, então a checagem fica no
  // service, não aqui. O schema só garante um texto plausível quando existe.
  observacao: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
  // Opcional no schema (APROVADA nunca leva motivo) — a UI da T32 torna a
  // escolha obrigatória para DEVOLVIDA/REPROVADA, mas quem chama a API
  // direto não é bloqueado aqui: o service decide se exige, porque só ele
  // sabe a decisão neste ponto (o refine abaixo não vê `motivo_id` sozinho).
  motivo_id: idSchema.optional(),
});

/**
 * `justificativa` é opcional e sem mínimo de caracteres — ver o comentário
 * em `analiseService.encaminharParaAprovacao` sobre por que não é
 * `motivo_cancelamento` (irreversível) nem `reaberturaSchema` (mínimo 20).
 */
export const encaminharAprovacaoSchema = z.object({
  justificativa: z.string().trim().optional(),
});

export const reaberturaSchema = z.object({
  // O mínimo de 20 caracteres também é reforçado pela máquina de estados
  // (RN-33); validar aqui só devolve um 400 amigável em vez de abrir e
  // desfazer uma transação para dizer a mesma coisa.
  motivo: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).min(20, 'Descreva o motivo com pelo menos 20 caracteres'),
});

export default {
  justificativaSchema,
  justificarLoteSchema,
  editarJustificativaSchema,
  avaliarJustificativaSchema,
  avaliarLoteSchema,
  evidenciaSchema,
  excluirEvidenciaSchema,
  listarEvidenciasSchema,
  validarItemSchema,
  aprovacaoSchema,
  encaminharAprovacaoSchema,
  reaberturaSchema,
};
