/**
 * Normalização numérica de arquivos de estoque (RN-02).
 *
 * O arquivo do ERP pode trazer "1.234,56", "1234.56", "R$ 1.234,56" ou
 * "(1.234,56)" para negativo. Converter errado não gera erro visível: gera um
 * saldo errado que atravessa toda a auditoria. Por isso este módulo:
 *
 *   · nunca devolve 0 para entrada inválida — devolve null e o chamador
 *     transforma isso em erro de linha;
 *   · devolve STRING, não Number. O valor vai para uma coluna NUMERIC do
 *     PostgreSQL, e passar por float aqui reintroduziria o risco R-04.
 */

import { paraDecimalSimples } from './decimal.js';

const SIMBOLOS_MOEDA = /[R$\s ]/g;

/**
 * Número que veio NATIVO de uma célula numérica do XLSX.
 *
 * Continua sendo uma string ("12.5") para todo o resto da importação, mas
 * carrega o número original. Sem esta marca, `normalizarDecimal("12.5", {
 * decimal: ',' })` tratava o ponto como milhar e devolvia "125" — o saldo
 * de toda célula decimal de planilha XLSX saía 10×, 100× maior, sem erro.
 * Numa célula numérica não há separador a interpretar: o valor já é o número.
 */
export class NumeroDaPlanilha extends String {
  constructor(numero) {
    super(String(numero));
    this.numero = numero;
  }
}

/** Remove moeda, espaços, parênteses de negativo e sinal: sobra só o que interessa ao separador. */
function nucleoNumerico(valor) {
  let texto = String(valor).replace(SIMBOLOS_MOEDA, '').trim();
  if (/^\(.*\)$/.test(texto)) texto = texto.slice(1, -1).trim();
  return texto.replace(/^[-+]\s*/, '');
}

/**
 * O texto numérico usa `.`/`,` de um jeito que contradiz o separador decimal escolhido?
 *
 * Regra determinística, sem adivinhar: com o decimal escolhido `D` e o milhar `M` (o outro),
 *   · `D` aparece no máximo uma vez, depois dele só dígitos;
 *   · `M` só vale como agrupamento de milhar: 1 a 3 dígitos (sem zero à esquerda) e grupos de
 *     exatamente 3 ("1.234", "12.345.678"). Fora disso ("12.5", "1.23", "1.2.3", "0.500") o
 *     valor seria lido ×10, ×100... sem erro nenhum — por isso é ambíguo.
 * Só olha textos feitos de dígitos, `.` e `,`: o resto é inválido, não ambíguo.
 */
export function formatoNumericoAmbiguo(valor, { decimal = ',', milhar } = {}) {
  if (valor === null || valor === undefined || valor instanceof NumeroDaPlanilha
    || typeof valor === 'number') return false;
  const separadorMilhar = milhar ?? (decimal === ',' ? '.' : ',');
  const texto = nucleoNumerico(valor);
  if (!/^[\d.,]+$/.test(texto)) return false;

  const m = separadorMilhar === '.' ? '\\.' : ',';
  const agrupado = new RegExp(`^[1-9]\\d{0,2}(${m}\\d{3})+$`);
  const partes = texto.split(decimal);
  if (partes.length > 2) return true;
  const [inteira, fracao] = partes;
  if (fracao !== undefined && !/^\d*$/.test(fracao)) return true;
  if (!inteira.includes(separadorMilhar)) return false;
  return !agrupado.test(inteira);
}

/**
 * @param {string|number|null} valor
 * @param {{ decimal?: ',' | '.', milhar?: string }} opcoes
 * @returns {string|null} representação decimal segura, ou null se inválido
 */
