import { expandirUpcE } from '../../utils/codigoBarras.js';
import { PREFIXO_EAN_PADRAO, eanDaSku, skuDoEan } from '../../utils/prefixosEan.js';

/**
 * Resolução do código bipado (RN-10) — funções puras.
 *
 * As variantes abaixo são espelhadas no cliente em
 * `frontend/src/services/offline/catalogoCache.js` — mudar uma sem a outra
 * faz o aparelho e o servidor discordarem sobre o mesmo código.
 *
 * O acesso ao banco fica no repositório; aqui mora a decisão, que é o que
 * precisa ser testável linha a linha. Um erro nesta função não aparece como
 * exceção: aparece como estoque contado no produto errado, meses depois.
 */

/**
 * Limpa o que o leitor de código de barras acrescenta.
 *
 * Coletores emitem CR/LF ao final e alguns inserem espaço a cada bloco. O
 * caso não é hipotético: é a primeira coisa que quebra quando o aparelho do
 * cliente não é o do desenvolvedor.
 *
 * Não aplicamos `toUpperCase()`: código de produto do ERP pode ser
 * sensível a maiúsculas, e "normalizar" aqui casaria dois SKUs distintos.
 */
export function normalizarCodigo(codigo) {
  return String(codigo ?? '').replace(/\s+/g, '').trim();
}

/**
 * Só código de barras (ou SKU digitada) entra na contagem — QR code é ignorado
 * (decisão do usuário em 03/11/2026). O conteúdo de um QR é uma URL, um JSON
 * ou um texto com espaços, `:` e `/`; nenhum código de produto da base tem
 * isso (só letras, dígitos, `.`, `-` e `_`, até 25 caracteres). A mesma regra
 * existe no aparelho (`frontend/src/utils/leituraCodigo.js`); esta é a rede.
 */
const FORMATO_CODIGO = /^[0-9A-Za-z][0-9A-Za-z._-]{0,39}$/;

export function ehCodigoDeBarras(codigo) {
  const bruto = String(codigo ?? '').trim();
  return !/\s/.test(bruto) && FORMATO_CODIGO.test(bruto);
}

/**
 * Variações plausíveis do mesmo código físico.
 *
 * Um UPC-A de 12 dígitos e o EAN-13 correspondente diferem por um zero à
 * esquerda — o mesmo produto, a mesma etiqueta, dois números. Se o cadastro
 * tem um e o coletor devolve o outro, a leitura viraria pendência sem
 * necessidade, e o gestor gastaria a tarde vinculando à mão.
 */
export function variantesDeCodigo(codigo, prefixosEan = []) {
  const base = normalizarCodigo(codigo);
  if (!base) return [];

  const variantes = new Set([base]);

  if (/^\d{12}$/.test(base)) variantes.add(`0${base}`);         // UPC-A → EAN-13
  if (/^\d{7}$/.test(base)) variantes.add(`0${base}`);          // 7 dígitos → EAN-8
  if (/^0\d{12}$/.test(base)) variantes.add(base.slice(1));     // EAN-13 → UPC-A
  if (/^0\d{7}$/.test(base)) variantes.add(base.slice(1));      // EAN-8 → 7 dígitos
  if (/^\d{13}$/.test(base)) variantes.add(`0${base}`);         // EAN-13 → GTIN-14
  if (/^0\d{13}$/.test(base)) variantes.add(base.slice(1));     // GTIN-14 → EAN-13

  // UPC-E → UPC-A (e o EAN-13 correspondente), que é como o cadastro guarda.
  const upcA = expandirUpcE(base);
  if (upcA) {
    variantes.add(upcA);
    variantes.add(`0${upcA}`);
  }

  // SKU embutida no EAN pelo prefixo cadastrado na loja. Entra POR ÚLTIMO: um EAN
  // cadastrado ou uma SKU igual ao código lido sempre vencem a regra.
  const skuEmbutida = skuDoEan(base, prefixosEan);
  if (skuEmbutida) variantes.add(skuEmbutida);

  // O caminho inverso: SKU curta digitada ("04003") → o EAN que a contém ("7891033|04003|2").
  // Produto cadastrado com o EAN como código não tem a SKU curta guardada em lugar nenhum, então
  // sem isto ela nunca era achada. Também por ÚLTIMO: código igual ao digitado sempre vence.
  if (/^\d{1,5}$/.test(base)) {
    for (const prefixo of new Set([...prefixosEan, PREFIXO_EAN_PADRAO])) {
      const ean = eanDaSku(base, prefixo);
      if (ean) variantes.add(ean);
    }
  }

  return [...variantes];
}

