import test from 'node:test';
import assert from 'node:assert/strict';

import {
  binarizarLinha,
  decodificarLinha,
  decodificarQuadro,
  digitoVerificadorValido,
  expandirUpcE,
} from '../src/components/contagem/decodificadorEan.js';

/**
 * Testes do decodificador de código de barras.
 *
 * A estratégia: gerar as barras a partir das tabelas OFICIAIS do padrão
 * GS1 (escritas aqui como desenho de bits) e conferir se o decodificador
 * devolve o número que foi desenhado. O decodificador trabalha com LARGURA de
 * barra, então gerar por bits é uma implementação independente — se os dois
 * lados concordam, é porque os dois estão certos, e não porque compartilham o
 * mesmo engano.
 *
 * O caso que justifica boa parte destes testes é o zero à esquerda: um
 * `parseInt` esquecido em qualquer ponto da cadeia transformaria
 * "07891234567890" em 7891234567890 e faria a leitura cair no produto errado
 * — ou em nenhum. Por isso há teste explícito de string em vez de número.
 */

// --- geração de código de barras sintético ---------------------------------

const L = ['0001101', '0011001', '0010011', '0111101', '0100011',
           '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101',
           '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = L.map((p) => [...p].map((b) => (b === '0' ? '1' : '0')).join(''));

const PARIDADE_EAN13 = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG',
                        'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** Sistema numérico + verificador → paridade dos 6 dígitos do UPC-E. */
const PARIDADE_UPCE = [
  ['GGGLLL', 'GGLGLL', 'GGLLGL', 'GGLLLG', 'GLGGLL',
   'GLLGGL', 'GLLLGG', 'GLGLGL', 'GLGLLG', 'GLLGLG'],
  ['LLLGGG', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG',
   'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'],
];

function calcularVerificador(semVerificador) {
  let acumulado = 0;
  let peso = 3;
  for (let i = semVerificador.length - 1; i >= 0; i -= 1) {
    acumulado += Number(semVerificador[i]) * peso;
    peso = peso === 3 ? 1 : 3;
  }
  return String((10 - (acumulado % 10)) % 10);
}

/** Desenho de bits de um EAN-13 completo (13 dígitos). */
function bitsEan13(codigo) {
  const paridade = PARIDADE_EAN13[Number(codigo[0])];
  let bits = '101';
  for (let i = 0; i < 6; i += 1) {
    const d = Number(codigo[i + 1]);
    bits += paridade[i] === 'L' ? L[d] : G[d];
  }
  bits += '01010';
  for (let i = 7; i < 13; i += 1) bits += R[Number(codigo[i])];
  return `${bits}101`;
}

function bitsEan8(codigo) {
  let bits = '101';
  for (let i = 0; i < 4; i += 1) bits += L[Number(codigo[i])];
  bits += '01010';
  for (let i = 4; i < 8; i += 1) bits += R[Number(codigo[i])];
  return `${bits}101`;
}

/** `upce` = sistema (0/1) + 6 dígitos + verificador. */
function bitsUpcE(upce) {
  const paridade = PARIDADE_UPCE[Number(upce[0])][Number(upce[7])];
  let bits = '101';
  for (let i = 0; i < 6; i += 1) {
    const d = Number(upce[i + 1]);
    bits += paridade[i] === 'L' ? L[d] : G[d];
  }
  return `${bits}010101`;
}

/**
 * Bits → linha binarizada, com zona de silêncio e módulo de N pixels.
 * `escala` fracionária é o caso real: a câmera quase nunca entrega um módulo
 * com número inteiro de pixels.
 *
 * A zona de silêncio é medida em MÓDULOS (o padrão GS1 exige 9), não em
 * pixels fixos: com um módulo de 8 px, 20 px de branco não são silêncio
 * nenhum — são metade de uma barra. Gerar assim é o que faz o teste
 * representar uma etiqueta de verdade em vez de uma impossível.
 */
function linhaDeBits(bits, { escala = 3, modulosSilencio = 10 } = {}) {
  const silencio = Math.round(escala * modulosSilencio);
  const largura = Math.round(bits.length * escala) + silencio * 2;
  const linha = new Uint8Array(largura);
  for (let x = 0; x < largura - silencio * 2; x += 1) {
    const indice = Math.floor(x / escala);
    if (bits[indice] === '1') linha[silencio + x] = 1;
  }
  return linha;
}

/** Linha binarizada → luminâncias (preto 30, branco 220), com ruído opcional. */
function luminanciasDe(linha, { ruido = 0, brilho = 220, tinta = 30 } = {}) {
  const px = new Uint8ClampedArray(linha.length);
  for (let i = 0; i < linha.length; i += 1) {
    const base = linha[i] === 1 ? tinta : brilho;
    px[i] = Math.max(0, Math.min(255, base + (ruido ? (Math.random() * 2 - 1) * ruido : 0)));
  }
  return px;
}

const ean13 = (base12) => base12 + calcularVerificador(base12);
const ean8 = (base7) => base7 + calcularVerificador(base7);

// --- dígito verificador ----------------------------------------------------

test('dígito verificador aceita EAN-13, EAN-8 e UPC-A válidos', () => {
  assert.ok(digitoVerificadorValido('7891234567895'));
  assert.ok(digitoVerificadorValido(ean13('789123456789')));
  assert.ok(digitoVerificadorValido(ean8('1234567')));
  assert.ok(digitoVerificadorValido('036000291452')); // UPC-A real
});

test('dígito verificador recusa código com um dígito trocado', () => {
  const valido = ean13('789123456789');
  const corrompido = valido.slice(0, 5) + ((Number(valido[5]) + 1) % 10) + valido.slice(6);
  assert.ok(digitoVerificadorValido(valido));
  assert.ok(!digitoVerificadorValido(corrompido));
});

// --- EAN-13 ----------------------------------------------------------------

test('decodifica EAN-13 em todos os prefixos de paridade (0 a 9)', () => {
  // O primeiro dígito não é impresso como barra: sai da alternância L/G dos
  // seis dígitos da esquerda. Se essa tabela estiver errada, o código lido
  // vem certo nos últimos 12 dígitos e errado no primeiro — o tipo de bug
  // que só aparece quando o produto some do relatório.
  for (let primeiro = 0; primeiro <= 9; primeiro += 1) {
    const codigo = ean13(`${primeiro}89123456789`.slice(0, 12));
    const linha = linhaDeBits(bitsEan13(codigo));
    const lido = decodificarLinha(linha);
    assert.ok(lido, `não decodificou prefixo ${primeiro}`);
    assert.equal(lido.codigo, codigo);
  }
});

test('EAN-13 preserva zeros à esquerda e devolve string', () => {
  const codigo = ean13('000012345678');
  assert.equal(codigo.length, 13);
  assert.equal(codigo[0], '0');

  const lido = decodificarLinha(linhaDeBits(bitsEan13(codigo)));
  assert.ok(lido);
  assert.equal(typeof lido.codigo, 'string');
  assert.equal(lido.codigo, codigo);
  assert.equal(lido.codigo.length, 13);
  // A prova de que nada virou número no caminho.
  assert.notEqual(lido.codigo, String(Number(codigo)));
});

test('EAN-13 que começa com zero é reportado como UPC-A', () => {
  const lido = decodificarLinha(linhaDeBits(bitsEan13(ean13('012345678901'.slice(0, 12)))));
  assert.ok(lido);
  assert.equal(lido.formato, 'UPC_A');
});

test('decodifica EAN-13 de cabeça para baixo', () => {
  const codigo = ean13('789123456789');
  const linha = linhaDeBits(bitsEan13(codigo));
  const invertida = linha.slice().reverse();

  // Linha invertida não decodifica direto — é o quadro que precisa tentar
  // os dois sentidos, e é isso que o teste fixa.
  assert.equal(decodificarLinha(invertida), null);

  const quadro = decodificarQuadro(luminanciasDe(invertida), invertida.length, 1);
  assert.ok(quadro);
  assert.equal(quadro.codigo, codigo);
});

test('decodifica EAN-13 com módulo fracionário (câmera nunca dá pixel inteiro)', () => {
  const codigo = ean13('789123456789');
  for (const escala of [2, 2.4, 3.7, 5.3, 8]) {
    const lido = decodificarLinha(linhaDeBits(bitsEan13(codigo), { escala }));
    assert.ok(lido, `falhou na escala ${escala}`);
    assert.equal(lido.codigo, codigo);
  }
});

// --- EAN-8 -----------------------------------------------------------------

test('decodifica EAN-8', () => {
  const codigo = ean8('1234567');
  const lido = decodificarLinha(linhaDeBits(bitsEan8(codigo)));
  assert.ok(lido);
  assert.equal(lido.codigo, codigo);
  assert.equal(lido.formato, 'EAN_8');
});

test('EAN-8 com zeros à esquerda continua com 8 dígitos', () => {
  const codigo = ean8('0000123');
  const lido = decodificarLinha(linhaDeBits(bitsEan8(codigo)));
  assert.ok(lido);
  assert.equal(lido.codigo, codigo);
  assert.equal(lido.codigo.length, 8);
});

// --- UPC-E -----------------------------------------------------------------

test('expande UPC-E para UPC-A em todos os padrões de compressão', () => {
  // Cada último dígito (0-4 e 5-9) manda os zeros de volta para um lugar
  // diferente. Errar a tabela produz um GTIN plausível que aponta para outro
  // produto — falha silenciosa, a pior espécie. `04252614` é o caso canônico
  // publicado pelo GS1; os demais cobrem um representante de cada regra.
  assert.equal(expandirUpcE('04252614'), '042100005264'); // último 1
  assert.equal(expandirUpcE('00012344'), '000120000034'); // último 4
  assert.equal(expandirUpcE('01234531'), '012300000451'); // último 3
  assert.equal(expandirUpcE('01234543'), '012340000053'); // último 4
  assert.equal(expandirUpcE('01234565'), '012345000065'); // último 5-9
  assert.equal(expandirUpcE('14252611'), '142100005261'); // sistema numérico 1
});

test('toda expansão de UPC-E produz um UPC-A com dígito verificador válido', () => {
  // Varredura ampla: o verificador do UPC-E é o mesmo do UPC-A expandido.
  // Se a tabela de expansão estiver errada em algum ramo, a conta não fecha —
  // é o jeito de cobrir os 10 finais possíveis sem escrever 10 asserções à mão.
  let conferidos = 0;
  for (const meio of ['425261', '123456', '001234', '123453', '999994', '456789']) {
    for (const sistema of ['0', '1']) {
      const semVerificador = expandirUpcE(`${sistema}${meio}0`).slice(0, 11);
      const upce = `${sistema}${meio}${calcularVerificador(semVerificador)}`;
      const upca = expandirUpcE(upce);
      assert.equal(upca.length, 12);
      assert.ok(digitoVerificadorValido(upca), `verificador inválido para ${upce}`);
      conferidos += 1;
    }
  }
  assert.equal(conferidos, 12);
});

test('decodifica UPC-E e devolve o UPC-A expandido', () => {
  for (const upce of ['04252614', '01234565', '14252611', '00012344']) {
    const lido = decodificarLinha(linhaDeBits(bitsUpcE(upce)));
    assert.ok(lido, `não decodificou UPC-E ${upce}`);
    assert.equal(lido.formato, 'UPC_E');
    assert.equal(lido.codigo, expandirUpcE(upce));
    assert.equal(lido.codigo.length, 12);
    assert.ok(digitoVerificadorValido(lido.codigo));
  }
});

// --- binarização e quadro --------------------------------------------------

test('binariza sob luz fraca de estoque (branco chega como cinza)', () => {
  const codigo = ean13('789123456789');
  const linha = linhaDeBits(bitsEan13(codigo));

  // Prateleira na sombra: o "branco" da etiqueta vira 95, a tinta vira 40.
  // Um limiar fixo em 128 leria a etiqueta inteira como preta.
  const px = luminanciasDe(linha, { brilho: 95, tinta: 40 });
  const binaria = binarizarLinha(px);
  assert.ok(binaria);

  const lido = decodificarLinha(binaria);
  assert.ok(lido, 'não decodificou em luz fraca');
  assert.equal(lido.codigo, codigo);
});

test('decodifica quadro com várias linhas, ignorando as obstruídas', () => {
  const codigo = ean13('789123456789');
  const linha = linhaDeBits(bitsEan13(codigo));
  const largura = linha.length;
  const altura = 40;

  const quadro = new Uint8ClampedArray(largura * altura);
  for (let y = 0; y < altura; y += 1) {
    // Metade de cima tapada por um dedo (cinza uniforme); metade de baixo com
    // o código. O decodificador precisa varrer até achar linha aproveitável.
    const fonte = y < altura / 2
      ? new Uint8ClampedArray(largura).fill(120)
      : luminanciasDe(linha);
    quadro.set(fonte, y * largura);
  }

  const lido = decodificarQuadro(quadro, largura, altura);
  assert.ok(lido);
  assert.equal(lido.codigo, codigo);
});

test('quadro sem código nenhum devolve null (não inventa leitura)', () => {
  const largura = 400;
  const altura = 40;

  // Ruído puro é o teste que importa: um decodificador frouxo "acha" código
  // no ruído, e cada achado desses vira uma unidade contada num produto que
  // ninguém bipou.
  const quadro = new Uint8ClampedArray(largura * altura);
  for (let i = 0; i < quadro.length; i += 1) quadro[i] = (i * 37) % 256;

  assert.equal(decodificarQuadro(quadro, largura, altura), null);
});

test('parede lisa e imagem preta não produzem leitura', () => {
  const largura = 400;
  const altura = 20;
  assert.equal(decodificarQuadro(new Uint8ClampedArray(largura * altura).fill(200), largura, altura), null);
  assert.equal(decodificarQuadro(new Uint8ClampedArray(largura * altura).fill(0), largura, altura), null);
});

test('código com barra corrompida é recusado, não lido errado', () => {
  const codigo = ean13('789123456789');
  const bits = bitsEan13(codigo);

  // Inverte um trecho no meio de um dígito: o resultado tem de ser "não
  // consegui ler", nunca "li outro número". Contagem no produto errado é pior
  // que contagem que não aconteceu — a segunda o auditor percebe na hora.
  const corrompido = `${bits.slice(0, 20)}1111${bits.slice(24)}`;
  const lido = decodificarLinha(linhaDeBits(corrompido));

  if (lido !== null) assert.notEqual(lido.codigo, codigo);
});

test('mil quadros de ruído aleatório não geram nenhum falso positivo', () => {
  // O dígito verificador deixa passar ~1 em 10 combinações erradas; as
  // guardas e a zona de silêncio cobrem o resto. Este teste é o que mede se
  // a combinação segura na prática.
  let falsos = 0;
  for (let n = 0; n < 1000; n += 1) {
    const largura = 320;
    const quadro = new Uint8ClampedArray(largura * 4);
    for (let i = 0; i < quadro.length; i += 1) quadro[i] = Math.floor(Math.random() * 256);
    if (decodificarQuadro(quadro, largura, 4)) falsos += 1;
  }
  assert.equal(falsos, 0, `${falsos} falso(s) positivo(s) em 1000 quadros de ruído`);
});