export function normalizarDecimal(valor, { decimal = ',', milhar } = {}) {
  if (valor === null || valor === undefined) return null;

  if (valor instanceof NumeroDaPlanilha) valor = valor.numero;

  if (typeof valor === 'number') {
    // String(1e-7) é '1e-7' e String(1e21) é '1e+21': decimal simples, sempre.
    return Number.isFinite(valor) ? paraDecimalSimples(valor) : null;
  }

  let texto = String(valor).replace(SIMBOLOS_MOEDA, '').trim();
  if (texto === '') return null;

  // Contabilidade escreve negativo entre parênteses.
  let negativo = false;
  if (/^\(.*\)$/.test(texto)) {
    negativo = true;
    texto = texto.slice(1, -1).trim();
  }
  if (texto.startsWith('-')) {
    negativo = !negativo;
    texto = texto.slice(1).trim();
  }
  if (texto.startsWith('+')) texto = texto.slice(1).trim();

  const separadorMilhar = milhar ?? (decimal === ',' ? '.' : ',');

  // O uso de `.` e `,` precisa ser coerente com o separador escolhido. Valor que o contradiz
  // ("12.5" em modo vírgula seria 125) NÃO é convertido: sai null e o chamador distingue com
  // `formatoNumericoAmbiguo`. O único uso do separador "errado" aceito é o agrupamento de
  // milhar válido (1 a 3 dígitos sem zero à esquerda, depois grupos de exatamente 3).
  if (formatoNumericoAmbiguo(texto, { decimal, milhar: separadorMilhar })) return null;

  // Remove os separadores de milhar e troca o decimal por ponto.
  texto = texto.split(separadorMilhar).join('');
  if (decimal !== '.') texto = texto.split(decimal).join('.');

  // A partir daqui só pode restar dígitos e no máximo um ponto.
  if (!/^\d*\.?\d*$/.test(texto) || texto === '' || texto === '.') return null;

  // Notação sem parte inteira ou sem decimais continua válida: ".5" e "5.".
  const numero = Number(texto);
  if (!Number.isFinite(numero)) return null;

  const normalizado = texto.startsWith('.') ? `0${texto}` : texto;
  const semPontoFinal = normalizado.endsWith('.') ? normalizado.slice(0, -1) : normalizado;

  return negativo && Number(semPontoFinal) !== 0 ? `-${semPontoFinal}` : semPontoFinal;
}

/**
 * Sugere o separador decimal de uma amostra de valores. É SÓ uma sugestão para a tela
 * pré-selecionar: quem decide é o usuário (ou o padrão `,` quando a API não informa).
 *
 * Só vota o valor inequívoco:
 *   · os dois separadores juntos ("1.234,56", "1,234.56"): o último é o decimal;
 *   · um separador só, uma vez, com 1, 2 ou 4+ dígitos depois ("12.5", "0,75", "1,2345"), ou com
 *     3 dígitos mas parte inteira que não é milhar válido ("0.500");
 *   · NÃO vota "1.234"/"12,345" (1 a 3 dígitos + separador + exatamente 3: milhar ou decimal de
 *     3 casas, não dá para saber) nem "1.234.567" (só milhar).
 * Sem nenhum voto, ou empate, devolve '' (sem sugestão): a tela pede a escolha, nada é inferido.
 *
 * @returns {',' | '.' | ''}
 */
export function detectarSeparadorDecimal(amostra) {
  let virgula = 0;
  let ponto = 0;

  for (const bruto of amostra) {
    if (typeof bruto !== 'string') continue;
    const texto = nucleoNumerico(bruto);
    if (!/^[\d.,]+$/.test(texto)) continue;

    const ultimaVirgula = texto.lastIndexOf(',');
    const ultimoPonto = texto.lastIndexOf('.');
    if (ultimaVirgula === -1 && ultimoPonto === -1) continue;

    if (ultimaVirgula !== -1 && ultimoPonto !== -1) {
      if (ultimaVirgula > ultimoPonto) virgula += 1;
      else ponto += 1;
      continue;
    }

    const separador = ultimaVirgula !== -1 ? ',' : '.';
    const partes = texto.split(separador);
    if (partes.length !== 2) continue; // repetido: só pode ser milhar
    const [inteira, fracao] = partes;
    if (fracao.length === 3 && /^[1-9]\d{0,2}$/.test(inteira)) continue; // milhar ou 3 casas
    if (fracao === '') continue;
    if (separador === ',') virgula += 1;
    else ponto += 1;
  }

  if (ponto === virgula) return '';
  return ponto > virgula ? '.' : ',';
}

/** Soma valores decimais em string sem passar por float. */
export function somarDecimais(valores) {
  const total = valores.reduce((acumulado, valor) => {
    const numero = Number(valor);
    return Number.isFinite(numero) ? acumulado + Math.round(numero * 10000) : acumulado;
  }, 0);
  return (total / 10000).toFixed(4);
}

export function ehInteiroNaoNegativo(valor) {
  return Number.isInteger(Number(valor)) && Number(valor) >= 0;
}

export default { normalizarDecimal, detectarSeparadorDecimal, somarDecimais };
