import { z } from 'zod';
import { booleanoOpcional, emailSchema, idSchema, paginacaoSchema, TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE } from './comum.schema.js';
import { ufValida } from '../utils/uf.js';
import { CAMPOS_TEXTO, CAMPOS_BOOLEANOS, CAMPOS_COORDENADA } from '../utils/camposExtrasLoja.js';
import { CAMPOS_OBRIGATORIOS_LOJA } from '../services/cadastro/lojaValidator.js';

const texto = (max) => z.string().trim().min(1).max(max);
const opcional = (max) => z.string().trim().max(max).optional();

/** Aceita CNPJ com ou sem pontuação e normaliza para 14 dígitos. */
const cnpjSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\D/g, ''))
  .refine((v) => v.length === 14, 'CNPJ deve ter 14 dígitos');

// --- regionais e marcas ----------------------------------------------------

export const cadastroBasicoSchema = z.object({
  codigo: texto(20).transform((v) => v.toUpperCase()),
  nome: texto(100),
});

export const atualizarBasicoSchema = z
  .object({
    codigo: texto(20).transform((v) => v.toUpperCase()).optional(),
    nome: texto(100).optional(),
    ativo: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'Informe ao menos um campo' });

/**
 * Regional tem um campo próprio (`email`, contato do gestor regional) que
 * Marca não tem — daí não usar `cadastroBasicoSchema`/`atualizarBasicoSchema`
 * aqui. `email: null` explícito limpa o contato (ver `cadastrosBasicos.repository.js`);
 * omitir o campo preserva o valor atual.
 */
// UF da regional: só estados do Nordeste (CHECK `regionais_uf_nordeste`, migration 1700000038).
export const UFS_NORDESTE = Object.freeze(['MA', 'PI', 'CE', 'RN', 'PB', 'PE', 'AL', 'SE', 'BA']);
const ufNordesteSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.enum(UFS_NORDESTE, { errorMap: () => ({ message: 'Informe uma UF do Nordeste.' }) }));

export const criarRegionalSchema = z.object({
  codigo: texto(20).transform((v) => v.toUpperCase()),
  nome: texto(100),
  email: emailSchema.optional(),
  uf: ufNordesteSchema.optional(),
  gestor_usuario_id: idSchema.optional(),
});

export const atualizarRegionalSchema = z
  .object({
    codigo: texto(20).transform((v) => v.toUpperCase()).optional(),
    nome: texto(100).optional(),
    ativo: z.boolean().optional(),
    email: emailSchema.nullable().optional(),
    // `null` explícito limpa; omitir preserva (mesma regra do e-mail).
    uf: ufNordesteSchema.nullable().optional(),
    gestor_usuario_id: idSchema.nullable().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'Informe ao menos um campo' });

// --- lojas -----------------------------------------------------------------

const estadoSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine(ufValida, 'UF inválida');

// Código, Nome, CNPJ, Regional, Marca, Cidade e UF são obrigatórios para toda
// loja que vá operar (ficar ATIVA) — ver `lojaValidator.js`, fonte única desta
// regra. Aqui eles continuam `.optional()` porque uma loja EM_IMPLANTACAO pode
// ser criada/editada incompleta; o bloqueio de ativação incompleta roda no
// service (`lojaService.js`), que é quem sabe o status final da loja. O que
// o schema garante é que, QUANDO informado, o valor é válido (CNPJ com 14
// dígitos, UF real etc.) — nunca aceita um valor malformado.
/**
 * Campos comerciais/PDV da loja (`utils/camposExtrasLoja.js`), todos opcionais.
 * `nulo`: as linhas revisadas da importação voltam do frontend com `null` nos
 * campos que a planilha não trouxe; no cadastro, omitir já preserva o valor.
 */
function schemaExtrasLoja({ nulo }) {
  const ajustar = (s) => (nulo ? s.nullable().optional() : s.optional());
  return {
    ...Object.fromEntries(Object.entries(CAMPOS_TEXTO)
      .map(([campo, max]) => [campo, ajustar(z.string().trim().max(max))])),
    ...Object.fromEntries(CAMPOS_BOOLEANOS.map((campo) => [campo, ajustar(z.boolean())])),
    ...Object.fromEntries(Object.entries(CAMPOS_COORDENADA)
      .map(([campo, limite]) => [campo, ajustar(z.number().min(-limite).max(limite))])),
  };
}

