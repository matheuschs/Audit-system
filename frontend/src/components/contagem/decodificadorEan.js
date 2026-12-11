/**
 * Decodificador de EAN-13, EAN-8, UPC-A e UPC-E a partir de pixels.
 *
 * Existe por um motivo específico: a `BarcodeDetector` API não existe em
 * nenhum navegador do iPhone (todo browser no iOS é WebKit, e o Safari não a
 * implementa). Sem este arquivo, metade da frota de aparelhos de uma loja
 * fica sem câmera — foi exatamente a limitação que o R-16 aceitou como
 * definitiva e que este módulo remove.
 *
 * Por que não uma biblioteca: o frontend não tem bundler nem dependência npm
 * (`docs/06-estrutura-de-pastas.md`). Trazer `zxing-wasm` significaria
 * commitar um WASM de ~1 MB e montar um pipeline de build para uma peça
 * opcional. As quatro simbologias que a auditoria precisa são de largura fixa
 * e todas têm dígito verificador — dá para decodificar bem em ~400 linhas.
 *
 * O algoritmo é o de casamento por LARGURA DE BARRA do ZXing, não por
 * contagem de módulos: mede a proporção entre as barras de cada dígito em vez
 * de assumir quantos pixels vale um módulo. É o que faz a leitura sobreviver
 * ao código impresso torto, à etiqueta amassada e à distância variável entre
 * a câmera e a prateleira — as três condições normais de um estoque.
 *
 * Nada aqui toca o DOM: entra luminância, sai string. É o que torna o módulo
 * testável linha a linha, sem navegador.
 */

/**
 * Os dez dígitos, como larguras de 4 barras alternadas que somam 7 módulos.
 *
 * Guardar largura em vez do desenho de bits (`0001101`) é o ponto do
 * algoritmo: `[3,2,1,1]` continua reconhecível quando o módulo mede 2,7 px
 * em vez de 3 px inteiros — e num quadro de câmera ele nunca mede inteiro.
 */
const PADROES_L = [
  [3, 2, 1, 1], [2, 2, 2, 1], [2, 1, 2, 2], [1, 4, 1, 1], [1, 1, 3, 2],
  [1, 2, 3, 1], [1, 1, 1, 4], [1, 3, 1, 2], [1, 2, 1, 3], [3, 1, 1, 2],
];

/**
 * O lado direito do código usa o padrão R, que é o complemento do L — e o
 * complemento tem exatamente as mesmas larguras de barra, só começando pela
 * cor oposta. Por isso `PADROES_L` serve aos dois lados e não existe uma
 * tabela R aqui: seria a mesma tabela.
 *
 * Já o padrão G (usado no lado esquerdo do EAN-13) é o L invertido, e é a
 * ALTERNÂNCIA entre L e G nos seis dígitos da esquerda que codifica o 13º
 * dígito — que não é impresso como barra em lugar nenhum.
 */
const PADROES_L_E_G = [...PADROES_L, ...PADROES_L.map((p) => [...p].reverse())];

const GUARDA_BORDA = [1, 1, 1];        // 101 — início e fim
const GUARDA_CENTRO = [1, 1, 1, 1, 1]; // 01010 — separa os dois blocos
const GUARDA_FIM_UPCE = [1, 1, 1, 1, 1, 1];

/**
 * Qual combinação de L/G na esquerda representa cada primeiro dígito.
 * Bit 5 = primeiro dígito lido, bit 0 = sexto. Ex.: 1 → LLGLGG → 0b001011.
 */
const PARIDADES_PRIMEIRO_DIGITO = [
  0x00, 0x0b, 0x0d, 0x0e, 0x13, 0x19, 0x1c, 0x15, 0x16, 0x1a,
];

/** No UPC-E a paridade codifica o sistema numérico E o dígito verificador. */
const PARIDADES_UPCE = [
  [0x38, 0x34, 0x32, 0x31, 0x2c, 0x26, 0x23, 0x2a, 0x29, 0x25],
  [0x07, 0x0b, 0x0d, 0x0e, 0x13, 0x19, 0x1c, 0x15, 0x16, 0x1a],
];

// Tolerâncias do casamento de padrão. Vêm do ZXing e são o resultado de anos
// de leitura em campo: apertar mais rejeita etiqueta boa em luz fraca, e
// afrouxar deixa passar dígito errado — que é o pior desfecho possível aqui.
const VARIANCIA_MEDIA_MAX = 0.48;
const VARIANCIA_INDIVIDUAL_MAX = 0.7;

const DESLOCAMENTO_LUMINANCIA = 3;   // 256 níveis → 32 baldes de histograma
const BALDES = 32;

