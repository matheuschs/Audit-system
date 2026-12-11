import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { createInterface } from 'node:readline';

import { garantirTetoDeLinhas } from '../../utils/limitesImportacao.js';

/**
 * Parser de CSV.
 *
 * Escrito à mão, e não com biblioteca, por três motivos concretos:
 * o formato exigido é pequeno, o arquivo precisa ser lido em stream (um XLSX
 * de 80 mil linhas em memória derruba o container — risco R-08), e o
 * comportamento em caso de linha malformada precisa ser nosso, não da lib:
 * a linha vira erro identificado, não é descartada em silêncio.
 *
 * Suporta aspas duplas, delimitador dentro de aspas, aspas escapadas ("")
 * e quebra de linha dentro de campo entre aspas.
 *
 * Encoding: UTF-8 quando o arquivo é UTF-8 válido; senão Windows-1252/Latin-1,
 * que é o que o Excel brasileiro grava em "CSV (separado por vírgulas)". Sem
 * isso, "Descrição" chegava como "Descri�o", não casava com coluna nenhuma e
 * a importação recusava o arquivo inteiro por "coluna obrigatória ausente".
 */

const BOM = '﻿';

/** Quantos bytes do início do arquivo bastam para decidir o encoding. */
const AMOSTRA_ENCODING = 256 * 1024;

/**
 * UTF-8 se o começo do arquivo decodifica sem erro como UTF-8; `latin1` caso
 * contrário. `stream: true` para um caractere multibyte cortado no fim da
 * amostra não ser confundido com byte inválido.
 */
export async function detectarEncoding(caminho) {
  const arquivo = await open(caminho, 'r');
  try {
    const buffer = Buffer.alloc(AMOSTRA_ENCODING);
    const { bytesRead } = await arquivo.read(buffer, 0, AMOSTRA_ENCODING, 0);
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytesRead), { stream: true });
      return 'utf-8';
    } catch {
      return 'latin1';
    }
  } finally {
    await arquivo.close();
  }
}

/**
 * Divide uma linha de CSV respeitando aspas.
 * @returns {{ campos: string[], aberto: boolean }} `aberto` indica que a linha
 *          terminou dentro de aspas — o campo continua na linha seguinte.
 */
export function dividirLinha(linha, delimitador = ';', estadoInicial = null) {
  const campos = estadoInicial?.campos ?? [];
  let atual = estadoInicial?.atual ?? '';
  let dentroDeAspas = estadoInicial?.dentroDeAspas ?? false;

  for (let i = 0; i < linha.length; i += 1) {
    const caractere = linha[i];

    if (dentroDeAspas) {
      if (caractere === '"') {
        // "" dentro de aspas é uma aspa literal.
        if (linha[i + 1] === '"') {
          atual += '"';
          i += 1;
        } else {
          dentroDeAspas = false;
        }
      } else {
        atual += caractere;
      }
      continue;
    }

    if (caractere === '"' && atual.trim() === '') {
      dentroDeAspas = true;
      atual = '';
      continue;
    }

    if (caractere === delimitador) {
      campos.push(atual.trim());
      atual = '';
      continue;
    }

    atual += caractere;
  }

  if (dentroDeAspas) {
    // Campo continua na próxima linha; preserva a quebra.
    return { campos, atual: `${atual}\n`, dentroDeAspas: true, aberto: true };
  }

  campos.push(atual.trim());
  return { campos, aberto: false };
}

/**
 * Detecta o delimitador contando ocorrências fora de aspas no cabeçalho.
 * Um cabeçalho "CODIGO;DESCRICAO;SALDO" tem 2 pontos e vírgula e 0 vírgulas.
 */
export function detectarDelimitador(linhaCabecalho) {
  const candidatos = [';', ',', '\t', '|'];
  let melhor = ';';
  let maior = 0;

  for (const delimitador of candidatos) {
    const { campos } = dividirLinha(linhaCabecalho, delimitador);
    if (campos.length > maior) {
      maior = campos.length;
      melhor = delimitador;
    }
  }
  return melhor;
}