const camposLoja = {
  codigo_loja: texto(20),
  nome_loja: texto(150),
  nome_fantasia: opcional(150),
  cnpj: cnpjSchema.optional(),
  regional_id: idSchema.optional(),
  marca_id: idSchema.optional(),
  estado: estadoSchema.optional(),
  cidade: opcional(100),
  endereco: opcional(200),
  cep: z
    .string()
    .trim()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v === '' || v.length === 8, 'CEP deve ter 8 dígitos')
    .optional(),
  tipo_loja: z.enum(['PROPRIA', 'FRANQUIA', 'QUIOSQUE', 'CD', 'OUTRO']).optional(),
  status: z.enum(['ATIVA', 'INATIVA', 'EM_IMPLANTACAO', 'ENCERRADA']).optional(),
  timezone: opcional(40),
  observacoes: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
  ...schemaExtrasLoja({ nulo: false }),
  // Responsável da loja = nome do líder (texto). Obrigatório ao criar; no PUT
  // parcial pode ser omitido (preserva), mas o service exige que o estado
  // final o tenha — lojas antigas sem ele só voltam a ser editáveis
  // informando um. Nunca `null`: ver `atualizarLojaSchema`.
  lider_responsavel: texto(150),
};

export const criarLojaSchema = z.object(camposLoja);

// Um PUT parcial pode omitir um campo obrigatório (não altera o que já está
// salvo), mas nunca pode enviar `null` explícito num campo obrigatório — isso
// seria um pedido de "apagar" que tornaria uma loja completa em incompleta.
// `lojaService.atualizar` reforça a garantia completa (o ESTADO MESCLADO
// final não pode regredir), porque só o service tem o registro anterior para
// comparar; aqui só bloqueamos o ataque direto na borda HTTP.
export const atualizarLojaSchema = criarLojaSchema
  .partial()
  .superRefine((dados, ctx) => {
    for (const campo of CAMPOS_OBRIGATORIOS_LOJA) {
      if (dados[campo] === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [campo],
          message: 'Este campo é obrigatório e não pode ser removido.',
        });
      }
    }
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'Informe ao menos um campo' });

export const listarLojasSchema = paginacaoSchema.extend({
  q: opcional(120),
  regional_id: idSchema.optional(),
  marca_id: idSchema.optional(),
  uf: z.string().trim().length(2).optional(),
  cidade: opcional(100),
  status: z.enum(['ATIVA', 'INATIVA', 'EM_IMPLANTACAO', 'ENCERRADA']).optional(),
  tipo_loja: z.enum(['PROPRIA', 'FRANQUIA', 'QUIOSQUE', 'CD', 'OUTRO']).optional(),
});

// --- importação de lojas ----------------------------------------------------

export const analisarImportacaoLojaSchema = z.object({
  mapeamento: z.record(z.string()).optional(),
});

const linhaRevisadaLojaSchema = z.object({
  linha_numero: z.number().int().positive(),
  codigo_loja: z.string().trim().max(20).nullable().optional(),
  nome_loja: z.string().trim().max(150).nullable().optional(),
  nome_fantasia: z.string().trim().max(150).nullable().optional(),
  cnpj: z.string().trim().nullable().optional(),
  regional_original: z.string().trim().nullable().optional(),
  marca_original: z.string().trim().nullable().optional(),
  estado: z.string().trim().max(2).nullable().optional(),
  cidade: z.string().trim().max(100).nullable().optional(),
  endereco: z.string().trim().max(200).nullable().optional(),
  cep: z.string().trim().nullable().optional(),
  tipo_loja: z.string().trim().nullable().optional(),
  status: z.string().trim().nullable().optional(),
  timezone: z.string().trim().nullable().optional(),
  // Sem teto aqui de propósito: o teto de 2000 é checado LINHA A LINHA por validadorLinhasLoja
  // (preview e revalidação da confirmação). Recusá-lo no schema derrubava o lote inteiro com 400
  // por causa de uma única linha, que deveria só ficar de fora com erro.
  observacoes: z.string().trim().nullable().optional(),
  ...schemaExtrasLoja({ nulo: true }),
  // Situação que a pessoa REVISOU. A confirmação só atualiza loja existente
  // quando a linha foi revisada como ATUALIZAR (ver importacaoLojaService).
  situacao: z.string().trim().max(30).nullable().optional(),
  // Escolha manual, vinda de um <select> real populado pelo cadastro
  // existente — nunca um texto livre: só reclassifica REVISAR → PRONTO
  // quando aponta para um registro que já existe. `.nullable()` porque a
  // própria prévia devolve estes campos como `null` quando não há escolha
  // manual ainda, e o frontend reenvia a linha como recebeu — sem isso, o
  // reenvio de uma linha nunca editada (ex.: revalidação após editar outro
  // campo) é rejeitado por um `null` explícito em vez de ausente.
  regional_id_editado: idSchema.nullable().optional(),
  marca_id_editado: idSchema.nullable().optional(),
  selecionada: z.boolean().optional(),
});

export const validarImportacaoLojaSchema = z.object({
  linhas: z.array(linhaRevisadaLojaSchema).min(1),
});

export const confirmarImportacaoLojaSchema = z.object({
  linhas: z.array(linhaRevisadaLojaSchema).min(1),
});

// --- produtos --------------------------------------------------------------

export const codigoBarrasSchema = z.object({
  codigo_barras: texto(60),
  tipo: z.enum(['EAN8', 'EAN13', 'DUN14', 'UPC', 'GTIN', 'INTERNO']).optional(),
  principal: z.boolean().optional(),
  // Bipar a caixa fechada soma N unidades — daí o fator poder ser > 1.
  fator_conversao: z.number().positive().max(100000).optional(),
});