const soma = (xs) => xs.reduce((s, x) => s + x, 0);

// ---------------------------------------------------------------------------
// Casamento de padrão
// ---------------------------------------------------------------------------

/**
 * O quanto estas larguras medidas destoam do padrão ideal.
 *
 * Normaliza pelo tamanho do módulo deduzido da própria medição, e não por um
 * valor fixo — é isso que deixa o mesmo código legível de perto e de longe.
 * Devolve `Infinity` quando qualquer barra isolada estourou a tolerância,
 * mesmo que a média fechasse: uma barra muito errada é leitura errada, não
 * leitura mediana.
 */
function variancia(contadores, padrao, varianciaIndividualMax) {
  const total = soma(contadores);
  const totalPadrao = soma(padrao);
  if (total < totalPadrao) return Infinity;

  const larguraModulo = total / totalPadrao;
  const maxIndividual = varianciaIndividualMax * larguraModulo;

  let acumulada = 0;
  for (let i = 0; i < contadores.length; i += 1) {
    const desvio = Math.abs(contadores[i] - padrao[i] * larguraModulo);
    if (desvio > maxIndividual) return Infinity;
    acumulada += desvio;
  }
  return acumulada / total;
}

/**
 * Mede as próximas `quantidade` barras alternadas a partir de `inicio`.
 * Devolve `null` se a linha acabar antes de completar o padrão.
 */
function medirBarras(linha, inicio, quantidade) {
  if (inicio >= linha.length) return null;

  const contadores = new Array(quantidade).fill(0);
  let branco = linha[inicio] === 0;
  let posicao = 0;
  let i = inicio;

  while (i < linha.length) {
    const preto = linha[i] === 1;
    if (preto !== branco) {
      contadores[posicao] += 1;
    } else {
      posicao += 1;
      if (posicao === quantidade) break;
      contadores[posicao] = 1;
      branco = !branco;
    }
    i += 1;
  }

  // Aceita terminar exatamente no fim da linha: a última barra do código pode
  // encostar na borda do recorte sem que a leitura esteja errada.
  const completo = posicao === quantidade || (posicao === quantidade - 1 && i === linha.length);
  return completo ? contadores : null;
}

function proximoPixel(linha, de, procurandoPreto) {
  let i = de;
  while (i < linha.length && (linha[i] === 1) !== procurandoPreto) i += 1;
  return i;
}

/**
 * Procura uma guarda (início, centro ou fim) a partir de `deslocamento`.
 * Devolve `[inicio, fim]` da guarda encontrada, ou `null`.
 */
function acharGuarda(linha, deslocamento, comecaBranco, padrao) {
  const contadores = new Array(padrao.length).fill(0);
  let branco = comecaBranco;
  const inicio = proximoPixel(linha, deslocamento, !comecaBranco);
  let posicao = 0;
  let inicioPadrao = inicio;

  for (let x = inicio; x < linha.length; x += 1) {
    const preto = linha[x] === 1;
    if (preto !== branco) {
      contadores[posicao] += 1;
      continue;
    }

    if (posicao === padrao.length - 1) {
      if (variancia(contadores, padrao, VARIANCIA_INDIVIDUAL_MAX) < VARIANCIA_MEDIA_MAX) {
        return [inicioPadrao, x];
      }
      // Não casou: descarta as duas primeiras barras e continua a janela
      // deslizando, em vez de recomeçar do zero. Sem isso, um par de barras
      // parecidas antes do código real esconderia a guarda verdadeira.
      inicioPadrao += contadores[0] + contadores[1];
      for (let i = 2; i <= posicao; i += 1) contadores[i - 2] = contadores[i];
      contadores[posicao - 1] = 0;
      contadores[posicao] = 0;
      posicao -= 1;
    } else {
      posicao += 1;
    }
    contadores[posicao] = 1;
    branco = !branco;
  }

  return null;
}

function ehTudoBranco(linha, de, ate) {
  for (let i = de; i < ate; i += 1) if (linha[i] === 1) return false;
  return true;
}

/**
 * A guarda de início só vale com zona de silêncio antes dela.
 *
 * Exigir o branco à esquerda é o que impede o decodificador de "achar" um
 * código começando no meio das barras de outro — leitura que passaria no
 * dígito verificador de vez em quando e viraria contagem no produto errado.
 */
