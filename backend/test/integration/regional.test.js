import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';

/**
 * Cadastro de Regionais (tela `/regionais`): UF (só Nordeste) e gestor.
 *
 * `uf` e `gestor_usuario_id` são opcionais. No PUT seguem a mesma
 * regra do e-mail: omitir preserva, `null` explícito limpa. O gestor precisa
 * ser um usuário existente e ativo. Só a listagem junta nome/e-mail do gestor.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8).toUpperCase();

let servidor;
let base;
let tokenAdmin;
let tokenAuditor;
let gestor;

const criados = { usuarios: [] };
const regionaisCriadas = [];

async function criarUsuario(perfil, nome = `Usuário ${perfil} ${sufixo}`) {
  const email = `regional.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [nome, email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil],
  );
  return { id: String(rows[0].id), email, nome };
}

async function entrar(email) {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  return (await r.json()).access_token;
}

async function req(caminho, { metodo = 'GET', corpo, token = tokenAdmin } = {}) {
  const opcoes = { method: metodo, headers: { Authorization: `Bearer ${token}` } };
  if (corpo !== undefined) {
    opcoes.headers['Content-Type'] = 'application/json';
    opcoes.body = JSON.stringify(corpo);
  }
  const r = await fetch(`${base}${caminho}`, opcoes);
  const texto = await r.text();
  return { status: r.status, dados: texto ? JSON.parse(texto) : null };
}

let proximo = 0;
function codigoRegional() {
  proximo += 1;
  return `RG${proximo}${sufixo}`.slice(0, 20);
}

async function criarRegional(corpo) {
  const r = await req('/regionais', { metodo: 'POST', corpo: { codigo: codigoRegional(), nome: `Regional ${sufixo} ${proximo}`, ...corpo } });
  if (r.status === 201) regionaisCriadas.push(r.dados.id);
  return r;
}

async function naListagem(id) {
  const r = await req('/regionais');
  assert.equal(r.status, 200);
  return r.dados.data.find((x) => x.id === String(id));
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((resolve) => servidor.once('listening', resolve));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  tokenAdmin = await entrar(admin.email);
  const auditor = await criarUsuario(PERFIS.AUDITOR);
  tokenAuditor = await entrar(auditor.email);
  gestor = await criarUsuario(PERFIS.GESTOR_REGIONAL, `Gestora Regional ${sufixo}`);
});

after(async () => {
  // As regionais apontam para os usuários de teste (created_by e gestor):
  // somem antes deles.
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL, gestor_usuario_id = NULL WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await limparMassaDeTeste(criados);
  servidor.close();
});

// ---------------------------------------------------------------------------

describe('criar com UF (só Nordeste) e gestor', () => {
  it('POST com uf e gestor → 201, e a listagem traz o nome/e-mail do gestor', async () => {
    const r = await criarRegional({ uf: 'CE', gestor_usuario_id: gestor.id });
    assert.equal(r.status, 201, JSON.stringify(r.dados));
    assert.equal(r.dados.uf, 'CE');
    assert.equal(r.dados.gestor.id, gestor.id);

    const listada = await naListagem(r.dados.id);
    assert.ok(listada, 'a regional criada aparece na listagem');
    assert.equal(listada.uf, 'CE');
    assert.deepEqual(listada.gestor, { id: gestor.id, nome: gestor.nome, email: gestor.email });
  });

  it('POST sem os campos novos continua aceito (são opcionais)', async () => {
    const r = await criarRegional({});
    assert.equal(r.status, 201, JSON.stringify(r.dados));
    assert.equal(r.dados.uf, null);
    assert.equal(r.dados.gestor, null);

    const listada = await naListagem(r.dados.id);
    assert.equal(listada.uf, null);
    assert.equal(listada.gestor, null);
  });

  it('UF fora do Nordeste → 400', async () => {
    // Minúscula é aceita e normalizada.
    const minuscula = await criarRegional({ uf: 'ce' });
    assert.equal(minuscula.status, 201, JSON.stringify(minuscula.dados));
    assert.equal(minuscula.dados.uf, 'CE');

    // Fora do Nordeste (SP, RJ), inexistente (XX) ou vazia: tudo recusado.
    for (const uf of ['SP', 'RJ', 'XX', '']) {
      const r = await criarRegional({ uf });
      assert.equal(r.status, 400, `"${uf}" deveria ser recusada (recebeu ${r.status})`);
    }
  });

  it('gestor inativo ou inexistente → 422 GESTOR_INEXISTENTE_OU_INATIVO', async () => {
    const inativo = await criarUsuario(PERFIS.GESTOR_REGIONAL);
    await query('UPDATE usuarios SET ativo = FALSE WHERE id = $1', [inativo.id]);

    for (const gestorId of [inativo.id, '999999999']) {
      const r = await criarRegional({ gestor_usuario_id: gestorId });
      assert.equal(r.status, 422);
      assert.equal(r.dados.error.codigo, 'GESTOR_INEXISTENTE_OU_INATIVO');
    }
  });

  it('gestor sem o perfil Gestor Regional → 422 GESTOR_SEM_PERFIL_GESTOR_REGIONAL', async () => {
    const gestorAuditoria = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    const r = await criarRegional({ gestor_usuario_id: gestorAuditoria.id });
    assert.equal(r.status, 422, JSON.stringify(r.dados));
    assert.equal(r.dados.error.codigo, 'GESTOR_SEM_PERFIL_GESTOR_REGIONAL');
  });

  it('opções com ?perfil=GESTOR_REGIONAL listam só quem tem o perfil', async () => {
    const gestorAuditoria = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    const r = await req('/lojas/opcoes/responsaveis?perfil=GESTOR_REGIONAL');
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const ids = r.dados.data.map((u) => u.id);
    assert.ok(ids.includes(gestor.id), 'o Gestor Regional aparece');
    assert.ok(!ids.includes(gestorAuditoria.id), 'quem não tem o perfil não aparece');
    const invalido = await req('/lojas/opcoes/responsaveis?perfil=NAO_EXISTE');
    assert.equal(invalido.status, 400);
  });

  it('auditor (sem loja.criar) não cria regional', async () => {
    const r = await req('/regionais', {
      metodo: 'POST', token: tokenAuditor, corpo: { codigo: codigoRegional(), nome: 'Não deveria', uf: 'PE' },
    });
    assert.equal(r.status, 403);
  });
});

describe('editar: omitir preserva, null limpa', () => {
  it('PUT só com o nome preserva UF e gestor', async () => {
    const criada = await criarRegional({ uf: 'PE', gestor_usuario_id: gestor.id, email: 'regional@exemplo.local' });
    assert.equal(criada.status, 201);

    const r = await req(`/regionais/${criada.dados.id}`, { metodo: 'PUT', corpo: { nome: `Renomeada ${sufixo}` } });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.uf, 'PE');
    assert.equal(r.dados.gestor.id, gestor.id);
    assert.equal(r.dados.email, 'regional@exemplo.local');
  });

  it('PUT trocando a UF e o gestor', async () => {
    const outro = await criarUsuario(PERFIS.GESTOR_REGIONAL, `Outro Gestor ${sufixo}`);
    const criada = await criarRegional({ uf: 'BA', gestor_usuario_id: gestor.id });

    const r = await req(`/regionais/${criada.dados.id}`, {
      metodo: 'PUT', corpo: { uf: 'MA', gestor_usuario_id: outro.id },
    });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.uf, 'MA');

    const listada = await naListagem(criada.dados.id);
    assert.deepEqual(listada.gestor, { id: outro.id, nome: outro.nome, email: outro.email });
  });

  it('PUT com null explícito limpa UF e gestor (e só eles)', async () => {
    const criada = await criarRegional({ uf: 'RN', gestor_usuario_id: gestor.id, email: 'manter@exemplo.local' });

    const r = await req(`/regionais/${criada.dados.id}`, {
      metodo: 'PUT', corpo: { uf: null, gestor_usuario_id: null },
    });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.uf, null);
    assert.equal(r.dados.gestor, null);
    assert.equal(r.dados.email, 'manter@exemplo.local', 'o e-mail omitido foi preservado');

    const { rows } = await query('SELECT uf, gestor_usuario_id FROM regionais WHERE id = $1', [criada.dados.id]);
    assert.equal(rows[0].uf, null);
    assert.equal(rows[0].gestor_usuario_id, null);
  });

  it('PUT com UF inválida → 400; com gestor inativo → 422, sem alterar nada', async () => {
    const criada = await criarRegional({ uf: 'CE', gestor_usuario_id: gestor.id });
    const inativo = await criarUsuario(PERFIS.GESTOR_REGIONAL);
    await query('UPDATE usuarios SET ativo = FALSE WHERE id = $1', [inativo.id]);

    const ufRuim = await req(`/regionais/${criada.dados.id}`, { metodo: 'PUT', corpo: { uf: 'SP' } });
    assert.equal(ufRuim.status, 400);

    const gestorRuim = await req(`/regionais/${criada.dados.id}`, { metodo: 'PUT', corpo: { gestor_usuario_id: inativo.id } });
    assert.equal(gestorRuim.status, 422);
    assert.equal(gestorRuim.dados.error.codigo, 'GESTOR_INEXISTENTE_OU_INATIVO');

    const listada = await naListagem(criada.dados.id);
    assert.equal(listada.uf, 'CE');
    assert.equal(listada.gestor.id, gestor.id);
  });
});
