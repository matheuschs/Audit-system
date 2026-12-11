/**
 * Validação de código de barras GTIN (EAN-8, UPC-A, EAN-13, DUN-14).
 *
 * O frontend já tinha esta regra em `decodificadorEan.js`, mas lá ela existe
 * para descartar leitura ruim de CÂMERA — roda no cliente e não pode ser a
 * única guarda de um dado que vai para o banco. Aqui ela protege o cadastro:
 * um EAN com dígito verificador errado importado em massa só aparece meses
 * depois, quando alguém bipa o produto na contagem e o sistema não o encontra.
 *
 * Mod-10 do GS1: pesos 3 e 1 alternados da direita para a esquerda, a partir
 * do dígito anterior ao verificador. Vale para os quatro comprimentos porque
 * a conta é a mesma quando lida nessa direção.
 */

/** Comprimento → tipo aceito por `produtos_codigos_barras.tipo`. */
const TIPO_POR_COMPRIMENTO = Object.freeze({
  8: 'EAN8',
  12: 'UPC',
  13: 'EAN13',
  14: 'DUN14',
});

/** Remove separadores comuns de planilha (espaço, ponto, hífen). */
export function normalizarCodigoBarras(valor) {
  return String(valor ?? '').replace(/[\s.\-']/g, '').trim();
}

export function digitoVerificadorValido(codigo) {
  if (!/^\d+$/.test(codigo) || codigo.length < 8) return false;

  let acumulado = 0;
  let peso = 3;
  for (let i = codigo.length - 2; i >= 0; i -= 1) {
    acumulado += Number(codigo[i]) * peso;
    peso = peso === 3 ? 1 : 3;
  }

  return (10 - (acumulado % 10)) % 10 === Number(codigo[codigo.length - 1]);
}

/**
 * Expande um UPC-E (8 dígitos, sistema numérico 0 ou 1) para o UPC-A de 12.
 *
 * A etiqueta UPC-E é a forma "comprimida" do UPC-A em embalagem pequena. O
 * leitor nativo da câmera devolve os 8 dígitos; o decodificador próprio e o
 * cadastro do ERP costumam ter os 12. Sem expandir, o mesmo produto tinha
 * dois números e um deles nunca casava.
 *
 * @returns {string|null} o UPC-A, ou null se não for um UPC-E válido
 */
export function expandirUpcE(codigo) {
  if (!/^[01]\d{7}$/.test(codigo)) return null;

  const sistema = codigo[0];
  const d = codigo.slice(1, 7);
  const verificador = codigo[7];
  const ultimo = Number(d[5]);

  let corpo;
  if (ultimo <= 2) corpo = `${d[0]}${d[1]}${d[5]}0000${d[2]}${d[3]}${d[4]}`;
  else if (ultimo === 3) corpo = `${d[0]}${d[1]}${d[2]}00000${d[3]}${d[4]}`;
  else if (ultimo === 4) corpo = `${d[0]}${d[1]}${d[2]}${d[3]}00000${d[4]}`;
  else corpo = `${d[0]}${d[1]}${d[2]}${d[3]}${d[4]}0000${d[5]}`;

  const upcA = `${sistema}${corpo}${verificador}`;
  return digitoVerificadorValido(upcA) ? upcA : null;
}

/**
 * O EAN-13 que veio na coluna de CÓDIGO DO PRODUTO, ou null se não for um.
 *
 * O ERP exporta o EAN na coluna "Codigo" como GTIN-14: um zero na frente dos 13
 * dígitos (`07891033053858`). O zero é só preenchimento: a etiqueta tem 13 e o
 * leitor devolve 13. Se o arquivo passou pelo Excel, o zero já foi embora, por
 * isso 13 dígitos também contam. O dígito verificador é a trava: SKU curta,
 * GTIN-14 de caixa (não começa com zero) e número qualquer continuam sendo SKU.
 */
export function eanDoCodigoDeProduto(valor) {
  const codigo = String(valor ?? '');
  const ean = /^0\d{13}$/.test(codigo) ? codigo.slice(1) : codigo;
  if (!/^\d{13}$/.test(ean) || /^0+$/.test(ean)) return null;
  return digitoVerificadorValido(ean) ? ean : null;
}

/**
 * O número da coluna de CÓDIGO DO PRODUTO que NÃO é EAN-13, quando serve de código de barras.
 *
 * Planilha do ERP sem coluna de EAN traz, para boa parte dos itens, só um número
 * (`10000096`, `1010`). Ele continua sendo a chave interna do produto, mas também é
 * gravado como código de barras (tipo GTIN), sem SKU code: não há SKU embutida num
 * número que não é EAN-13. Só dígitos (1 a 40) e não tudo zero.
 */
export function numeroComoCodigoDeBarras(valor) {
  const codigo = String(valor ?? '');
  return /^\d{1,40}$/.test(codigo) && !/^0+$/.test(codigo) ? codigo : null;
}

/**
 * SKU code de um EAN-13 sem depender de prefixo cadastrado.
 *
 *     789 | 1033 | 87890 | 1     →  87890
 *     país | empresa | referência (5) | dígito verificador
 *
 * A referência do produto são os 5 dígitos antes do verificador (sem zeros à
 * esquerda). Só vale para EAN-13 com dígito verificador correto; devolve null
 * se a referência for toda de zeros.
 */
export function skuCodeDoEan(ean) {
  const codigo = String(ean ?? '');
  if (!/^\d{13}$/.test(codigo) || !digitoVerificadorValido(codigo)) return null;
  return codigo.slice(7, 12).replace(/^0+/, '') || null;
}

/**
 * Interpreta o valor de uma célula de "código de barras".
 *
 * @returns {{ codigo: string, tipo: string } | { erro: string }}
 */
function interpretarEstrito(valor) {
  const codigo = normalizarCodigoBarras(valor);
  if (!codigo) return { erro: 'VAZIO' };

  if (!/^\d+$/.test(codigo)) {
    return { erro: 'O código de barras só pode conter dígitos.' };
  }

  // Excel remove o zero à esquerda de EAN-13 lido como número. Reconstituir é
  // seguro: só completamos até um comprimento GTIN válido, e o dígito
  // verificador ainda precisa fechar depois disso.
  const candidatos = [codigo];
  if (codigo.length === 7) candidatos.push(codigo.padStart(8, '0'));
  if (codigo.length === 11) candidatos.push(codigo.padStart(12, '0'));
  if (codigo.length === 12) candidatos.push(codigo.padStart(13, '0'));
  if (codigo.length === 13) candidatos.push(codigo.padStart(14, '0'));

  for (const candidato of candidatos) {
    const tipo = TIPO_POR_COMPRIMENTO[candidato.length];
    if (tipo && digitoVerificadorValido(candidato)) {
      // GTIN-14 com zero à esquerda é o MESMO item do EAN-13 sem o zero.
      // Guardar sempre na forma de 13 é o que faz o leitor (que devolve 13)
      // casar com o cadastro.
      if (candidato.length === 14 && candidato.startsWith('0')) {
        return { codigo: candidato.slice(1), tipo: 'EAN13' };
      }
      return { codigo: candidato, tipo };
    }
  }

  // UPC-E (8 dígitos) que não fecha como EAN-8: guardado já expandido.
  const upcA = codigo.length === 8 ? expandirUpcE(codigo) : null;
  if (upcA) return { codigo: upcA, tipo: 'UPC' };

  if (!TIPO_POR_COMPRIMENTO[codigo.length]) {
    return {
      erro: `Um código de barras tem 8, 12, 13 ou 14 dígitos; este tem ${codigo.length}.`,
    };
  }
  return { erro: 'Dígito verificador não confere.' };
}

/**
 * Interpreta o valor de uma célula de "código de barras".
 *
 * Com `aceitarQualquer` (importações), número que não é GTIN válido — comprimento
 * estranho ou dígito verificador errado — NÃO é recusado: entra como tipo `GTIN` e
 * volta com `aviso` explicando o que estava fora do padrão. Só o que não é número
 * (ou é tudo zero) continua recusado. Quem cadastra à mão segue na regra estrita.
 *
 * @returns {{ codigo: string, tipo: string, aviso?: string } | { erro: string }}
 */
export function interpretarCodigoBarras(valor, { aceitarQualquer = false } = {}) {
  const resultado = interpretarEstrito(valor);
  if (!aceitarQualquer || !resultado.erro || resultado.erro === 'VAZIO') return resultado;

  const codigo = normalizarCodigoBarras(valor);
  if (/^\d{1,40}$/.test(codigo) && !/^0+$/.test(codigo)) {
    return { codigo, tipo: 'GTIN', aviso: resultado.erro };
  }
  return resultado;
}

export default {
  normalizarCodigoBarras, digitoVerificadorValido, interpretarCodigoBarras, expandirUpcE,
  eanDoCodigoDeProduto, numeroComoCodigoDeBarras, skuCodeDoEan,
};