export const criarProdutoSchema = z.object({
  codigo_produto: texto(50),
  descricao: texto(255),
  descricao_reduzida: opcional(60),
  unidade_medida: opcional(10),
  categoria: opcional(100),
  subcategoria: opcional(100),
  fabricante: opcional(100),
  // Só http(s): `javascript:` e `data:` passam em `.url()` e não têm o que fazer aqui.
  foto_url: z
    .string()
    .trim()
    .url()
    .max(2000)
    .refine((u) => /^https?:\/\//i.test(u), 'Use um endereço http ou https.')
    .optional(),
  marcado_critico: z.boolean().optional(),
  ativo: z.boolean().optional(),
  codigos_barras: z.array(codigoBarrasSchema).max(20).optional(),
});

export const atualizarProdutoSchema = criarProdutoSchema
  .omit({ codigos_barras: true })
  .partial()
  .refine((d) => Object.keys(d).length > 0, { message: 'Informe ao menos um campo' });

export const listarProdutosSchema = paginacaoSchema.extend({
  q: opcional(120),
  categoria: opcional(100),
  ativo: booleanoOpcional,
  critico: booleanoOpcional,
  provisorio: booleanoOpcional,
  sem_codigo_barras: booleanoOpcional,
});

// --- parametrização --------------------------------------------------------

export const criarCriticidadeSchema = z
  .object({
    codigo: texto(20).transform((v) => v.toUpperCase()),
    nome: texto(50),
    cor_hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Use o formato #RRGGBB').optional(),
    base_calculo: z.enum(['CUSTO', 'VENDA']).optional(),
    valor_min: z.number().min(0),
    valor_max: z.number().positive().nullable().optional(),
    ordem: z.number().int().min(0).max(100).optional(),
    exige_justificativa: z.boolean().optional(),
    exige_evidencia: z.boolean().optional(),
    exige_terceira_contagem: z.boolean().optional(),
    escopo_tipo: z.enum(['GLOBAL', 'REGIONAL', 'LOJA']).optional(),
    escopo_id: idSchema.optional(),
  })
  .refine((d) => d.valor_max == null || d.valor_max > d.valor_min, {
    message: 'O valor máximo precisa ser maior que o mínimo',
    path: ['valor_max'],
  })
  .refine((d) => ((d.escopo_tipo ?? 'GLOBAL') === 'GLOBAL') === (d.escopo_id === undefined), {
    message: 'Escopo GLOBAL não aceita escopo_id; REGIONAL e LOJA exigem escopo_id',
    path: ['escopo_id'],
  });

export const atualizarCriticidadeSchema = z
  .object({
    nome: texto(50).optional(),
    cor_hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
    valor_min: z.number().min(0).optional(),
    valor_max: z.number().positive().nullable().optional(),
    ordem: z.number().int().min(0).max(100).optional(),
    exige_justificativa: z.boolean().optional(),
    exige_evidencia: z.boolean().optional(),
    exige_terceira_contagem: z.boolean().optional(),
    ativo: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'Informe ao menos um campo' });

export const criarMotivoSchema = z.object({
  codigo: texto(40).transform((v) => v.toUpperCase()),
  nome: texto(120),
  descricao: z.string().trim().max(TETO_TEXTO_LIVRE, MENSAGEM_TETO_TEXTO_LIVRE).optional(),
  tipo_aplicavel: z.enum(['FALTA', 'SOBRA', 'AMBOS']).optional(),
  categoria: z.enum(['PERDA', 'PROCESSO', 'CADASTRO', 'LOGISTICA', 'OUTROS']).optional(),
  exige_observacao: z.boolean().optional(),
  exige_evidencia: z.boolean().optional(),
  ordem: z.number().int().min(0).max(999).optional(),
});

export const atualizarMotivoSchema = criarMotivoSchema
  .omit({ codigo: true })
  .partial()
  .extend({ ativo: z.boolean().optional() })
  .refine((d) => Object.keys(d).length > 0, { message: 'Informe ao menos um campo' });

export const definirConfiguracaoSchema = z
  .object({
    valor: z.union([z.string(), z.number(), z.boolean(), z.array(z.any()), z.record(z.any())]),
    escopo_tipo: z.enum(['GLOBAL', 'REGIONAL', 'LOJA', 'AUDITORIA']).optional(),
    escopo_id: idSchema.optional(),
  })
  .refine((d) => ((d.escopo_tipo ?? 'GLOBAL') === 'GLOBAL') === (d.escopo_id === undefined), {
    message: 'Escopo GLOBAL não aceita escopo_id; os demais exigem escopo_id',
    path: ['escopo_id'],
  });

export const listarConfiguracoesSchema = z.object({
  escopo_tipo: z.enum(['GLOBAL', 'REGIONAL', 'LOJA', 'AUDITORIA']).optional(),
  escopo_id: idSchema.optional(),
});
