import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';

/** Enquanto `deve_trocar_senha` for verdadeiro, o servidor só atende /auth/me, trocar-senha e logout. */

const SENHA = 'SenhaProvisoria123';
let servidor;
let base;
const criados = [];

async function criarUsuario(perfil, { deveTrocar }) {
  const email = `teste.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, $4) RETURNING id`,
    [`Usuário ${perfil}`, email, await hashSenha(SENHA), deveTrocar],
  );
  criados.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo)
     SELECT $1, id, 'GLOBAL' FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil],
  );
  return { id: rows[0].id, email };
}

async function req(caminho, { metodo = 'GET', corpo, token } = {}) {
  const headers = { Accept: 'application/json' };
  if (corpo) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${base}${caminho}`, { method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined });
  const texto = await r.text();
  return { status: r.status, dados: texto ? JSON.parse(texto) : null };
}

const entrar = (u, senha = SENHA) => req('/auth/login', { metodo: 'POST', corpo: { email: u.email, senha } });

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;
});

after(async () => {
  await limparMassaDeTeste({ usuarios: criados });
  servidor?.close();
  await pool.end();
});

describe('senha provisória', () => {
  it('bloqueia todo o resto da API com 403 SENHA_PROVISORIA_PENDENTE e deixa trocar a senha', async () => {
    const u = await criarUsuario(PERFIS.AUDITOR, { deveTrocar: true });
    const login = await entrar(u);
    assert.equal(login.status, 200);
    assert.equal(login.dados.deve_trocar_senha, true);
    const token = login.dados.access_token;

    for (const caminho of ['/auditorias', '/usuarios', '/meta/enums', '/notificacoes']) {
      const r = await req(caminho, { token });
      assert.equal(r.status, 403, caminho);
      assert.equal(r.dados.error.codigo, 'SENHA_PROVISORIA_PENDENTE', caminho);
    }
    assert.equal((await req('/auth/logout-all', { metodo: 'POST', token })).status, 403);

    const eu = await req('/auth/me', { token });
    assert.equal(eu.status, 200);
    assert.equal(eu.dados.usuario.deve_trocar_senha, true);

    const troca = await req('/auth/trocar-senha', {
      metodo: 'POST', token, corpo: { senha_atual: SENHA, senha_nova: 'SenhaDefinitiva123' },
    });
    assert.equal(troca.status, 200);

    const novo = await entrar(u, 'SenhaDefinitiva123');
    assert.equal(novo.status, 200);
    assert.equal(novo.dados.deve_trocar_senha, false);
    assert.equal((await req('/auditorias', { token: novo.dados.access_token })).status, 200);
  });

  it('o logout continua disponível e o refresh não prende o usuário', async () => {
    const u = await criarUsuario(PERFIS.AUDITOR, { deveTrocar: true });
    const login = await entrar(u);
    const renovado = await req('/auth/refresh', { metodo: 'POST', corpo: { refresh_token: login.dados.refresh_token } });
    assert.equal(renovado.status, 200);
    assert.equal((await req('/auditorias', { token: renovado.dados.access_token })).status, 403);
    const saida = await req('/auth/logout', { metodo: 'POST', corpo: { refresh_token: renovado.dados.refresh_token } });
    assert.equal(saida.status, 204);
  });

  it('o login e o acesso de quem não tem senha provisória seguem normais', async () => {
    const u = await criarUsuario(PERFIS.AUDITOR, { deveTrocar: false });
    const login = await entrar(u);
    assert.equal((await req('/auditorias', { token: login.dados.access_token })).status, 200);
  });

  it('o reset feito por um administrador obriga a trocar a senha no login seguinte', async () => {
    const admin = await criarUsuario(PERFIS.ADMIN, { deveTrocar: false });
    const alvo = await criarUsuario(PERFIS.AUDITOR, { deveTrocar: false });
    const a = (await entrar(admin)).dados.access_token;
    const r = await req(`/usuarios/${alvo.id}/resetar-senha`, { metodo: 'POST', token: a, corpo: {} });
    assert.equal(r.status, 200);
    const login = await entrar(alvo, r.dados.senha_provisoria);
    assert.equal(login.dados.deve_trocar_senha, true);
    assert.equal((await req('/auditorias', { token: login.dados.access_token })).status, 403);
  });
});
