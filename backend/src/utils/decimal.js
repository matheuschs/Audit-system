/**
 * Aritmética decimal exata sobre strings.
 *
 * Por que isto existe, se o PostgreSQL já faz as contas em NUMERIC:
 *
 * A Fase 4 decide coisas comparando quantidades — "a segunda contagem bate com
 * a primeira?", "bate com o sistema?" (RN-18/RN-20). Essas decisões acontecem
 * em JavaScript, para serem testáveis sem banco. E `Number('12.0001')` não é
 * exatamente 12,0001: é o double mais próximo. Para NUMERIC(18,4), duas
 * quantidades diferentes podem cair no mesmo double a partir de 16 dígitos
 * significativos, e a comparação passaria a mentir sem avisar.
 *
 * Num sistema em que "as duas contagens deram igual" define se a divergência é
 * confirmada ou se vai para uma terceira contagem, "quase sempre certo" não
 * serve. Aqui tudo vira BigInt escalado: as operações são exatas por
 * construção, e o único ponto com arredondamento — a divisão — exige o número
 * de casas explicitamente.
 *
 * Nada neste módulo devolve `number`. A conversão para `Number` acontece só na
 * borda de apresentação, no front-end.
 */

const PADRAO = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;
const NOTACAO_CIENTIFICA = /^([+-]?)(\d+(?:\.\d*)?|\.\d+)[eE]([+-]?\d+)$/;

// Expoente além disto só muda o tamanho do texto, não o veredito de nenhuma
// comparação com colunas NUMERIC (limite de 1000 dígitos do PostgreSQL).
const EXPOENTE_MAXIMO = 400;

/**
 * Notação científica ('1e-7', '1.5E+21', que `String(number)` gera) → decimal
 * simples ('0.0000001', '1500000000000000000000'). Texto que já é decimal
 * simples volta intacto; o que não é número devolve `null`.
 *
 * É a única porta de entrada da notação científica: `decompor` passa por aqui,
 * então toda a aritmética e as comparações deste módulo a aceitam.
 */
export function paraDecimalSimples(valor) {
  const texto = String(valor).trim();
  if (PADRAO.test(texto)) return texto;

  const partes = NOTACAO_CIENTIFICA.exec(texto);
  if (!partes) return null;

  const [, sinal, mantissa, expoenteTexto] = partes;
  const expoente = Math.max(-EXPOENTE_MAXIMO, Math.min(EXPOENTE_MAXIMO, Number(expoenteTexto)));
  const [inteira = '', fracionaria = ''] = mantissa.split('.');
  const digitos = `${inteira}${fracionaria}`;
  const pontoEm = inteira.length + expoente; // posição do ponto dentro de `digitos`

  let resultado;
  if (pontoEm <= 0) resultado = `0.${'0'.repeat(-pontoEm)}${digitos}`;
  else if (pontoEm >= digitos.length) resultado = `${digitos}${'0'.repeat(pontoEm - digitos.length)}`;
  else resultado = `${digitos.slice(0, pontoEm)}.${digitos.slice(pontoEm)}`;

  return `${sinal === '-' ? '-' : ''}${resultado}`;
}

/** @typedef {{ negativo: boolean, digitos: bigint, escala: number }} Decomposto */

/**
 * '-12.3400' → { negativo: true, digitos: 123400n, escala: 4 }
 *
 * Aceita null/undefined como zero: no cálculo do resultado, "não contado" e
 * "sem movimentação" chegam como NULL do banco e valem zero na conta — mas a
 * distinção entre NULL e zero é decidida ANTES, por quem chama.
 */
export function decompor(valor) {
  if (valor === null || valor === undefined || valor === '') {
    return { negativo: false, digitos: 0n, escala: 0 };
  }

  const texto = paraDecimalSimples(valor);
  if (texto === null) {
    throw new TypeError(`Valor decimal inválido: ${JSON.stringify(valor)}`);
  }

  const negativo = texto.startsWith('-');
  const semSinal = texto.replace(/^[+-]/, '');
  const [inteira = '', fracionaria = ''] = semSinal.split('.');

  const digitos = BigInt(`${inteira || '0'}${fracionaria}` || '0');
  return { negativo: negativo && digitos !== 0n, digitos, escala: fracionaria.length };
}

/** Valor com sinal, em BigInt, na escala pedida. */
function escalar({ negativo, digitos, escala }, escalaAlvo) {
  const fator = 10n ** BigInt(escalaAlvo - escala);
  const magnitude = digitos * fator;
  return negativo ? -magnitude : magnitude;
}

function escalaComum(a, b) {
  return Math.max(a.escala, b.escala);
}

