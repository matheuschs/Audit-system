import { stat } from 'node:fs/promises';

import ExcelJS from 'exceljs';

import { getLogger } from '../../config/logger.js';
import { garantirTetoDeLinhas } from '../../utils/limitesImportacao.js';
import { NumeroDaPlanilha } from '../../utils/numero.js';

/**
 * Parser de XLSX em modo streaming, com rede de segurança.
 *
 * `WorkbookReader` lê linha a linha em vez de carregar a planilha inteira na
 * memória — um arquivo de 80 mil linhas derrubaria o container no modo normal
 * (risco R-08). Esse continua sendo o caminho principal.
 *
 * **Por que existe um fallback.** O `WorkbookReader` do exceljs 4.4.0 perde
 * entradas do zip quando `xl/workbook.xml` é a ÚLTIMA delas: ele adia as
 * planilhas para arquivo temporário e, ao processá-las depois, `this.model`
 * ainda está indefinido — `Cannot read properties of undefined (reading
 * 'sheets')`. Medido nesta base: ~70% de falha, de forma não determinística,
 * no mesmo arquivo.
 *
 * Planilhas geradas pelo Excel e pelo LibreOffice põem `xl/workbook.xml` no
 * começo do zip e por isso nunca caíram nisso — é por isso que a importação de
 * saldo funcionava. Quem põe esse arquivo no fim é o PRÓPRIO exceljs: o
 * modelo de importação de SKUs que o sistema oferece para baixar era recusado
 * pelo sistema que o gerou.
 *
 * O fallback carrega a planilha em memória, o que é exatamente o que o modo
 * streaming existe para evitar — por isso só vale para arquivo pequeno
 * (`LIMITE_FALLBACK_MB`) e só depois de o streaming ter falhado. Acima disso o
 * erro original volta, em vez de trocar um 500 por um container derrubado.
 *
 * Cuidado específico com Excel: uma célula pode chegar como número, string,
 * data, fórmula (`{ formula, result }`) ou rich text (`{ richText: [...] }`).
 * `valorDaCelula` normaliza tudo para string antes de qualquer conversão —
 * exceto o número decimal nativo, que vira `NumeroDaPlanilha` (uma string
 * que lembra o número) para não ser reinterpretado com o separador decimal
 * do CSV.
 */

/**
 * Teto do fallback em memória. 8 MB de XLSX comprimido comportam bem mais de
 * 100 mil linhas de texto — cobre qualquer catálogo real, e mantém o pico de
 * memória num patamar que o container aguenta.
 */
const LIMITE_FALLBACK_MB = 8;

export function valorDaCelula(valor) {
  if (valor === null || valor === undefined) return '';

  if (typeof valor === 'object') {
    // Fórmula: interessa o resultado calculado, não a expressão.
    if ('result' in valor) return valorDaCelula(valor.result);
    if ('richText' in valor) return valor.richText.map((t) => t.text).join('');
    if ('text' in valor) return String(valor.text);
    if (valor instanceof Date) return valor.toISOString();
    if ('error' in valor) return '';
    return '';
  }

  if (typeof valor === 'number') {
    // Evita notação científica em códigos longos (ex.: EAN lido como número).
    return Number.isInteger(valor) ? valor.toFixed(0) : new NumeroDaPlanilha(valor);
  }

  return String(valor).trim();
}

/** Extrai os campos de uma linha, no formato dos dois modos de leitura. */
function camposDaLinha(linha) {
  // `values` é 1-indexado no ExcelJS: a posição 0 é sempre vazia.
  const valores = Array.isArray(linha.values) ? linha.values.slice(1) : [];
  return valores.map(valorDaCelula);
}