function acharGuardaInicial(linha) {
  let proximo = 0;
  while (proximo < linha.length) {
    const faixa = acharGuarda(linha, proximo, false, GUARDA_BORDA);
    if (!faixa) return null;

    const [inicio, fim] = faixa;
    const inicioSilencio = inicio - (fim - inicio);
    if (inicioSilencio >= 0 && ehTudoBranco(linha, inicioSilencio, inicio)) return faixa;

    proximo = fim;
  }
  return null;
}

/**
 * Confere a guarda final E a zona de silêncio depois dela.
 *
 * Este é o filtro que separa "li um código" de "encontrei barras que por acaso
 * fecham a conta". Sem ele, uma prateleira com textura, o piso da loja ou o
 * granulado de uma foto escura produzem leitura válida de vez em quando —
 * medido: 4 falsos positivos em 3000 quadros de ruído, todos UPC-E, que tem
 * só 6 dígitos e por isso é o mais fácil de forjar por acidente. Com a guarda
 * final e o silêncio exigidos, o número foi a zero.
 *
 * O silêncio cobrado é da largura da própria guarda, como manda o padrão: é o
 * mesmo critério da zona de silêncio da esquerda, do outro lado do código.
 */
function verificarFim(linha, deslocamento, padrao, comecaBranco) {
  const guarda = acharGuarda(linha, deslocamento, comecaBranco, padrao);
  if (!guarda) return null;

  const [inicio, fim] = guarda;
  const fimSilencio = fim + (fim - inicio);
  if (fimSilencio > linha.length) return null;
  if (!ehTudoBranco(linha, fim, fimSilencio)) return null;

  return guarda;
}

/** Qual dígito estas 4 barras representam, ou `null` se nenhum convence. */
function lerDigito(linha, deslocamento, padroes) {
  const contadores = medirBarras(linha, deslocamento, 4);
  if (!contadores) return null;

  let melhor = null;
  let melhorVariancia = VARIANCIA_MEDIA_MAX;

  for (let i = 0; i < padroes.length; i += 1) {
    const v = variancia(contadores, padroes[i], VARIANCIA_INDIVIDUAL_MAX);
    if (v < melhorVariancia) {
      melhorVariancia = v;
      melhor = i;
    }
  }

  if (melhor === null) return null;
  return { digito: melhor % 10, usouG: melhor >= 10, largura: soma(contadores) };
}

// ---------------------------------------------------------------------------
// Dígito verificador
// ---------------------------------------------------------------------------

/**
 * Mod-10 do GS1 — a rede de segurança deste módulo.
 *
 * Serve para EAN-8, EAN-13 e UPC-A porque a regra é a mesma quando lida da
 * direita para a esquerda: pesos 3 e 1 alternados a partir do dígito anterior
 * ao verificador. Um erro de leitura só passa daqui se, por coincidência,
 * fechar a conta — e é por isso que nenhum resultado sai deste arquivo sem
 * ter passado por esta função.
 */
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
 * UPC-E → UPC-A. O UPC-E é o mesmo produto com os zeros comprimidos; o último
 * dígito diz onde eles voltam. Devolvemos a forma expandida de 12 dígitos
 * porque é o GTIN canônico, e `resolvedorCodigo.js` no servidor já sabe casar
 * 12 dígitos com o EAN-13 equivalente.
 */
export function expandirUpcE(upce) {
  if (!/^\d{8}$/.test(upce)) return null;

  const meio = upce.slice(1, 7);
  const ultimo = meio[5];
  const sistema = upce[0];
  const verificador = upce[7];

  let corpo;
  if (ultimo === '0' || ultimo === '1' || ultimo === '2') {
    corpo = `${meio.slice(0, 2)}${ultimo}0000${meio.slice(2, 5)}`;
  } else if (ultimo === '3') {
    corpo = `${meio.slice(0, 3)}00000${meio.slice(3, 5)}`;
  } else if (ultimo === '4') {
    corpo = `${meio.slice(0, 4)}00000${meio[4]}`;
  } else {
    corpo = `${meio.slice(0, 5)}0000${ultimo}`;
  }

  return `${sistema}${corpo}${verificador}`;
}

// ---------------------------------------------------------------------------
// Decodificação de uma linha
// ---------------------------------------------------------------------------

