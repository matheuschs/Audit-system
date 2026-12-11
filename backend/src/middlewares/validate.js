import { ValidationError } from '../errors/AppError.js';

/**
 * Aplica um schema zod a uma parte da requisição e SUBSTITUI o valor original
 * pelo resultado parseado.
 *
 * A substituição é intencional: a partir daqui o controller trabalha com dados
 * já coeridos e tipados, e campos não declarados no schema simplesmente não
 * existem — o que fecha a porta para mass assignment.
 */
export function validate(schema, origem = 'body') {
  return function validar(req, res, next) {
    const resultado = schema.safeParse(req[origem]);

    if (!resultado.success) {
      return next(
        new ValidationError(
          resultado.error.issues.map((i) => ({
            campo: i.path.join('.') || '(raiz)',
            mensagem: i.message,
            codigo: i.code,
          })),
        ),
      );
    }

    // req.query e req.params são getters em algumas versões do Express;
    // guardamos o resultado validado em um espaço próprio.
    if (origem === 'body') {
      req.body = resultado.data;
    } else {
      req.validado = { ...(req.validado ?? {}), [origem]: resultado.data };
    }

    return next();
  };
}

/** Atalho de leitura do que foi validado em query/params. */
export function dadosValidados(req, origem) {
  return req.validado?.[origem] ?? req[origem];
}

export default validate;
