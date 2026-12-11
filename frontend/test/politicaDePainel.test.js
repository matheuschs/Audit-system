import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VALIDADE_PAINEL_MS, chaveDoPainel, erroPermiteCache, registroDoPainel, registroServe,
} from '../src/services/offline/politicaDePainel.js';
import { caminhosDoShell, criarEnviadorDoShell } from '../src/services/offline/precacheShell.js';

test('a chave separa usuário, auditoria e setor', () => {
  const a = chaveDoPainel({ usuarioId: '1', auditoriaId: '7', areaId: '5' });
  assert.notEqual(a, chaveDoPainel({ usuarioId: '2', auditoriaId: '7', areaId: '5' }));
  assert.notEqual(a, chaveDoPainel({ usuarioId: '1', auditoriaId: '8', areaId: '5' }));
  assert.notEqual(a, chaveDoPainel({ usuarioId: '1', auditoriaId: '7', areaId: '6' }));
  assert.ok(chaveDoPainel({ usuarioId: '1', auditoriaId: '7' }).startsWith('painel.'));
});

test('só falha de acesso ao servidor autoriza o cache; decisão do servidor não', () => {
  for (const status of [0, 502, 503, 504]) assert.equal(erroPermiteCache({ status }), true, String(status));
  for (const status of [400, 401, 403, 404, 409, 422, 500]) assert.equal(erroPermiteCache({ status }), false, String(status));
  assert.equal(erroPermiteCache(new Error('bug de código')), false);
  assert.equal(erroPermiteCache(null), false);
});

test('o registro serve ao mesmo usuário dentro da validade e a mais ninguém', () => {
  const agora = 1_000_000_000;
  const registro = registroDoPainel({ usuarioId: 10, painel: { contagem: { id: 1 } }, agora });
  assert.equal(registroServe(registro, { usuarioId: '10', agora: agora + 1000 }), true);
  assert.equal(registroServe(registro, { usuarioId: '11', agora: agora + 1000 }), false, 'outro usuário');
  assert.equal(registroServe(registro, { usuarioId: '', agora }), false, 'sem usuário');
  assert.equal(registroServe(registro, { usuarioId: '10', agora: agora + VALIDADE_PAINEL_MS }), true, 'no limite');
  assert.equal(registroServe(registro, { usuarioId: '10', agora: agora + VALIDADE_PAINEL_MS + 1 }), false, 'expirado');
  assert.equal(registroServe(registro, { usuarioId: '10', agora: agora - 1 }), false, 'relógio voltou');
  assert.equal(registroServe(null, { usuarioId: '10' }), false);
  assert.equal(registroServe({ usuario_id: '10', guardado_em: agora }, { usuarioId: '10', agora }), false, 'sem painel');
});

test('o shell guarda só recurso estático da própria origem, nunca /api/', () => {
  const origem = 'http://app.test';
  const lista = caminhosDoShell([
    'http://app.test/src/pages/contagem/ContagemPage.js',
    'http://app.test/src/styles/base.css?v=2',
    'http://app.test/api/v1/auditorias/7/contagem',
    'http://app.test/api/v1/x.js',
    'https://cdn.example.com/lib.js',
    'http://app.test/auditorias/7/contagem',
    'http://app.test/src/pages/contagem/ContagemPage.js',
    'isto não é url',
  ], origem);
  assert.deepEqual(lista, ['/src/pages/contagem/ContagemPage.js', '/src/styles/base.css?v=2']);
});

test('o enviador não manda duas vezes o mesmo recurso', async () => {
  const mensagens = [];
  let recursos = ['http://app.test/a.js'];
  const enviar = criarEnviadorDoShell({
    origem: 'http://app.test', listarRecursos: () => recursos, enviar: async (m) => { mensagens.push(m); },
  });
  assert.equal(await enviar(), 1);
  assert.equal(await enviar(), 0);
  recursos = [...recursos, 'http://app.test/b.js'];
  assert.equal(await enviar(), 1);
  assert.deepEqual(mensagens.map((m) => m.caminhos), [['/a.js'], ['/b.js']]);
});
