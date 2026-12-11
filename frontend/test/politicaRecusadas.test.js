import test from 'node:test';
import assert from 'node:assert/strict';

import {
  aEnviar, estadoDaRecusada, montarLote, confirmadosDoEnvio, classificarErroDeEnvioRecusadas,
  rotuloSeloRecusadas, bloqueioPorRecusadasLocais, recusadasDaPendencia, mensagemBloqueioDoServidor,
  mensagemErroDaDecisao, motivoValido,
} from '../src/services/offline/politicaRecusadas.js';

const R = (uuid, extra = {}) => ({
  client_uuid: uuid, codigo_lido: '7890000000011', quantidade: 2, tipo_entrada: 'SCANNER',
  lido_em: '2026-12-08T10:00:00.000Z', area_id: '5', area_nome: 'Frios', usuario_id: '10',
  estado: 'RECUSADA', ultimo_erro: 'Setor não encontrado', ...extra,
});

test('só as recusadas que ainda não subiram entram no envio', () => {
  const lista = [R('a'), R('b', { enviada_ao_gestor_em: 1 })];
  assert.deepEqual(aEnviar(lista).map((l) => l.client_uuid), ['a']);
  assert.equal(estadoDaRecusada(lista[0]), 'aguardando');
  assert.equal(estadoDaRecusada(lista[1]), 'enviada');
});

test('o lote nunca leva o dono e limita os textos ao que o servidor aceita', () => {
  const corpo = montarLote([R('a', { motivo_recusa: 'X'.repeat(80), ultimo_erro: 'y'.repeat(900) })], 'disp1');
  assert.equal(corpo.dispositivo_id, 'disp1');
  const [l] = corpo.leituras;
  assert.equal('usuario_id' in l, false);
  assert.equal(l.motivo_recusa.length, 40);
  assert.equal(l.mensagem_recusa.length, 500);
  assert.equal(l.area_id, '5');
  assert.equal(l.area_nome, 'Frios');
});

test('sem motivo guardado o lote usa um motivo genérico (o servidor exige não vazio)', () => {
  assert.equal(montarLote([R('a')]).leituras[0].motivo_recusa, 'RECUSADA');
});

test('só aceitos e duplicados do lote saem da fila', () => {
  const enviados = [R('a'), R('b'), R('c')];
  const saem = confirmadosDoEnvio({ aceitos: ['a'], duplicados: ['b', 'zzz'] }, enviados);
  assert.deepEqual(saem.sort(), ['a', 'b']);
  assert.deepEqual(confirmadosDoEnvio({}, enviados), []);
  assert.deepEqual(confirmadosDoEnvio(undefined, enviados), []);
});

test('409 AUDITORIA_ENCERRADA descarta; qualquer outro erro mantém a leitura', () => {
  assert.equal(classificarErroDeEnvioRecusadas({ status: 409, codigo: 'AUDITORIA_ENCERRADA' }), 'encerrada');
  assert.equal(classificarErroDeEnvioRecusadas({ status: 409, codigo: 'OUTRO' }), 'depois');
  assert.equal(classificarErroDeEnvioRecusadas({ status: 500 }), 'depois');
  assert.equal(classificarErroDeEnvioRecusadas({ status: 403 }), 'depois');
  assert.equal(classificarErroDeEnvioRecusadas(new Error('rede')), 'depois');
});

test('selo e bloqueio local falam no singular e no plural', () => {
  assert.equal(rotuloSeloRecusadas(0), '');
  assert.equal(rotuloSeloRecusadas(1), '1 leitura recusada');
  assert.equal(rotuloSeloRecusadas(3), '3 leituras recusadas');
  assert.equal(bloqueioPorRecusadasLocais(0), null);
  assert.match(bloqueioPorRecusadasLocais(1), /1 leitura foi recusada e ainda não foi enviada/);
  assert.match(bloqueioPorRecusadasLocais(2), /2 leituras foram recusadas/);
});

test('o 422 PENDENCIAS com LEITURAS_RECUSADAS vira "N leituras recusadas aguardam o gestor"', () => {
  const erro = {
    codigo: 'PENDENCIAS',
    detalhes: { pendencias: [
      { codigo: 'SETOR_ABERTO', mensagem: 'x' },
      { codigo: 'LEITURAS_RECUSADAS', mensagem: 'y', detalhes: { total: 3 } },
    ] },
  };
  assert.equal(recusadasDaPendencia(erro), 3);
  assert.equal(mensagemBloqueioDoServidor(3), '3 leituras recusadas aguardam o gestor.');
  assert.equal(mensagemBloqueioDoServidor(1), '1 leitura recusada aguarda o gestor.');
  assert.equal(recusadasDaPendencia({ codigo: 'PENDENCIAS', detalhes: { pendencias: [{ codigo: 'SETOR_ABERTO' }] } }), 0);
  assert.equal(recusadasDaPendencia({ codigo: 'OUTRO' }), 0);
  assert.equal(recusadasDaPendencia(null), 0);
});

test('erros do gestor ganham texto claro', () => {
  assert.match(mensagemErroDaDecisao({ codigo: 'CONTAGEM_NAO_ABERTA' }), /Retome a contagem ou descarte/);
  assert.match(mensagemErroDaDecisao({ codigo: 'SETOR_CONCLUIDO' }), /já foi terminado/);
  assert.match(mensagemErroDaDecisao({ codigo: 'SETOR_OBRIGATORIO' }), /Escolha um setor/);
  assert.match(mensagemErroDaDecisao({ codigo: 'LEITURA_JA_RESOLVIDA' }), /já foi decidida/);
  assert.match(mensagemErroDaDecisao({}, 'descartar'), /descartar/);
});

test('o motivo do descarte exige 10 caracteres sem contar espaços nas pontas', () => {
  assert.equal(motivoValido('curto'), false);
  assert.equal(motivoValido('   123456789   '), false);
  assert.equal(motivoValido('1234567890'), true);
});