function decodificarEan13(linha, deslocamento) {
  const digitos = [];
  let paridade = 0;
  let pos = deslocamento;

  for (let x = 0; x < 6; x += 1) {
    const lido = lerDigito(linha, pos, PADROES_L_E_G);
    if (!lido) return null;
    digitos.push(lido.digito);
    if (lido.usouG) paridade |= 1 << (5 - x);
    pos += lido.largura;
  }

  const primeiro = PARIDADES_PRIMEIRO_DIGITO.indexOf(paridade);
  if (primeiro < 0) return null;

  const centro = acharGuarda(linha, pos, true, GUARDA_CENTRO);
  if (!centro) return null;
  pos = centro[1];

  for (let x = 0; x < 6; x += 1) {
    const lido = lerDigito(linha, pos, PADROES_L);
    if (!lido) return null;
    digitos.push(lido.digito);
    pos += lido.largura;
  }

  if (!verificarFim(linha, pos, GUARDA_BORDA, false)) return null;

  const codigo = `${primeiro}${digitos.join('')}`;
  if (!digitoVerificadorValido(codigo)) return null;

  // Um EAN-13 que começa com zero é, por definição, um UPC-A. Reportamos o
  // formato certo mas mantemos os 13 dígitos: o cadastro pode ter qualquer
  // uma das duas formas, e o servidor testa as duas.
  return { codigo, formato: codigo[0] === '0' ? 'UPC_A' : 'EAN_13', fim: pos };
}

function decodificarEan8(linha, deslocamento) {
  const digitos = [];
  let pos = deslocamento;

  for (let x = 0; x < 4; x += 1) {
    const lido = lerDigito(linha, pos, PADROES_L);
    if (!lido) return null;
    digitos.push(lido.digito);
    pos += lido.largura;
  }

  const centro = acharGuarda(linha, pos, true, GUARDA_CENTRO);
  if (!centro) return null;
  pos = centro[1];

  for (let x = 0; x < 4; x += 1) {
    const lido = lerDigito(linha, pos, PADROES_L);
    if (!lido) return null;
    digitos.push(lido.digito);
    pos += lido.largura;
  }

  if (!verificarFim(linha, pos, GUARDA_BORDA, false)) return null;

  const codigo = digitos.join('');
  if (!digitoVerificadorValido(codigo)) return null;

  return { codigo, formato: 'EAN_8', fim: pos };
}

function decodificarUpcE(linha, deslocamento) {
  const digitos = [];
  let paridade = 0;
  let pos = deslocamento;

  for (let x = 0; x < 6; x += 1) {
    const lido = lerDigito(linha, pos, PADROES_L_E_G);
    if (!lido) return null;
    digitos.push(lido.digito);
    if (lido.usouG) paridade |= 1 << (5 - x);
    pos += lido.largura;
  }

  let sistema = -1;
  let verificador = -1;
  for (let s = 0; s <= 1 && sistema < 0; s += 1) {
    const d = PARIDADES_UPCE[s].indexOf(paridade);
    if (d >= 0) {
      sistema = s;
      verificador = d;
    }
  }
  if (sistema < 0) return null;

  // A guarda de fim do UPC-E tem seis barras, não três. Conferir isso é o que
  // impede confundir um UPC-E com os seis primeiros dígitos de um EAN-13.
  const fim = verificarFim(linha, pos, GUARDA_FIM_UPCE, true);
  if (!fim) return null;

  const compacto = `${sistema}${digitos.join('')}${verificador}`;
  const expandido = expandirUpcE(compacto);
  if (!expandido || !digitoVerificadorValido(expandido)) return null;

  return { codigo: expandido, formato: 'UPC_E', fim: fim[1] };
}

/**
 * Decodifica uma linha já binarizada (1 = preto).
 *
 * A ordem das tentativas importa: EAN-13 primeiro porque é o que praticamente
 * toda etiqueta de perfumaria e drogaria usa no Brasil; UPC-E por último
 * porque é o mais fácil de confundir com o começo de outro código.
 */
export function decodificarLinha(linha) {
  const guarda = acharGuardaInicial(linha);
  if (!guarda) return null;

  const inicio = guarda[1];
  return decodificarEan13(linha, inicio)
    ?? decodificarEan8(linha, inicio)
    ?? decodificarUpcE(linha, inicio);
}

// ---------------------------------------------------------------------------
// Binarização
// ---------------------------------------------------------------------------

/**
 * Onde fica a fronteira entre preto e branco NESTA linha.
 *
 * Um limiar fixo (128) falharia no caso mais comum do estoque: prateleira na
 * sombra, onde o "branco" da etiqueta chega à câmera como cinza 90. Aqui o
 * limiar sai de um histograma da própria linha — procura os dois picos (a
 * tinta e o papel) e corta no vale entre eles.
 *
 * Devolve `null` quando os picos estão perto demais: linha de cor quase
 * uniforme não tem código de barras nenhum, e inventar um limiar aí só
 * produziria ruído para o decodificador mastigar.
 */