/**
 * Lê o arquivo em stream e emite uma linha por vez.
 *
 * @param {string} caminho
 * @param {{ delimitador?: string, encoding?: BufferEncoding, linhaCabecalho?: number }} opcoes
 * @yields {{ numero: number, campos: string[], cabecalho: string[] }}
 */
export async function* lerLinhas(caminho, opcoes = {}) {
  const { linhaCabecalho = 1 } = opcoes;
  const encoding = opcoes.encoding ?? await detectarEncoding(caminho);

  const stream = createReadStream(caminho, { encoding });
  const leitor = createInterface({ input: stream, crlfDelay: Infinity });

  let delimitador = opcoes.delimitador ?? null;
  let cabecalho = null;
  let numeroFisico = 0;
  let numeroLogico = 0;
  let pendente = null;

  try {
    for await (const bruta of leitor) {
      numeroFisico += 1;
      const linha = numeroFisico === 1 ? bruta.replace(BOM, '') : bruta;

      if (numeroFisico < linhaCabecalho) continue;

      if (!delimitador) delimitador = detectarDelimitador(linha);

      const resultado = dividirLinha(linha, delimitador, pendente);

      if (resultado.aberto) {
        // Campo com quebra de linha entre aspas: acumula e segue.
        pendente = resultado;
        continue;
      }
      pendente = null;

      if (!cabecalho) {
        cabecalho = resultado.campos.map((c) => c.replace(BOM, '').trim());
        continue;
      }

      // Linha inteiramente vazia (comum no fim do arquivo) não é erro.
      if (resultado.campos.every((c) => c === '')) continue;

      numeroLogico += 1;
      garantirTetoDeLinhas(numeroLogico);
      yield { numero: numeroFisico, indice: numeroLogico, campos: resultado.campos, cabecalho };
    }

    if (pendente) {
      // O arquivo terminou com aspas abertas: o conteúdo restante ainda é dado.
      numeroLogico += 1;
      yield {
        numero: numeroFisico,
        indice: numeroLogico,
        campos: pendente.campos.concat(pendente.atual ?? ''),
        cabecalho: cabecalho ?? [],
        aspasNaoFechadas: true,
      };
    }
  } finally {
    leitor.close();
    stream.destroy();
  }
}

/**
 * Lê apenas a linha de cabeçalho.
 *
 * Separado de `lerLinhas` porque um arquivo com cabeçalho e nenhuma linha de
 * dados ainda precisa mostrar as colunas na tela de mapeamento — se
 * dependêssemos do primeiro yield de dados, esse arquivo apareceria sem
 * colunas e o gestor não entenderia o motivo.
 */
export async function lerCabecalho(caminho, { encoding: encodingInformado, linhaCabecalho = 1, delimitador } = {}) {
  const encoding = encodingInformado ?? await detectarEncoding(caminho);
  const stream = createReadStream(caminho, { encoding });
  const leitor = createInterface({ input: stream, crlfDelay: Infinity });

  let numero = 0;
  try {
    for await (const bruta of leitor) {
      numero += 1;
      if (numero < linhaCabecalho) continue;

      const linha = bruta.replace(BOM, '');
      const separador = delimitador ?? detectarDelimitador(linha);
      const { campos } = dividirLinha(linha, separador);
      return { colunas: campos.map((c) => c.replace(BOM, '').trim()), delimitador: separador };
    }
    return { colunas: [], delimitador: delimitador ?? ';' };
  } finally {
    leitor.close();
    stream.destroy();
  }
}

/** Lê o cabeçalho e as primeiras linhas, para a tela de mapeamento. */
export async function lerAmostra(caminho, { limite = 10, ...opcoes } = {}) {
  const { colunas, delimitador } = await lerCabecalho(caminho, opcoes);

  const amostra = [];
  for await (const linha of lerLinhas(caminho, { ...opcoes, delimitador })) {
    amostra.push(linha.campos);
    if (amostra.length >= limite) break;
  }

  return { colunas, delimitador, amostra };
}

export default {
  lerLinhas, lerAmostra, lerCabecalho, dividirLinha, detectarDelimitador, detectarEncoding,
};
