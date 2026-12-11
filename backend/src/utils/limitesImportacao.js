import { createInflateRaw } from 'node:zlib';

import env from '../config/env.js';
import { RegraNegocioError } from '../errors/AppError.js';

/**
 * Tetos das importações de planilha.
 *
 * Planilha é entrada hostil como qualquer outra: um `.xlsx` de poucos KB pode
 * descompactar para gigabytes ("zip bomb") e uma planilha comum pode ter
 * milhões de linhas. Sem teto, um arquivo só esgota a memória da API para
 * todos os usuários.
 */

/** Chamado a cada linha de dados lida: a leitura para no teto, sem varrer o resto. */
export function garantirTetoDeLinhas(indice) {
  if (indice > env.IMPORTACAO_MAX_LINHAS) {
    throw new RegraNegocioError(
      'IMPORTACAO_MUITO_GRANDE',
      `A planilha tem mais de ${env.IMPORTACAO_MAX_LINHAS.toLocaleString('pt-BR')} linhas. `
        + 'Divida o arquivo em partes menores e importe uma de cada vez.',
    );
  }
}

const ASSINATURA_FIM_DIRETORIO = 0x06054b50;
const ASSINATURA_ENTRADA = 0x02014b50;
const ASSINATURA_ENTRADA_LOCAL = 0x04034b50;
// Espaço permitido entre o fim dos dados de uma entrada e a seguinte: nada, ou
// o data descriptor (12 bytes, 16 com a assinatura opcional).
const TAMANHOS_DATA_DESCRIPTOR = [0, 12, 16];
const MAX_ENTRADAS_ZIP = 2000;
// Um .xlsx de verdade comprime bem (texto, ~10x a 30x). Razão acima disso, num
// arquivo grande, é o formato de uma bomba.
const RAZAO_MAXIMA = 200;

/**
 * Lê o DIRETÓRIO CENTRAL do zip, sem descompactar nada. Zip64 (campos
 * 0xFFFFFFFF) é recusado — nenhuma planilha de negócio precisa dele.
 *
 * @returns {{ erro: string }|{ deslocamento: number, entradas: Array<{compactado:number, real:number, metodo:number, local:number}> }}
 */
function lerDiretorioCentral(buffer) {
  // O registro de fim do diretório fica nos últimos 22 bytes + comentário (≤ 64 KB).
  const inicioBusca = Math.max(0, buffer.length - 22 - 65535);
  let fim = -1;
  for (let i = buffer.length - 22; i >= inicioBusca; i -= 1) {
    if (buffer.readUInt32LE(i) === ASSINATURA_FIM_DIRETORIO) {
      fim = i;
      break;
    }
  }
  if (fim < 0) return { erro: 'O arquivo .xlsx está corrompido.' };

  const totalEntradas = buffer.readUInt16LE(fim + 10);
  const tamanhoDiretorio = buffer.readUInt32LE(fim + 12);
  const deslocamento = buffer.readUInt32LE(fim + 16);

  if (totalEntradas === 0xffff || tamanhoDiretorio === 0xffffffff || deslocamento === 0xffffffff) {
    return { erro: 'O arquivo .xlsx usa um formato de zip não suportado.' };
  }
  if (totalEntradas > MAX_ENTRADAS_ZIP) return { erro: 'O arquivo .xlsx tem estrutura interna grande demais.' };

  const entradas = [];
  let cursor = deslocamento;
  for (let n = 0; n < totalEntradas; n += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== ASSINATURA_ENTRADA) {
      return { erro: 'O arquivo .xlsx está corrompido.' };
    }
    const compactado = buffer.readUInt32LE(cursor + 20);
    const real = buffer.readUInt32LE(cursor + 24);
    if (compactado === 0xffffffff || real === 0xffffffff) {
      return { erro: 'O arquivo .xlsx usa um formato de zip não suportado.' };
    }
    entradas.push({
      compactado,
      real,
      metodo: buffer.readUInt16LE(cursor + 10),
      local: buffer.readUInt32LE(cursor + 42),
    });

    const nome = buffer.readUInt16LE(cursor + 28);
    const extra = buffer.readUInt16LE(cursor + 30);
    const comentario = buffer.readUInt16LE(cursor + 32);
    cursor += 46 + nome + extra + comentario;
  }
  return { entradas, deslocamento };
}

/**
 * Recusa a bomba DECLARADA: tamanho total descompactado, quantidade de entradas
 * e razão de compressão fora do razoável, lidos do diretório central.
 *
 * Limite conhecido: um zip pode MENTIR no diretório central — quem confere o
 * tamanho de verdade é `motivoDeRecusaPelaDescompactacaoReal`.
 *
 * @returns {string|null} motivo da recusa, ou `null` se o arquivo é aceitável
 */
