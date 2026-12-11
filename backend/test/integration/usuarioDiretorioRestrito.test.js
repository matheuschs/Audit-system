import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';

/**
 * `usuario.listar` é de quem monta equipe (Auditor, Gestor de Auditoria). Sem a permissão de
 * administrar usuários (`usuario.editar`), o diretório se resume aos candidatos a equipe e aos
 * campos do seletor: sem ADMIN/Diretoria, sem telefone, sem dados de acesso.
 */

const SENHA = 'SenhaDeTeste123';
let servidor;
let base;
const criados = [];
const marca = randomUUID().slice(0, 8);

async function criarUsuario(perfil, { ativo = true, telefone = null, escopo = {} } = {}) {
  const email = `dir.${marca}.${randomUUID().slice(0, 6)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha, telefone, matricula)
     VALUES ($1, $2, $3, $4, FALSE, $5, $6) RETURNING id`,
    [`Dir ${perfil} ${marca}`, email, await hashSenha(SENHA), ativo, telefone, `M${randomUUID().slice(0, 5)}`],
  );
  criados.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, $3, $4 FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil, escopo.tipo ?? 'GLOBAL', escopo.id ?? null],
  );
  return { id: String(rows[0].id), email };
}

async function req(caminho, token) {
  const r = await fetch(`${base}${caminho}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
  return { status: r.status, dados: await r.json() };
}

async function tokenDe(u) {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` },
    body: JSON.stringify({ email: u.email, senha: SENHA }),
  });
  return (await r.json()).access_token;
}

const pessoas = {};
const tokens = {};

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;
  pessoas.admin = await criarUsuario(PERFIS.ADMIN, { telefone: '11999990001' });
  pessoas.diretoria = await criarUsuario(PERFIS.DIRETORIA, { telefone: '11999990002' });
  pessoas.auditor = await criarUsuario(PERFIS.AUDITOR, { telefone: '11999990003' });
  pessoas.gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA, { telefone: '11999990004' });
  pessoas.ajudante = await criarUsuario(PERFIS.AJUDANTE, { telefone: '11999990005' });
  pessoas.gestorLoja = await criarUsuario(PERFIS.GESTOR_LOJA, { telefone: '11999990006' });
  pessoas.inativo = await criarUsuario(PERFIS.AUDITOR, { ativo: false, telefone: '11999990007' });
  for (const k of ['admin', 'auditor', 'gestor']) tokens[k] = await tokenDe(pessoas[k]);
});

after(async () => {
  await limparMassaDeTeste({ usuarios: criados });
  servidor?.close();
  await pool.end();
});

const CAMPOS_DO_SELETOR = new Set(['id', 'nome', 'email', 'matricula', 'ativo', 'vinculos']);

describe('diretório de usuários para quem só monta equipe', () => {
  for (const quem of ['auditor', 'gestor']) {
    it(`${quem}: lista só candidatos a equipe, sem ADMIN/Diretoria e sem dados de contato`, async () => {
      const r = await req(`/usuarios?q=${marca}&limit=200`, tokens[quem]);
      assert.equal(r.status, 200);
      const geral = await req('/usuarios?limit=200', tokens[quem]);
      assert.equal(geral.status, 200);

      const { rows } = await query(
        `SELECT DISTINCT up.usuario_id AS id FROM usuarios_perfis up JOIN perfis p ON p.id = up.perfil_id
          WHERE p.codigo IN ('ADMIN', 'DIRETORIA')`,
      );
      const proibidos = new Set(rows.map((x) => String(x.id)));
      const ids = r.dados.data.map((u) => u.id);

      assert.ok(!ids.some((id) => proibidos.has(id)), 'ADMIN/Diretoria não aparecem');
      assert.ok(!geral.dados.data.some((u) => proibidos.has(u.id)), 'nem na primeira página geral');
      assert.ok(geral.dados.data.length > 0);
      assert.ok(ids.includes(pessoas.ajudante.id));
      assert.ok(ids.includes(pessoas.gestorLoja.id), 'o Gestor de Loja segue sendo candidato a Responsável');
      assert.ok(!ids.includes(pessoas.inativo.id), 'inativo não é candidato');

      for (const u of r.dados.data) {
        for (const campo of Object.keys(u)) assert.ok(CAMPOS_DO_SELETOR.has(campo), `campo ${campo} não deveria sair`);
        for (const v of u.vinculos) assert.deepEqual(Object.keys(v), ['perfil']);
      }
      const gl = r.dados.data.find((u) => u.id === pessoas.gestorLoja.id);
      assert.deepEqual(gl.vinculos, [{ perfil: 'GESTOR_LOJA' }]);
      assert.ok(!JSON.stringify(r.dados).includes('1199999'), 'nenhum telefone na resposta');
    });

    it(`${quem}: /usuarios/:id fora do conjunto responde 404 e dentro devolve só o resumo`, async () => {
      for (const alvo of [pessoas.admin, pessoas.diretoria, pessoas.inativo]) {
        assert.equal((await req(`/usuarios/${alvo.id}`, tokens[quem])).status, 404);
      }
      const ok = await req(`/usuarios/${pessoas.ajudante.id}`, tokens[quem]);
      assert.equal(ok.status, 200);
      assert.ok(Object.keys(ok.dados).every((c) => CAMPOS_DO_SELETOR.has(c)));
    });
  }

  it('o filtro por perfil e a busca continuam funcionando no recorte', async () => {
    const r = await req(`/usuarios?perfil=AUDITOR&q=${marca}&ativo=true`, tokens.auditor);
    const ids = r.dados.data.map((u) => u.id);
    assert.ok(ids.includes(pessoas.auditor.id));
    assert.ok(!ids.includes(pessoas.ajudante.id));
  });

  it('quem administra usuários continua vendo tudo, com contato e dados de acesso', async () => {
    const r = await req(`/usuarios?q=${marca}&limit=200`, tokens.admin);
    const ids = r.dados.data.map((u) => u.id);
    for (const alvo of [pessoas.admin, pessoas.diretoria, pessoas.inativo, pessoas.ajudante]) assert.ok(ids.includes(alvo.id));
    assert.equal(r.dados.data.find((u) => u.id === pessoas.admin.id).telefone, '11999990001');
    const um = await req(`/usuarios/${pessoas.admin.id}`, tokens.admin);
    assert.equal(um.status, 200);
    assert.equal(um.dados.telefone, '11999990001');
    assert.ok('ultimo_login_em' in um.dados);
    const inativo = await req(`/usuarios/${pessoas.inativo.id}`, tokens.admin);
    assert.equal(inativo.status, 200);
    assert.equal(inativo.dados.telefone, '11999990007');
  });
});
