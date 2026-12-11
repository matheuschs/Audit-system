/**
 * Conversão de duração no formato usado pelo JWT ('15m', '8h', '30d')
 * para milissegundos. Evita trazer a dependência `ms` só para isto.
 */

const UNIDADES = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

export function paraMilissegundos(duracao) {
  if (typeof duracao === 'number') return duracao;

  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)$/i.exec(String(duracao).trim());
  if (!match) {
    throw new Error(`Duração inválida: "${duracao}". Use formatos como 15m, 8h, 30d.`);
  }

  const [, valor, unidade] = match;
  return Math.round(Number(valor) * UNIDADES[unidade.toLowerCase()]);
}

export function paraSegundos(duracao) {
  return Math.round(paraMilissegundos(duracao) / 1000);
}

/** Data de expiração a partir de agora. */
export function expiraEm(duracao, referencia = new Date()) {
  return new Date(referencia.getTime() + paraMilissegundos(duracao));
}

export default { paraMilissegundos, paraSegundos, expiraEm };
