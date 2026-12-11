import { after, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import sessaoCache from '../../src/services/auth/sessaoCache.js';
import { limparMassaDeTeste } from '../limpeza.js';

/**
 * O access token é um JWT de 15 min, mas desativar o usuário, tirar um vínculo ou encerrar as
 * sessões precisa valer em segundos: `authenticate` revalida o estado do usuário com cache curto.
 */

const SENHA = 'SenhaDeTeste123';
let servidor;
let base;
const criados = [];

async function criarUsuario(perfil, escopo = {}) {
  const email = `teste.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Usuário ${perfil}`, email, await hashSenha(SENHA)],
  );
  const id = rows[0].id;
  criados.push(id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, $3, $4 FROM perfis WHERE codigo = $2`,
    [id, perfil, escopo.tipo ?? 'GLOBAL', escopo.id ?? null],
  );
  return { id, email };
}

async function req(caminho, { metodo = 'GET', corpo, token } = {}) {
  const headers = { Accept: 'application/json' };
  if (corpo) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const resposta = await fetch(`${base}${caminho}`, { method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function entrar(usuario) {
  const r = await req('/auth/login', { metodo: 'POST', corpo: { email: usuario.email, senha: SENHA } });
  assert.equal(r.status, 200);
  return r.dados;
}

let admin;
let tokenAdmin;

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;
  admin = await criarUsuario(PERFIS.ADMIN);
  tokenAdmin = (await entrar(admin)).access_token;
});

after(async () => {
  mock.timers.reset();
  await limparMassaDeTeste({ usuarios: criados });
  servidor?.close();
  await pool.end();
});

describe('revalidação do access token', () => {
  it('desativar o usuário derruba o token antigo na requisição seguinte', async () => {
    const alvo = await criarUsuario(PERFIS.AUDITOR);
    const { access_token: token } = await entrar(alvo);
    assert.equal((await req('/auth/me', { token })).status, 200);

    const r = await req(`/usuarios/${alvo.id}`, { metodo: 'PUT', token: tokenAdmin, corpo: { ativo: false } });
    assert.equal(r.status, 200);

    assert.equal((await req('/auth/me', { token })).status, 401);
    assert.equal((await req('/auditorias', { token })).status, 401);
  });

  it('excluir o usuário derruba o token antigo', async () => {
    const alvo = await criarUsuario(PERFIS.AUDITOR);
    const { access_token: token } = await entrar(alvo);
    assert.equal((await req('/auth/me', { token })).status, 200);

    assert.equal((await req(`/usuarios/${alvo.id}`, { metodo: 'DELETE', token: tokenAdmin })).status, 204);
    assert.equal((await req('/auth/me', { token })).status, 401);
    assert.equal((await req('/auditorias', { token })).status, 401);
  });

  it('remover um vínculo derruba o token que ainda carrega a permissão antiga', async () => {
    const alvo = await criarUsuario(PERFIS.AUDITOR);
    const { access_token: token } = await entrar(alvo);
    assert.equal((await req('/auditorias', { token })).status, 200);

    const { rows } = await query('SELECT id FROM usuarios_perfis WHERE usuario_id = $1', [alvo.id]);
    const r = await req(`/usuarios/${alvo.id}/perfis/${rows[0].id}`, { metodo: 'DELETE', token: tokenAdmin });
    assert.equal(r.status, 200);

    assert.equal((await req('/auditorias', { token })).status, 401);
  });

  it('logout-all e logout encerram o access token das sessões atingidas', async () => {
    const alvo = await criarUsuario(PERFIS.AUDITOR);
    const a = await entrar(alvo);
    const b = await entrar(alvo);
    assert.equal((await req('/auth/me', { token: a.access_token })).status, 200);

    // logout de UMA sessão não derruba a outra
    await req('/auth/logout', { metodo: 'POST', corpo: { refresh_token: a.refresh_token } });
    assert.equal((await req('/auth/me', { token: a.access_token })).status, 401);
    assert.equal((await req('/auth/me', { token: b.access_token })).status, 200);

    assert.equal((await req('/auth/logout-all', { metodo: 'POST', token: b.access_token })).status, 200);
    assert.equal((await req('/auth/me', { token: b.access_token })).status, 401);
  });

  it('a rotação do refresh não derruba o access token da mesma sessão', async () => {
    const alvo = await criarUsuario(PERFIS.AUDITOR);
    const a = await entrar(alvo);
    const novo = await req('/auth/refresh', { metodo: 'POST', corpo: { refresh_token: a.refresh_token } });
    assert.equal(novo.status, 200);
    assert.equal((await req('/auth/me', { token: a.access_token })).status, 200);
    assert.equal((await req('/auth/me', { token: novo.dados.access_token })).status, 200);
  });

  it('mudança feita por outro processo (sem invalidar o cache) vale após o TTL, não antes', async () => {
    const alvo = await criarUsuario(PERFIS.AUDITOR);
    const { access_token: token } = await entrar(alvo);
    assert.equal((await req('/auth/me', { token })).status, 200);

    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
      // escrita direta no banco = outro processo: este não conhece a mudança
      await query('UPDATE usuarios SET ativo = FALSE WHERE id = $1', [alvo.id]);
      assert.equal((await req('/auth/me', { token })).status, 200, 'dentro do TTL o cache ainda vale');

      mock.timers.tick(sessaoCache.TTL_MS + 1000);
      assert.equal((await req('/auth/me', { token })).status, 401, 'após o TTL o estado é relido');
    } finally {
      mock.timers.reset();
    }
  });
});
