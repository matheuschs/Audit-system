import { z } from 'zod';
import { idSchema, paginacaoSchema, dataISOSchema as dataISO, TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE } from './comum.schema.js';
import { STATUS } from '../services/auditoria/statusMachine.js';
import { TAMANHO_MINIMO_MOTIVO } from '../services/auditoria/statusMachine.js';
import { ORDENACOES_LINHAS_VALIDAS } from '../repositories/importacao.repository.js';

// Nome de setor e de caixa: livre e sem limite de tamanho (24/11/2026).
const texto = (max) => (max ? z.string().trim().min(1).max(max) : z.string().trim().min(1));

// Horário previsto (Agenda de Auditorias, RN-42) — opcional, comparável como
// string porque é sempre zero-padded ('08:00' < '12:00').
const horaHHMM = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use o formato HH:MM');

// Categorias de produtos.categoria (RN — ver Q2 em docs/08-parametrizacoes.md):
// só a auditoria CICLICA usa este recorte, e precisa de ao menos uma.
const categoriasSchema = z.array(z.string().trim().min(1).max(100)).min(1).max(20);

const camposAuditoria = {
  loja_id: idSchema,
  tipo: z.enum(['GERAL', 'PARCIAL', 'CICLICA', 'DIRIGIDA']).optional(),
  categorias: categoriasSchema.optional(),
  descricao: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
  data_prevista: dataISO,
  hora_inicio_prevista: horaHHMM.nullable().optional(),
  hora_fim_prevista: horaHHMM.nullable().optional(),
  usa_areas: z.boolean().optional(),
  observacoes: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
};

// Só acusa incoerência quando as DUAS vêm no mesmo corpo — um PUT que só
// manda hora_fim_prevista é validado contra o valor já salvo pelo service
// (auditoriaService.atualizar), que é o único lugar que conhece os dois.
function validarHorario(dados, ctx) {
  if (
    dados.hora_inicio_prevista && dados.hora_fim_prevista
    && dados.hora_fim_prevista <= dados.hora_inicio_prevista
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['hora_fim_prevista'],
      message: 'O horário de término precisa ser depois do início.',
    });
  }
}

/**
 * Criação aceita a equipe de auditores junto (`auditores`: ids de usuário).
 * Com ao menos um, a auditoria já nasce AGENDADA — ver `auditoriaService.criar`.
 * Não entra em `camposAuditoria` porque o PUT não altera equipe (há rota própria).
 */
/** Linha do setor (opcional). Vazio vira `null` — "sem linha". */
const linhaSetor = z.string().trim().max(20).nullable().optional()
  .transform((v) => (v === undefined ? undefined : v || null));

/**
 * Rack do setor (só auditoria de loja VD). Número inteiro positivo, opcional;
 * vazio vira `null`. Que a loja seja VD é conferido no serviço, que conhece a loja.
 */
const rackSetor = z.preprocess(
  (v) => (v === '' ? null : v),
  z.coerce.number().int('O rack é um número inteiro.').min(1, 'O rack começa em 1.').max(9999).nullable().optional(),
);

/** Setor (coluna e linha, e rack na VD) ou caixa (só o número). Sem `tipo`, é setor. */
const tipoSetor = z.enum(['SETOR', 'CAIXA']).optional();

/**
 * Setor do cadastro (setores livres, 03/11/2026): o nome é a coluna, a linha
 * é opcional e os auditores são só sugestão (qualquer participante bipa em
 * qualquer setor). O código é gerado pelo servidor. Setores são opcionais no
 * cadastro: podem ser criados depois, na própria auditoria.
 */
const setorCadastroSchema = z.object({
  nome: texto(),
  tipo: tipoSetor,
  linha: linhaSetor,
  rack: rackSetor,
  // Opcional desde a migration 043: com setores livres, quem conta cada setor
  // passa a se definir na contagem. O Gestor ainda pode adiantar a equipe de
  // um setor aqui, se quiser — só não é mais obrigado a isso para a auditoria
  // poder começar.
  auditores: z.array(idSchema).max(50).optional(),
});

/** "Coluna 3" e "Coluna 3 / linha 2" são setores diferentes; repetir os dois, não. */
const chaveDoSetor = (s) => `${s.tipo ?? 'SETOR'}|${s.rack ?? ''}|${s.nome.trim().toLowerCase()}|${(s.linha ?? '').trim().toLowerCase()}`;

export const criarAuditoriaSchema = z.object({
  ...camposAuditoria,
  auditores: z.array(idSchema).max(50).optional(),
  // Quem cria também conta (Gestor de Auditoria ou Auditor sozinho): entra na equipe como AUDITOR.
  conduzir_sozinho: z.boolean().optional(),
  setores: z.array(setorCadastroSchema).max(50).optional(),
}).superRefine((dados, ctx) => {
  if (dados.setores?.length) {
    const chaves = dados.setores.map(chaveDoSetor);
    if (new Set(chaves).size !== chaves.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['setores'], message: 'Há setores repetidos (mesmo rack, coluna e linha).' });
    }
  }
  const tipo = dados.tipo ?? 'GERAL';
  if (tipo === 'CICLICA' && !dados.categorias?.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['categorias'],
      message: 'Auditoria cíclica precisa de ao menos uma categoria.',
    });
  }
  if (tipo !== 'CICLICA' && dados.categorias?.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['categorias'],
      message: 'Categorias só se aplicam à auditoria cíclica.',
    });
  }
  validarHorario(dados, ctx);
});

// Sem refine de tipo×categorias aqui: numa atualização parcial, o tipo final
// pode vir do corpo ou já estar salvo — só o service, que carrega o registro
// atual, sabe decidir. Ver auditoriaService.atualizar.
export const atualizarAuditoriaSchema = z.object(camposAuditoria)
  .omit({ loja_id: true })
  .partial()
  .refine((d) => Object.keys(d).length > 0, { message: 'Informe ao menos um campo' })
  .superRefine(validarHorario);

