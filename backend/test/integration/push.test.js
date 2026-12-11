import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import env from '../../src/config/env.js';
import { limparMassaDeTeste } from '../limpeza.js';

/**
 * Inscrições de push web (Fase 8+) — CRUD de autosserviço. O envio de
 * verdade (`pushService.enviarParaUsuario`, criptografia VAPID contra o
 * serviço real do navegador) não é coberto aqui: não dá para simular sem uma
 * inscrição de um navegador de verdade, e é o único pedaço desta Fase 8+ que
 * foi verificado à parte, com Chromium via Playwright (ver notas da sessão)
 * — o que este arquivo cobre é o contrato HTTP e a posse da inscrição.
 */

const SENHA = 'SenhaDeTeste123';

let servidor;
let base;
let tokenA;
let usuarioAId;
let tokenB;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };

async function req(caminho, { metodo = 'GET', corpo, token } = {}) {
  const headers = { Accept: 'application/json', Authorization: `Bearer ${token ?? tokenA}` };
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil) {
  const email = `push.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Usuário ${perfil}`, email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil],
  );
  return { id: rows[0].id, email };
}

async function entrar(email) {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  return (await r.json()).access_token;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const a = await criarUsuario(PERFIS.AUDITOR);
  usuarioAId = a.id;
  tokenA = await entrar(a.email);

  const b = await criarUsuario(PERFIS.AUDITOR);
  tokenB = await entrar(b.email);
});

after(async () => {
  await limparMassaDeTeste(criados);
  servidor?.close();
  await pool.end();
});

function inscricaoFake() {
  return {
    endpoint: `https://push.exemplo.local/${randomUUID()}`,
    keys: { p256dh: 'chave-p256dh-de-teste', auth: 'chave-auth-de-teste' },
  };
}

describe('GET /push/chave-publica', () => {
  it('devolve a chave VAPID configurada no ambiente', async () => {
    const r = await req('/push/chave-publica');
    assert.equal(r.status, 200);
    assert.equal(r.dados.habilitado, Boolean(env.VAPID_PUBLIC_KEY));
    assert.equal(r.dados.chave_publica, env.VAPID_PUBLIC_KEY ?? null);
  });
});

describe('POST /push/subscricoes', () => {
  it('rejeita corpo sem as chaves p256dh/auth', async () => {
    const r = await req('/push/subscricoes', {
      metodo: 'POST', corpo: { endpoint: 'https://push.exemplo.local/x' },
    });
    assert.equal(r.status, 400);
  });

  it('cria a inscrição vinculada ao usuário autenticado', async () => {
    const inscricao = inscricaoFake();
    const r = await req('/push/subscricoes', { metodo: 'POST', corpo: inscricao });
    assert.equal(r.status, 201);

    const { rows } = await query('SELECT usuario_id, endpoint FROM push_subscricoes WHERE endpoint = $1', [
      inscricao.endpoint,
    ]);
    assert.equal(rows.length, 1);
    assert.equal(String(rows[0].usuario_id), String(usuarioAId));
  });

  it('reinscrever o mesmo endpoint como outro usuário transfere a posse (upsert)', async () => {
    const inscricao = inscricaoFake();
    await req('/push/subscricoes', { metodo: 'POST', corpo: inscricao, token: tokenA });
    await req('/push/subscricoes', { metodo: 'POST', corpo: inscricao, token: tokenB });

    const { rows } = await query('SELECT usuario_id FROM push_subscricoes WHERE endpoint = $1', [
      inscricao.endpoint,
    ]);
    assert.equal(rows.length, 1, 'upsert não pode duplicar a linha');
    assert.notEqual(String(rows[0].usuario_id), String(usuarioAId));
  });
});

describe('DELETE /push/subscricoes', () => {
  it('não remove a inscrição de outro usuário', async () => {
    const inscricao = inscricaoFake();
    await req('/push/subscricoes', { metodo: 'POST', corpo: inscricao, token: tokenA });

    const r = await req('/push/subscricoes', { metodo: 'DELETE', corpo: { endpoint: inscricao.endpoint }, token: tokenB });
    assert.equal(r.status, 204, 'DELETE é idempotente por design — não vaza se existe ou não');

    const { rows } = await query('SELECT id FROM push_subscricoes WHERE endpoint = $1', [inscricao.endpoint]);
    assert.equal(rows.length, 1, 'a inscrição do dono continua lá');
  });

  it('remove a própria inscrição', async () => {
    const inscricao = inscricaoFake();
    await req('/push/subscricoes', { metodo: 'POST', corpo: inscricao, token: tokenA });

    const r = await req('/push/subscricoes', { metodo: 'DELETE', corpo: { endpoint: inscricao.endpoint }, token: tokenA });
    assert.equal(r.status, 204);

    const { rows } = await query('SELECT id FROM push_subscricoes WHERE endpoint = $1', [inscricao.endpoint]);
    assert.equal(rows.length, 0);
  });
});
