import { z } from 'zod';

/**
 * Tradução das mensagens padrão do zod.
 *
 * Sem isto, todo campo que não declara mensagem própria devolve o texto de
 * fábrica do zod — em inglês e escrito para quem programa, não para quem usa:
 * "Required", "Expected string, received number", "Invalid enum value.
 * Expected 'GERAL' | 'PARCIAL', received 'X'". Essas frases chegavam ao
 * usuário final porque `validate.js` repassa `issue.message` direto.
 *
 * O mapa cobre só o caso padrão: quando o schema declara mensagem própria
 * (`z.string().min(10, 'A senha precisa...')`), o zod usa a do schema e nem
 * consulta este arquivo. Ou seja, nenhuma validação existente muda de texto.
 *
 * Também não expõe o que o sistema esperava receber (tipo interno, lista de
 * valores válidos do enum) — isso vira log, não mensagem de tela.
 */

const POR_TIPO = {
  string: 'Informe um texto válido.',
  number: 'Informe um número válido.',
  boolean: 'Informe sim ou não.',
  date: 'Informe uma data válida.',
  array: 'Informe uma lista de valores.',
  object: 'Verifique a informação informada.',
};

const POR_VALIDACAO = {
  email: 'Informe um e-mail válido.',
  url: 'Informe um endereço válido.',
  uuid: 'Identificador inválido.',
  regex: 'Verifique o formato da informação informada.',
  datetime: 'Informe uma data e hora válidas.',
};

/** "Este campo" quando não dá para nomear; senão, o rótulo do próprio campo. */
function plural(contagem, singular, pluralTexto) {
  return contagem === 1 ? singular : pluralTexto;
}

function mensagemDeTamanho(issue) {
  const { type, minimum, maximum, inclusive } = issue;
  const limite = Number(issue.code === 'too_small' ? minimum : maximum);
  const ehMinimo = issue.code === 'too_small';

  if (type === 'string') {
    if (ehMinimo && limite <= 1) return 'Este campo é obrigatório.';
    return ehMinimo
      ? `Informe ao menos ${limite} ${plural(limite, 'caractere', 'caracteres')}.`
      : `Use no máximo ${limite} ${plural(limite, 'caractere', 'caracteres')}.`;
  }

  if (type === 'array') {
    if (ehMinimo && limite <= 1) return 'Selecione ao menos um item.';
    return ehMinimo
      ? `Selecione ao menos ${limite} ${plural(limite, 'item', 'itens')}.`
      : `Selecione no máximo ${limite} ${plural(limite, 'item', 'itens')}.`;
  }

  // Número e data.
  const comparador = inclusive ? '' : ' (exclusive)';
  return ehMinimo
    ? `O valor mínimo permitido é ${limite}${comparador}.`
    : `O valor máximo permitido é ${limite}${comparador}.`;
}

const GENERICA = 'Verifique a informação informada.';

/** Um tradutor por código de issue do zod. */
const TRADUTORES = {
  [z.ZodIssueCode.invalid_type]: (issue) =>
    // `received: 'undefined'` é campo ausente; o resto é tipo trocado.
    (issue.received === 'undefined' || issue.received === 'null'
      ? 'Este campo é obrigatório.'
      : POR_TIPO[issue.expected] ?? GENERICA),

  [z.ZodIssueCode.invalid_string]: (issue) =>
    (typeof issue.validation === 'string' ? POR_VALIDACAO[issue.validation] : null)
    ?? 'Verifique o formato da informação informada.',

  [z.ZodIssueCode.too_small]: mensagemDeTamanho,
  [z.ZodIssueCode.too_big]: mensagemDeTamanho,

  // Não listamos os valores aceitos: para quem usa a tela é ruído, e numa API
  // pública seria uma dica de superfície interna.
  [z.ZodIssueCode.invalid_enum_value]: () => 'Valor inválido para este campo.',
  [z.ZodIssueCode.invalid_literal]: () => 'Valor inválido para este campo.',

  [z.ZodIssueCode.invalid_date]: () => 'Informe uma data válida.',
  [z.ZodIssueCode.unrecognized_keys]: () =>
    'Foram enviados campos que não fazem parte deste formulário.',
  [z.ZodIssueCode.not_multiple_of]: (issue) =>
    `O valor precisa ser múltiplo de ${issue.multipleOf}.`,

  [z.ZodIssueCode.invalid_union]: () => GENERICA,
  [z.ZodIssueCode.invalid_arguments]: () => GENERICA,
  [z.ZodIssueCode.invalid_return_type]: () => GENERICA,
  [z.ZodIssueCode.invalid_intersection_types]: () => GENERICA,

  // `.refine()` sem mensagem cai aqui com o default "Invalid input".
  [z.ZodIssueCode.custom]: (issue, ctx) =>
    (ctx.defaultError === 'Invalid input' ? GENERICA : ctx.defaultError),
};

/**
 * @param {import('zod').ZodIssueOptionalMessage} issue
 * @param {{ defaultError: string }} ctx
 */
export function mapaDeErrosZod(issue, ctx) {
  const traduzir = TRADUTORES[issue.code];
  return { message: traduzir ? traduzir(issue, ctx) : ctx.defaultError };
}

/** Registra o mapa globalmente. Chamado uma vez, na criação do app. */
export function registrarMensagensZod() {
  z.setErrorMap(mapaDeErrosZod);
}

export default registrarMensagensZod;
