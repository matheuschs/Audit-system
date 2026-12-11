import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';

import env from '../../src/config/env.js';

import {
  detectarTipoMidia, pareceTexto, pareceXlsx,
} from '../../src/utils/assinaturaArquivo.js';
import { endpointPushPermitido } from '../../src/utils/pushEndpoint.js';
import {
  garantirTetoDeLinhas, motivoDeRecusaDoXlsx, motivoDeRecusaPelaDescompactacaoReal,
} from '../../src/utils/limitesImportacao.js';

describe('assinatura de arquivo', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const pdf = Buffer.from('%PDF-1.7\n1 0 obj');
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);

  it('reconhece JPEG, PNG, PDF e WebP pelo conteúdo', () => {
    assert.equal(detectarTipoMidia(jpeg), 'image/jpeg');
    assert.equal(detectarTipoMidia(png), 'image/png');
    assert.equal(detectarTipoMidia(pdf), 'application/pdf');
    assert.equal(detectarTipoMidia(webp), 'image/webp');
  });

  it('recusa HTML, script, executável e arquivo vazio disfarçados', () => {
    assert.equal(detectarTipoMidia(Buffer.from('<html><script>alert(1)</script>')), null);
    assert.equal(detectarTipoMidia(Buffer.from('MZ\x90\x00\x03\x00\x00\x00')), null);
    assert.equal(detectarTipoMidia(Buffer.from('<svg onload=alert(1)>')), null);
    assert.equal(detectarTipoMidia(Buffer.alloc(0)), null);
    assert.equal(detectarTipoMidia('não é buffer'), null);
  });

  it('RIFF que não é WebP (ex.: WAV) é recusado', () => {
    const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WAVEfmt ')]);
    assert.equal(detectarTipoMidia(wav), null);
  });

  it('xlsx é um zip; texto não tem byte nulo', () => {
    assert.equal(pareceXlsx(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0])), true);
    assert.equal(pareceXlsx(Buffer.from('a;b\n1;2')), false);
    assert.equal(pareceTexto(Buffer.from('codigo;descricao\n1;Produto')), true);
    assert.equal(pareceTexto(Buffer.from([0x50, 0x00, 0x01])), false);
  });
});

describe('endpoint de push (SSRF)', () => {
  it('aceita os serviços de push dos navegadores', () => {
    for (const url of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/abc',
      'https://par02p.notify.windows.com/w/?token=abc',
    ]) assert.equal(endpointPushPermitido(url), true, url);
  });

  it('recusa rede interna, metadados de nuvem e truques de URL', () => {
    for (const url of [
      'https://169.254.169.254/latest/meta-data',
      'https://localhost/x',
      'https://127.0.0.1/x',
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com.atacante.example/x',
      'https://atacante.example/fcm.googleapis.com',
      'https://fcm.googleapis.com@atacante.example/x',
      'https://usuario:senha@fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
      'ftp://fcm.googleapis.com/x',
      'isto-nao-e-url',
    ]) assert.equal(endpointPushPermitido(url), false, url);
  });
});

describe('tetos de importação', () => {
  /** Monta só o diretório central + fim de diretório: é tudo o que a conferência lê. */
  function zipDeclarando(entradas) {
    const partes = entradas.map(({ compactado, real }) => {
      const e = Buffer.alloc(46 + 1);
      e.writeUInt32LE(0x02014b50, 0);
      e.writeUInt32LE(compactado, 20);
      e.writeUInt32LE(real, 24);
      e.writeUInt16LE(1, 28); // tamanho do nome
      e.write('a', 46);
      return e;
    });
    const diretorio = Buffer.concat(partes);
    const fim = Buffer.alloc(22);
    fim.writeUInt32LE(0x06054b50, 0);
    fim.writeUInt16LE(entradas.length, 10);
    fim.writeUInt32LE(diretorio.length, 12);
    fim.writeUInt32LE(0, 16); // o diretório começa no byte 0 do buffer
    return Buffer.concat([diretorio, fim]);
  }

  it('aceita uma planilha de tamanho e compressão normais', () => {
    assert.equal(motivoDeRecusaDoXlsx(zipDeclarando([
      { compactado: 40_000, real: 400_000 },
      { compactado: 2_000, real: 9_000 },
    ])), null);
  });

  it('recusa zip bomb: descompactado acima do teto', () => {
    const motivo = motivoDeRecusaDoXlsx(zipDeclarando([{ compactado: 100_000, real: 900 * 1024 * 1024 }]));
    assert.match(motivo, /descompactado/);
  });

  it('recusa taxa de compressão absurda mesmo abaixo do teto', () => {
    const motivo = motivoDeRecusaDoXlsx(zipDeclarando([{ compactado: 20_000, real: 150 * 1024 * 1024 }]));
    assert.match(motivo, /compress/);
  });

  it('recusa zip64 e arquivo sem diretório central', () => {
    assert.match(motivoDeRecusaDoXlsx(zipDeclarando([{ compactado: 1, real: 0xffffffff }])), /não suportado/);
    assert.match(motivoDeRecusaDoXlsx(Buffer.alloc(100)), /corrompido/);
  });

  it('o teto de linhas para a leitura', () => {
    assert.doesNotThrow(() => garantirTetoDeLinhas(200_000));
    assert.throws(() => garantirTetoDeLinhas(200_001), { codigo: 'IMPORTACAO_MUITO_GRANDE' });
  });
});