export const listarAuditoriasSchema = paginacaoSchema.extend({
  q: z.string().trim().max(120).optional(),
  loja_id: idSchema.optional(),
  codigo_loja: z.string().trim().max(20).optional(),
  regional_id: idSchema.optional(),
  marca_id: idSchema.optional(),
  uf: z.string().trim().length(2).optional(),
  cidade: z.string().trim().max(100).optional(),
  tipo: z.enum(['GERAL', 'PARCIAL', 'CICLICA', 'DIRIGIDA']).optional(),
  auditor_id: idSchema.optional(),
  // Recorte por gravidade da divergência (mesma faixa congelada na
  // apuração, RN-06) — alimenta o link "auditorias críticas" da Central.
  criticidade: z.enum(['BAIXA', 'MEDIA', 'ALTA', 'CRITICA']).optional(),
  data_inicio: dataISO.optional(),
  data_fim: dataISO.optional(),
  // Aceita "EM_CONTAGEM" ou "EM_CONTAGEM,EM_ANALISE".
  status: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((s) => s.trim().toUpperCase()) : undefined))
    .refine(
      (lista) => !lista || lista.every((s) => Object.values(STATUS).includes(s)),
      'Status inválido',
    ),
});

export const motivoSchema = z.object({
  motivo: z
    .string()
    .trim()
    .min(
      TAMANHO_MINIMO_MOTIVO,
      `Descreva o motivo com pelo menos ${TAMANHO_MINIMO_MOTIVO} caracteres`,
    )
    .max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE),
});

export const participanteSchema = z.object({
  usuario_id: idSchema,
  papel: z.enum(['GESTOR', 'AUDITOR', 'OBSERVADOR', 'RESPONSAVEL_LOJA']),
  area_id: idSchema.optional(),
});

// `codigo` opcional: nas auditorias de setores atribuídos ele é gerado (S01,
// S02…); no modelo antigo o service continua exigindo.
export const areaSchema = z.object({
  codigo: texto(20).transform((v) => v.toUpperCase().replace(/\s+/g, '_')).optional(),
  auditores: z.array(idSchema).max(50).optional(),
  nome: texto(),
  tipo: tipoSetor,
  linha: linhaSetor,
  rack: rackSetor,
  ordem: z.number().int().min(0).max(999).optional(),
});

// Setores livres: corrigir a coluna (nome), a linha, ou as duas.
export const renomearAreaSchema = z.object({
  nome: texto().optional(),
  linha: linhaSetor,
  rack: rackSetor,
}).refine((d) => d.nome !== undefined || d.linha !== undefined || d.rack !== undefined, {
  message: 'Informe o rack, a coluna ou a linha do setor.',
});

/**
 * Setor criado pelo Auditor durante a contagem (migration 043). Só o nome: o
 * código é gerado (S01, S02…) e a ordem é a de chegada. O nome é o que a loja
 * usa de verdade ("Perfumaria", "Depósito 2"), digitado no corredor ou
 * escolhido na lista de sugestões da própria loja.
 */
export const criarSetorNaContagemSchema = z.object({
  nome: texto(),
  // Desde 04/11/2026 o setor é coluna (nome) + linha opcional; na VD, também o rack.
  tipo: tipoSetor,
  linha: linhaSetor,
  rack: rackSetor,
});

/** Auditores de um setor, antes do início da contagem (lista completa). */
export const auditoresDoSetorSchema = z.object({
  usuario_ids: z.array(idSchema).min(1, 'O setor precisa de ao menos um auditor').max(50),
});

/** Troca de auditor de um setor depois do início (falta no dia). */
export const trocarAuditorSchema = z.object({
  sai_usuario_id: idSchema,
  entra_usuario_id: idSchema,
  // Opcional desde 30/11/2026.
  motivo: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
}).refine((d) => String(d.sai_usuario_id) !== String(d.entra_usuario_id), {
  path: ['entra_usuario_id'], message: 'Quem entra precisa ser outra pessoa.',
});

// Ordem final como lista de IDs — a POSIÇÃO no array é a nova `ordem` (S02).
// `min(1)` já barra lista vazia; a checagem de "é exatamente o conjunto de
// áreas desta auditoria, sem repetição" é do service, que conhece as áreas.
export const reordenarAreasSchema = z.object({
  area_ids: z.array(idSchema).min(1).max(100),
});

// --- importação ------------------------------------------------------------

export const validarImportacaoSchema = z.object({
  // { "CODIGO": "codigo_produto", "SALDO": "quantidade", ... }
  mapeamento: z.record(z.string().min(1), z.string().min(1)),
  // '' é a "sem sugestão" que `enviar` devolve (amostra só de inteiros/milhar): quem a repassa
  // de volta quer dizer "não informado" (vale a vírgula). Qualquer outro valor inválido segue 400.
  separador_decimal: z.preprocess((v) => (v === '' ? undefined : v), z.enum([',', '.']).optional()),
});

export const listarOcorrenciasSchema = paginacaoSchema.extend({
  severidade: z.enum(['ERRO', 'AVISO']).optional(),
});

export const listarLinhasImportacaoSchema = paginacaoSchema.extend({
  busca: z.string().trim().max(120).optional(),
  situacao: z.enum(['OK', 'AVISO', 'ERRO']).optional(),
  ordenar: z.enum(ORDENACOES_LINHAS_VALIDAS).optional(),
});

export const listarSnapshotSchema = paginacaoSchema.extend({
  q: z.string().trim().max(120).optional(),
});
