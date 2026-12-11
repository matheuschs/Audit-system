import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { LIMIAR_ATRASO } from '../../src/services/auth/bloqueioLogin.js';
import { limparMassaDeTeste } from '../limpeza.js';

/**
 * Bloqueio de login por e-mail + IP, igual para e-mail existente e inexistente: ninguém enumera
 * contas pela resposta e ninguém trava a conta de outra pessoa a partir de outro IP.
 */

const SENHA = 'SenhaDeTeste123';
let servidor;
let base;
const criados = [];
const ipAleatorio = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

async function criarUsuario() {
  const email = `teste.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ('Usuário bloqueio', $1, $2, TRUE, FALSE) RETURNING id`,
    [email, await hashSenha(SENHA)],
  );
  criados.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo)
     SELECT $1, id, 'GLOBAL' FROM perfis WHERE codigo = $2`,
    [rows[0].id, PERFIS.AUDITOR],
  );
  return { id: rows[0].id, email };
}

async function login(email, senha, ip) {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ email, senha }),
  });
  const dados = await r.json();
  return { status: r.status, codigo: dados.error?.codigo, mensagem: dados.error?.mensagem, dados };
}

async function errar(email, ip, vezes) {
  const respostas = [];
  for (let i = 0; i < vezes; i += 1) respostas.push(await login(email, 'senhaErrada123456', ip));
  return respostas;
}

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

describe('bloqueio de login', () => {
  it('e-mail existente e inexistente produzem a mesma sequência de respostas', async () => {
    const u = await criarUsuario();
    const ip = ipAleatorio();
    const existente = await errar(u.email, ip, 7);
    const inexistente = await errar(`ninguem.${randomUUID().slice(0, 8)}@exemplo.local`, ip, 7);

    const forma = (rs) => rs.map((r) => [r.status, r.codigo, r.mensagem]);
    assert.deepEqual(forma(existente), forma(inexistente));
    assert.equal(existente[4].codigo, 'NAO_AUTENTICADO');
    assert.equal(existente[5].codigo, 'CONTA_BLOQUEADA');
  });

  it('o bloqueio vale para o IP atacante, inclusive com a senha certa', async () => {
    const u = await criarUsuario();
    const ip = ipAleatorio();
    await errar(u.email, ip, 5);
    const certa = await login(u.email, SENHA, ip);
    assert.equal(certa.status, 401);
    assert.equal(certa.codigo, 'CONTA_BLOQUEADA');
  });

  it('um atacante em outro IP não bloqueia o dono da conta, e o banco não guarda o bloqueio', async () => {
    const u = await criarUsuario();
    await errar(u.email, ipAleatorio(), 6);

    const dono = await login(u.email, SENHA, ipAleatorio());
    assert.equal(dono.status, 200, 'o dono entra do próprio IP');

    const { rows } = await query('SELECT tentativas_login, bloqueado_ate FROM usuarios WHERE id = $1', [u.id]);
    assert.equal(rows[0].tentativas_login, 0);
    assert.equal(rows[0].bloqueado_ate, null);
  });

  it('login bem-sucedido zera as falhas do par e-mail+IP', async () => {
    const u = await criarUsuario();
    const ip = ipAleatorio();
    await errar(u.email, ip, 4);
    assert.equal((await login(u.email, SENHA, ip)).status, 200);
    const depois = await errar(u.email, ip, 4);
    assert.ok(depois.every((r) => r.codigo === 'NAO_AUTENTICADO'));
  });

  it('falhas de muitos IPs contra uma conta só atrasam: o dono com a senha certa ainda entra', async () => {
    const u = await criarUsuario();
    for (let i = 0; i < LIMIAR_ATRASO; i += 1) await login(u.email, 'senhaErrada123456', ipAleatorio());
    const t0 = Date.now();
    const certa = await login(u.email, SENHA, ipAleatorio());
    assert.equal(certa.status, 200);
    assert.ok(Date.now() - t0 >= 900, 'a tentativa esperou o atraso');
  });
});