async function* percorrerEmStream(caminho, { aba } = {}) {
  const leitor = new ExcelJS.stream.xlsx.WorkbookReader(caminho, {
    entries: 'emit',
    sharedStrings: 'cache',
    worksheets: 'emit',
    styles: 'ignore',
  });

  for await (const planilha of leitor) {
    if (aba && planilha.name !== aba) continue;

    let numero = 0;
    for await (const linha of planilha) {
      numero += 1;
      yield { numero, campos: camposDaLinha(linha) };
    }

    // Só a primeira aba (ou a solicitada) é lida.
    break;
  }
}

/**
 * Leitura em memória — a rede de segurança descrita no topo do arquivo.
 *
 * `includeEmpty: true` mantém a numeração densa e igual à do modo streaming:
 * sem isso, uma linha em branco no meio da planilha faria os dois caminhos
 * reportarem números de linha diferentes para o mesmo arquivo, e a mensagem
 * de erro apontaria para a linha errada na tela do usuário.
 */
async function* percorrerNaMemoria(caminho, { aba } = {}) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(caminho);

  const planilha = aba ? workbook.getWorksheet(aba) : workbook.worksheets[0];
  if (!planilha) return;

  const linhas = [];
  planilha.eachRow({ includeEmpty: true }, (linha, numero) => {
    linhas.push({ numero, campos: camposDaLinha(linha) });
  });

  yield* linhas;
}

async function* percorrer(caminho, opcoes = {}) {
  let emitidas = 0;

  try {
    for await (const linha of percorrerEmStream(caminho, opcoes)) {
      emitidas += 1;
      yield linha;
    }
    return;
  } catch (erro) {
    // Na falha conhecida do exceljs o erro estoura ANTES da primeira linha
    // (ao resolver a aba, não ao ler células). Se já entregamos linha, repetir
    // do zero as duplicaria — nesse caso o erro sobe, sem fallback.
    if (emitidas > 0) throw erro;

    const bytes = (await stat(caminho)).size;
    if (bytes > LIMITE_FALLBACK_MB * 1024 * 1024) throw erro;

    getLogger().warn(
      { erro: erro.message, bytes, caminho },
      'leitura XLSX em streaming falhou; relendo a planilha em memória',
    );
  }

  yield* percorrerNaMemoria(caminho, opcoes);
}

/**
 * Lê o arquivo e emite uma linha por vez, no mesmo formato do parser de CSV,
 * para que o resto da importação não precise saber a origem.
 */
export async function* lerLinhas(caminho, opcoes = {}) {
  const { linhaCabecalho = 1 } = opcoes;
  let cabecalho = null;
  let indice = 0;

  for await (const linha of percorrer(caminho, opcoes)) {
    if (linha.numero < linhaCabecalho) continue;

    if (!cabecalho) {
      // Linhas em branco ANTES do cabeçalho são ignoradas nos dois modos de
      // leitura (o streaming nem as emite; o fallback em memória, sim).
      if (linhaVazia(linha.campos)) continue;
      cabecalho = linha.campos.map((c) => String(c).trim());
      continue;
    }

    if (linhaVazia(linha.campos)) continue;

    indice += 1;
    garantirTetoDeLinhas(indice);
    yield { numero: linha.numero, indice, campos: linha.campos, cabecalho };
  }
}

export async function lerCabecalho(caminho, opcoes = {}) {
  const { linhaCabecalho = 1 } = opcoes;

  for await (const linha of percorrer(caminho, opcoes)) {
    if (linha.numero < linhaCabecalho || linhaVazia(linha.campos)) continue;
    return { colunas: linha.campos.map((c) => String(c).trim()) };
  }
  return { colunas: [] };
}

function linhaVazia(campos) {
  return campos.every((c) => String(c).trim() === '');
}

export async function lerAmostra(caminho, { limite = 10, ...opcoes } = {}) {
  const { colunas } = await lerCabecalho(caminho, opcoes);

  const amostra = [];
  for await (const linha of lerLinhas(caminho, opcoes)) {
    amostra.push(linha.campos);
    if (amostra.length >= limite) break;
  }

  return { colunas, amostra };
}

export default { lerLinhas, lerCabecalho, lerAmostra, valorDaCelula };
