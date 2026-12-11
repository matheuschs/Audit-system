/**
 * Mapeamento de colunas do arquivo → campos do sistema (RN-01).
 *
 * O sistema nunca depende dos nomes de coluna do ERP. O gestor confirma o
 * mapeamento numa tela; este módulo apenas SUGERE, a partir de sinônimos
 * conhecidos, para que o caso comum não exija trabalho manual.
 *
 * A sugestão nunca é aplicada sozinha — o arquivo passa pela validação e o
 * gestor vê o resultado antes de qualquer coisa ser gravada.
 *
 * Os sinônimos vêm de `planilhaPadrao.js`, os MESMOS da importação de SKUs —
 * a planilha modelo serve nas duas.
 */

import { SINONIMOS } from './planilhaPadrao.js';

export const CAMPOS = Object.freeze({
  codigo_produto: {
    rotulo: 'SKU (código do produto)',
    obrigatorio: true,
    tipo: 'texto',
    sinonimos: SINONIMOS.sku,
  },
  codigo_barras: {
    rotulo: 'EAN/GTIN',
    obrigatorio: false,
    tipo: 'texto',
    sinonimos: SINONIMOS.ean,
  },
  descricao: {
    rotulo: 'Nome do produto',
    obrigatorio: false,
    tipo: 'texto',
    sinonimos: SINONIMOS.descricao,
  },
  quantidade: {
    rotulo: 'Saldo (quantidade em estoque)',
    obrigatorio: true,
    tipo: 'decimal',
    sinonimos: SINONIMOS.saldo,
  },
  custo_unitario: {
    rotulo: 'Custo unitário',
    obrigatorio: false,
    tipo: 'decimal',
    sinonimos: SINONIMOS.custo,
  },
  preco_venda: {
    rotulo: 'Preço de venda',
    obrigatorio: false,
    tipo: 'decimal',
    sinonimos: SINONIMOS.preco,
  },
  estoque_minimo: {
    rotulo: 'Estoque mínimo',
    obrigatorio: false,
    tipo: 'decimal',
    sinonimos: ['estoqueminimo', 'minimo', 'estmin', 'qtdminima'],
  },
  estoque_maximo: {
    rotulo: 'Estoque máximo',
    obrigatorio: false,
    tipo: 'decimal',
    sinonimos: ['estoquemaximo', 'maximo', 'estmax', 'qtdmaxima'],
  },
});

export const CAMPOS_OBRIGATORIOS = Object.entries(CAMPOS)
  .filter(([, def]) => def.obrigatorio)
  .map(([campo]) => campo);

/**
 * Colunas que costumam existir no arquivo mas NÃO devem virar quantidade.
 * "Total a Custo" contém dinheiro, não unidades; casar por engano produziria
 * um estoque teórico completamente errado — e plausível.
 */
const ARMADILHAS = ['total', 'totalcusto', 'totalvenda', 'totalacusto', 'totalavenda',
                    'valortotal', 'subtotal'];

/**
 * Casamento parcial só entre nomes com pelo menos isto de caracteres. Sem o
 * piso, o sinônimo curto "cod" casava por prefixo com "Cód. Barras" e o
 * código de barras virava o código do produto.
 */
const MINIMO_PREFIXO = 4;

/** Remove acentos, espaços e pontuação para comparar nomes de coluna. */
export function normalizarNome(nome) {
  return String(nome ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // marcas de acentuação separadas pelo NFD
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Sugere o mapeamento a partir dos nomes das colunas.
 * @param {string[]} colunas
 * @returns {{ mapa: Record<string,string>, nao_mapeadas: string[], faltando: string[] }}
 */
export function sugerirMapeamento(colunas) {
  const mapa = {};
  const usadas = new Set();

  // Duas passadas: primeiro os casamentos exatos, depois os parciais. Sem
  // isso, "CUSTO" poderia ser capturado por "custo_unitario" via prefixo
  // antes de "CUSTO MEDIO" achar seu campo exato.
  for (const [campo, definicao] of Object.entries(CAMPOS)) {
    const encontrada = colunas.find(
      (coluna) => !usadas.has(coluna) && definicao.sinonimos.includes(normalizarNome(coluna)),
    );
    if (encontrada) {
      mapa[encontrada] = campo;
      usadas.add(encontrada);
    }
  }

  for (const [campo, definicao] of Object.entries(CAMPOS)) {
    if (Object.values(mapa).includes(campo)) continue;

    const encontrada = colunas.find((coluna) => {
      if (usadas.has(coluna)) return false;
      const normalizada = normalizarNome(coluna);
      if (ARMADILHAS.includes(normalizada)) return false;
      if (normalizada.length < MINIMO_PREFIXO) return false;
      return definicao.sinonimos.some(
        (s) => s.length >= MINIMO_PREFIXO && (normalizada.startsWith(s) || s.startsWith(normalizada)),
      );
    });

    if (encontrada) {
      mapa[encontrada] = campo;
      usadas.add(encontrada);
    }
  }

  const mapeados = new Set(Object.values(mapa));
  return {
    mapa,
    nao_mapeadas: colunas.filter((c) => !usadas.has(c)),
    faltando: CAMPOS_OBRIGATORIOS.filter((c) => !mapeados.has(c)),
  };
}

/**
 * Valida um mapeamento informado pelo gestor.
 * @returns {string[]} lista de problemas; vazia se estiver correto
 */
export function validarMapeamento(mapa, colunas) {
  const problemas = [];
  const destinos = Object.values(mapa ?? {});

  for (const obrigatorio of CAMPOS_OBRIGATORIOS) {
    if (!destinos.includes(obrigatorio)) {
      problemas.push(`O campo "${CAMPOS[obrigatorio].rotulo}" não foi mapeado.`);
    }
  }

  for (const [coluna, campo] of Object.entries(mapa ?? {})) {
    if (!CAMPOS[campo]) {
      problemas.push(`Campo do sistema desconhecido: "${campo}".`);
    }
    if (colunas?.length && !colunas.includes(coluna)) {
      problemas.push(`A coluna "${coluna}" não existe no arquivo.`);
    }
  }

  const duplicados = destinos.filter((c, i) => destinos.indexOf(c) !== i);
  for (const campo of new Set(duplicados)) {
    problemas.push(`O campo "${CAMPOS[campo]?.rotulo ?? campo}" foi mapeado mais de uma vez.`);
  }

  return problemas;
}

/**
 * Converte uma linha do arquivo em objeto do sistema, usando o mapeamento.
 * Colunas não mapeadas vão para `dados_extras` — nada do arquivo se perde.
 */
export function aplicarMapeamento(campos, cabecalho, mapa) {
  const item = {};
  const extras = {};

  cabecalho.forEach((coluna, indice) => {
    const valor = campos[indice] ?? '';
    const destino = mapa[coluna];

    if (destino) item[destino] = valor;
    else if (String(valor).trim() !== '') extras[coluna] = valor;
  });

  return { item, extras };
}

export default {
  CAMPOS,
  CAMPOS_OBRIGATORIOS,
  normalizarNome,
  sugerirMapeamento,
  validarMapeamento,
  aplicarMapeamento,
};