/** BigInt escalado → string decimal. */
function compor(valor, escala) {
  const negativo = valor < 0n;
  const digitos = (negativo ? -valor : valor).toString().padStart(escala + 1, '0');

  const corte = digitos.length - escala;
  const inteira = digitos.slice(0, corte);
  const fracionaria = digitos.slice(corte);

  const texto = escala > 0 ? `${inteira}.${fracionaria}` : inteira;
  return negativo ? `-${texto}` : texto;
}

// --- comparação -------------------------------------------------------------

/** @returns {-1|0|1} */
export function comparar(a, b) {
  const da = decompor(a);
  const db = decompor(b);
  const escala = escalaComum(da, db);

  const va = escalar(da, escala);
  const vb = escalar(db, escala);

  if (va < vb) return -1;
  if (va > vb) return 1;
  return 0;
}

/** Igualdade de VALOR, não de texto: '12' e '12.0000' são iguais. */
export function igual(a, b) {
  return comparar(a, b) === 0;
}

export function maior(a, b) {
  return comparar(a, b) > 0;
}

export function menor(a, b) {
  return comparar(a, b) < 0;
}

export function ehZero(valor) {
  return decompor(valor).digitos === 0n;
}

/** @returns {-1|0|1} */
export function sinal(valor) {
  const d = decompor(valor);
  if (d.digitos === 0n) return 0;
  return d.negativo ? -1 : 1;
}

// --- aritmética -------------------------------------------------------------

export function somar(a, b) {
  const da = decompor(a);
  const db = decompor(b);
  const escala = escalaComum(da, db);
  return compor(escalar(da, escala) + escalar(db, escala), escala);
}

export function subtrair(a, b) {
  const da = decompor(a);
  const db = decompor(b);
  const escala = escalaComum(da, db);
  return compor(escalar(da, escala) - escalar(db, escala), escala);
}

export function multiplicar(a, b) {
  const da = decompor(a);
  const db = decompor(b);
  const produto = escalar(da, da.escala) * escalar(db, db.escala);
  return compor(produto, da.escala + db.escala);
}

export function absoluto(valor) {
  const d = decompor(valor);
  return compor(escalar({ ...d, negativo: false }, d.escala), d.escala);
}

export function negar(valor) {
  const d = decompor(valor);
  return compor(-escalar(d, d.escala), d.escala);
}

/**
 * Divisão com casas decimais e arredondamento explícitos.
 *
 * O arredondamento é meio-para-cima em valor absoluto (o mesmo que o
 * PostgreSQL aplica em `ROUND`), e precisa ser pedido: divisão é a única
 * operação daqui que perde informação, e esconder isso atrás de um padrão
 * seria o começo de uma diferença de centavos que ninguém consegue explicar.
 *
 * Divisão por zero devolve `null` — não é erro do sistema, é ausência de base
 * de comparação (acuracidade de uma auditoria sem valor teórico, por exemplo).
 */
export function dividir(a, b, casas) {
  if (!Number.isInteger(casas) || casas < 0) {
    throw new TypeError('dividir() exige o número de casas decimais.');
  }

  const db = decompor(b);
  if (db.digitos === 0n) return null;

  const da = decompor(a);
  const escala = escalaComum(da, db);
  const numerador = escalar(da, escala);
  const denominador = escalar(db, escala);

  // Uma casa extra para decidir o arredondamento, depois descartada.
  const ampliado = numerador * 10n ** BigInt(casas + 1);
  const bruto = ampliado / denominador;

  const negativo = bruto < 0n;
  const magnitude = negativo ? -bruto : bruto;
  const ultimo = magnitude % 10n;
  const arredondado = magnitude / 10n + (ultimo >= 5n ? 1n : 0n);

  return compor(negativo ? -arredondado : arredondado, casas);
}

export function arredondar(valor, casas) {
  return dividir(valor, '1', casas);
}

/** Soma uma lista inteira sem passar por float em nenhum ponto. */
export function somarLista(valores) {
  return valores.reduce((total, valor) => somar(total, valor ?? '0'), '0');
}

/**
 * Está dentro da faixa `[min, max)` — semiaberta, como o NUMRANGE das faixas
 * de criticidade. `max` nulo significa "sem teto".
 */
export function dentroDaFaixa(valor, min, max) {
  if (min !== null && min !== undefined && menor(valor, min)) return false;
  if (max === null || max === undefined) return true;
  return menor(valor, max);
}

export default {
  paraDecimalSimples,
  decompor,
  comparar,
  igual,
  maior,
  menor,
  ehZero,
  sinal,
  somar,
  subtrair,
  multiplicar,
  absoluto,
  negar,
  dividir,
  arredondar,
  somarLista,
  dentroDaFaixa,
};