function limiarDaLinha(luminancias) {
  const baldes = new Uint32Array(BALDES);
  for (let i = 0; i < luminancias.length; i += 1) {
    baldes[luminancias[i] >> DESLOCAMENTO_LUMINANCIA] += 1;
  }

  let picoA = 0;
  let alturaPicoA = 0;
  let maiorBalde = 0;
  for (let x = 0; x < BALDES; x += 1) {
    if (baldes[x] > alturaPicoA) {
      picoA = x;
      alturaPicoA = baldes[x];
    }
    if (baldes[x] > maiorBalde) maiorBalde = baldes[x];
  }

  // O segundo pico é escolhido com peso na DISTÂNCIA ao primeiro: sem isso, o
  // vizinho imediato do pico principal venceria sempre, e o limiar cairia
  // dentro da mesma cor.
  let picoB = 0;
  let melhorNota = 0;
  for (let x = 0; x < BALDES; x += 1) {
    const distancia = x - picoA;
    const nota = baldes[x] * distancia * distancia;
    if (nota > melhorNota) {
      picoB = x;
      melhorNota = nota;
    }
  }

  const esquerdo = Math.min(picoA, picoB);
  const direito = Math.max(picoA, picoB);
  if (direito - esquerdo <= BALDES / 16) return null;

  let vale = direito - 1;
  let melhorVale = -1;
  for (let x = direito - 1; x > esquerdo; x -= 1) {
    const daEsquerda = x - esquerdo;
    const nota = daEsquerda * daEsquerda * (direito - x) * (maiorBalde - baldes[x]);
    if (nota > melhorVale) {
      vale = x;
      melhorVale = nota;
    }
  }

  return vale << DESLOCAMENTO_LUMINANCIA;
}

/**
 * Luminâncias → 0/1.
 *
 * O filtro `4·centro − esquerda − direita` é um realce de borda: uma barra
 * fina que a câmera borrou até virar cinza continua vencendo o limiar porque
 * é comparada com os vizinhos, não com o brilho médio da cena. É o que salva
 * a leitura de código pequeno visto de longe.
 */
export function binarizarLinha(luminancias) {
  const limiar = limiarDaLinha(luminancias);
  if (limiar === null) return null;

  const linha = new Uint8Array(luminancias.length);
  let esquerda = luminancias[0];
  let centro = luminancias[1] ?? luminancias[0];

  for (let x = 1; x < luminancias.length - 1; x += 1) {
    const direita = luminancias[x + 1];
    if ((centro * 4 - esquerda - direita) / 2 < limiar) linha[x] = 1;
    esquerda = centro;
    centro = direita;
  }

  return linha;
}

// ---------------------------------------------------------------------------
// Decodificação de um quadro
// ---------------------------------------------------------------------------

/**
 * Varre várias linhas de um quadro e devolve a primeira leitura válida.
 *
 * Não varre o quadro inteiro de propósito: as linhas são amostradas a partir
 * do centro, alternando para cima e para baixo, porque é onde o auditor
 * coloca o código quando mira pela moldura da tela. Uma linha atravessada por
 * um dedo ou por um vinco na etiqueta falha; a seguinte, alguns pixels
 * abaixo, passa.
 *
 * Cada linha é tentada também de trás para frente: um código lido de cabeça
 * para baixo é o mesmo código, e exigir que o auditor gire o aparelho na
 * frente da prateleira seria atrito à toa.
 *
 * @param {Uint8ClampedArray|Uint8Array} luminancias  imagem em cinza, largura × altura
 * @returns {{codigo: string, formato: string} | null}
 */
export function decodificarQuadro(luminancias, largura, altura, { linhas = 15 } = {}) {
  const meio = Math.floor(altura / 2);
  const passo = Math.max(1, Math.floor(altura / linhas));

  for (let tentativa = 0; tentativa < linhas; tentativa += 1) {
    // 0, +1, −1, +2, −2… a partir do meio.
    const desvio = Math.ceil(tentativa / 2) * (tentativa % 2 === 0 ? 1 : -1) * passo;
    const y = meio + desvio;
    if (y < 0 || y >= altura) continue;

    const bruta = luminancias.subarray(y * largura, (y + 1) * largura);
    const linha = binarizarLinha(bruta);
    if (!linha) continue;

    const direto = decodificarLinha(linha);
    if (direto) return { codigo: direto.codigo, formato: direto.formato };

    const invertido = decodificarLinha(linha.slice().reverse());
    if (invertido) return { codigo: invertido.codigo, formato: invertido.formato };
  }

  return null;
}

export default {
  decodificarQuadro,
  decodificarLinha,
  binarizarLinha,
  digitoVerificadorValido,
  expandirUpcE,
};