describe('zip bomb que mente no diretório central', () => {
  /** Zip real de uma entrada deflate cujo diretório central declara `declarado` bytes. */
  function zipMentiroso(conteudo, declarado) {
    const dados = deflateRawSync(conteudo);
    const nome = Buffer.from('a');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(dados.length, 18);
    local.writeUInt32LE(declarado, 22);
    local.writeUInt16LE(nome.length, 26);
    const entradaLocal = Buffer.concat([local, nome, dados]);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(dados.length, 20);
    central.writeUInt32LE(declarado, 24);
    central.writeUInt16LE(nome.length, 28);
    central.writeUInt32LE(0, 42);
    const diretorio = Buffer.concat([central, nome]);
    const fim = Buffer.alloc(22);
    fim.writeUInt32LE(0x06054b50, 0);
    fim.writeUInt16LE(1, 10);
    fim.writeUInt32LE(diretorio.length, 12);
    fim.writeUInt32LE(entradaLocal.length, 16);
    return Buffer.concat([entradaLocal, diretorio, fim]);
  }

  it('recusa o que passa do teto de verdade, mesmo declarando pouco', async () => {
    const bomba = zipMentiroso(Buffer.alloc(env.IMPORTACAO_XLSX_MAX_DESCOMPACTADO_MB * 1024 * 1024 + 1024 * 1024), 2048);
    assert.equal(motivoDeRecusaDoXlsx(bomba), null, 'a conferência declarada é enganada, por isso existe a real');
    assert.match(await motivoDeRecusaPelaDescompactacaoReal(bomba), /descompactado/);
  });

  it('recusa entrada escondida fora do diretório central', async () => {
    const honesto = zipMentiroso(Buffer.alloc(50_000, 'x'), 50_000);
    // Entrada extra (cabeçalho local + dados) colada antes das reais, sem registro no diretório.
    const nome = Buffer.from('b');
    const dados = deflateRawSync(Buffer.alloc(1024 * 1024));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(dados.length, 18);
    local.writeUInt32LE(1024 * 1024, 22);
    local.writeUInt16LE(nome.length, 26);
    const escondida = Buffer.concat([local, nome, dados]);
    const corpo = Buffer.concat([escondida, honesto]);
    // Reajusta o deslocamento da entrada real (central: +42) e do diretório (fim: +16).
    const fim = corpo.length - 22;
    const central = fim - (46 + 1);
    corpo.writeUInt32LE(escondida.length, central + 42);
    corpo.writeUInt32LE(corpo.readUInt32LE(fim + 16) + escondida.length, fim + 16);
    assert.equal(motivoDeRecusaDoXlsx(corpo), null);
    assert.match(await motivoDeRecusaPelaDescompactacaoReal(corpo), /estrutura interna/);
  });

  it('recusa tamanho declarado diferente do real e aceita o honesto', async () => {
    const conteudo = Buffer.alloc(50_000, 'x');
    assert.match(await motivoDeRecusaPelaDescompactacaoReal(zipMentiroso(conteudo, 10)), /corrompido/);
    assert.equal(await motivoDeRecusaPelaDescompactacaoReal(zipMentiroso(conteudo, conteudo.length)), null);
  });
});