export function motivoDeRecusaDoXlsx(buffer) {
  const limiteBytes = env.IMPORTACAO_XLSX_MAX_DESCOMPACTADO_MB * 1024 * 1024;
  const diretorio = lerDiretorioCentral(buffer);
  if (diretorio.erro) return diretorio.erro;

  let descompactado = 0;
  let compactado = 0;
  for (const entrada of diretorio.entradas) {
    compactado += entrada.compactado;
    descompactado += entrada.real;
    if (descompactado > limiteBytes) {
      return `O conteúdo do arquivo .xlsx, descompactado, passa de ${env.IMPORTACAO_XLSX_MAX_DESCOMPACTADO_MB} MB.`;
    }
  }

  // Razão só importa quando o volume é relevante: arquivo minúsculo pode comprimir muito.
  if (descompactado > 20 * 1024 * 1024 && descompactado / Math.max(compactado, 1) > RAZAO_MAXIMA) {
    return 'O arquivo .xlsx tem uma taxa de compressão incompatível com uma planilha.';
  }
  return null;
}

/** Descompacta em fluxo, só contando bytes: para assim que passa do teto. */
function contarDescompactado(dados, teto) {
  return new Promise((resolver) => {
    const inflador = createInflateRaw();
    let total = 0;
    inflador.on('data', (pedaco) => {
      total += pedaco.length;
      if (total > teto) {
        inflador.destroy();
        resolver({ total, excedeu: true });
      }
    });
    inflador.on('end', () => resolver({ total }));
    inflador.on('error', () => resolver({ corrompido: true }));
    inflador.end(dados);
  });
}

/**
 * Confere o tamanho REAL após descompactar, entrada por entrada, sem guardar o
 * conteúdo: um zip que declara 2 KB no diretório central e entrega 60 MB passa
 * em `motivoDeRecusaDoXlsx`, e o parser só o descobriria depois de ocupar a
 * memória. O custo é limitado: a contagem para no teto.
 *
 * @returns {Promise<string|null>}
 */
export async function motivoDeRecusaPelaDescompactacaoReal(buffer) {
  const limiteBytes = env.IMPORTACAO_XLSX_MAX_DESCOMPACTADO_MB * 1024 * 1024;
  const diretorio = lerDiretorioCentral(buffer);
  if (diretorio.erro) return diretorio.erro;

  // Cada entrada começa onde a anterior termina (mais o data descriptor, se
  // houver). O leitor em streaming do exceljs percorre os cabeçalhos locais em
  // sequência e ignora o diretório central: uma entrada que só existe no
  // arquivo, sem registro no diretório, escaparia da contagem abaixo.
  const ordenadas = [...diretorio.entradas].sort((a, b) => a.local - b.local);
  let proximo = 0;
  const trechos = [];
  for (const entrada of ordenadas) {
    const lacuna = entrada.local - proximo;
    if (!TAMANHOS_DATA_DESCRIPTOR.includes(lacuna) || (proximo === 0 && lacuna !== 0)) {
      return 'O arquivo .xlsx tem uma estrutura interna inesperada.';
    }
    const { local } = entrada;
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== ASSINATURA_ENTRADA_LOCAL) {
      return 'O arquivo .xlsx está corrompido.';
    }
    const inicio = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    trechos.push({ entrada, inicio });
    proximo = inicio + entrada.compactado;
  }
  if (!TAMANHOS_DATA_DESCRIPTOR.includes(diretorio.deslocamento - proximo)) {
    return 'O arquivo .xlsx tem uma estrutura interna inesperada.';
  }

  let restante = limiteBytes;
  for (const { entrada, inicio } of trechos) {
    if (entrada.metodo !== 8) continue; // armazenada: o tamanho é o do próprio dado
    const dados = buffer.subarray(inicio, inicio + entrada.compactado);

    const lido = await contarDescompactado(dados, restante);
    if (lido.excedeu) {
      return `O conteúdo do arquivo .xlsx, descompactado, passa de ${env.IMPORTACAO_XLSX_MAX_DESCOMPACTADO_MB} MB.`;
    }
    if (lido.corrompido || lido.total !== entrada.real) return 'O arquivo .xlsx está corrompido.';
    restante -= lido.total;
  }
  return null;
}

export default { garantirTetoDeLinhas, motivoDeRecusaDoXlsx, motivoDeRecusaPelaDescompactacaoReal };