/** Todos os códigos a consultar de uma vez, sem repetição. */
export function codigosParaConsulta(leituras, prefixosEan = []) {
  const codigos = new Set();
  for (const leitura of leituras) {
    for (const variante of variantesDeCodigo(leitura.codigo_lido, prefixosEan)) codigos.add(variante);
  }
  return [...codigos];
}

/**
 * Aplica o mapa de resolução às leituras.
 *
 * Regra que não se negocia: leitura não resolvida NÃO é descartada. Ela é
 * gravada com `produto_id = NULL` e status `PRODUTO_NAO_ENCONTRADO`, e vai
 * para a fila de pendências. Perder a leitura seria perder estoque contado —
 * o auditor bipou, o produto existe fisicamente na prateleira, e o sistema
 * fingir que nada aconteceu é o pior desfecho possível.
 *
 * @param {object[]} leituras  { client_uuid, codigo_lido, quantidade, tipo_entrada, lido_em }
 * @param {Map<string, {produto_id, fator_conversao}>} mapa
 * @returns {object[]} leituras enriquecidas, prontas para gravação
 */
export function resolverLeituras(leituras, mapa, prefixosEan = []) {
  return leituras.map((leitura) => {
    const achado = primeiroAchado(leitura.codigo_lido, mapa, prefixosEan);

    if (!achado) {
      return {
        ...leitura,
        codigo_lido: normalizarCodigo(leitura.codigo_lido),
        produto_id: null,
        fator_conversao: 1,
        status: 'PRODUTO_NAO_ENCONTRADO',
      };
    }

    return {
      ...leitura,
      codigo_lido: normalizarCodigo(leitura.codigo_lido),
      produto_id: achado.produto_id,
      // O fator vem do código bipado, não do produto: bipar a caixa fechada
      // (DUN-14, fator 12) soma 12 unidades; bipar a unidade soma 1.
      fator_conversao: achado.fator_conversao ?? 1,
      status: 'APLICADO',
    };
  });
}

function primeiroAchado(codigo, mapa, prefixosEan) {
  for (const variante of variantesDeCodigo(codigo, prefixosEan)) {
    const achado = mapa.get(variante);
    if (achado) return achado;
  }
  return null;
}

/**
 * Remove leituras repetidas dentro do mesmo lote.
 *
 * O `UNIQUE (contagem_id, client_uuid)` já protegeria o banco, mas manter o
 * duplicado aqui produziria uma resposta errada ao cliente: o mesmo UUID
 * apareceria em `aceitos` e em `duplicados` ao mesmo tempo.
 */
export function deduplicarLote(leituras) {
  const vistos = new Set();
  const unicas = [];
  const repetidas = [];

  for (const leitura of leituras) {
    if (vistos.has(leitura.client_uuid)) {
      repetidas.push(leitura.client_uuid);
      continue;
    }
    vistos.add(leitura.client_uuid);
    unicas.push(leitura);
  }

  return { unicas, repetidas };
}

export default {
  normalizarCodigo,
  ehCodigoDeBarras,
  variantesDeCodigo,
  codigosParaConsulta,
  resolverLeituras,
  deduplicarLote,
};
