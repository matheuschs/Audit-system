import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';

/**
 * Perfil Gestor Regional (out/2026) e o cadastro de usuário com acesso.
 *
 * - O perfil só existe preso a uma regional: GLOBAL ou LOJA → 422
 *   `GESTOR_REGIONAL_EXIGE_REGIONAL`, inclusive na criação (que é atômica:
 *   o usuário não fica criado sem o acesso pedido).
 * - Acompanha e aprova: lista auditorias e lojas da SUA regional, aprova e
 *   avalia justificativa, mas não cria auditoria nem mexe em cadastro.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8).toUpperCase();

let servidor;
let base;
let tokenAdmin;
let regionalA;
let regionalB;
let lojaA;
let lojaB;

const criados = { usuarios: [], lojas: [] };
const regionaisCriadas = [];

async function criarUsuarioSql(perfil) {
  const email = `gregional.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Usuário ${perfil} ${sufixo}`, email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil],
  );
  return { id: String(rows[0].id), email };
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

async function criarRegional(rotulo) {
  const { rows } = await query(
    'INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id',
    [`GR${rotulo}${sufixo}`.slice(0, 20), `Regional ${rotulo} ${sufixo}`],
  );
  regionaisCriadas.push(rows[0].id);
  return String(rows[0].id);
}

async function criarLoja(rotulo, regionalId) {
  const { rows } = await query(
    `INSERT INTO lojas (codigo_loja, nome_loja, estado, regional_id, status)
     VALUES ($1, $2, 'CE', $3, 'ATIVA') RETURNING id`,
    [`GL${rotulo}${sufixo}`.slice(0, 20), `Loja ${rotulo} ${sufixo}`, regionalId],
  );
  criados.lojas.push(rows[0].id);
  return String(rows[0].id);
}

/** Cria pela API (como o pop-up da tela) e devolve a resposta. */
async function cadastrar(perfis, extra = {}) {
  const email = `gregional.api.${randomUUID().slice(0, 8)}@exemplo.local`;
  const r = await req('/usuarios', {
    metodo: 'POST',
    corpo: { nome: `Cadastro ${sufixo}`, email, senha: SENHA, perfis, ...extra },
  });
  if (r.status === 201) criados.usuarios.push(r.dados.id);
  return { ...r, email };
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((resolve) => servidor.once('listening', resolve));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuarioSql(PERFIS.ADMIN);
  tokenAdmin = await entrar(admin.email);

  regionalA = await criarRegional('A');
  regionalB = await criarRegional('B');
  lojaA = await criarLoja('A', regionalA);
  lojaB = await criarLoja('B', regionalB);
});

after(async () => {
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  servidor.close();
});

// ---------------------------------------------------------------------------

describe('cadastro de usuário já com perfil e abrangência', () => {
  it('Gestor Regional com regional → 201 e o vínculo REGIONAL vem na resposta', async () => {
    const r = await cadastrar([{ perfil: 'GESTOR_REGIONAL', escopo_tipo: 'REGIONAL', escopo_id: regionalA }]);
    assert.equal(r.status, 201, JSON.stringify(r.dados));
    assert.equal(r.dados.vinculos.length, 1);
    assert.equal(r.dados.vinculos[0].perfil, 'GESTOR_REGIONAL');
    assert.equal(r.dados.vinculos[0].escopo_tipo, 'REGIONAL');
    assert.equal(String(r.dados.vinculos[0].escopo_id), regionalA);
  });

  it('Gestor Regional com abrangência de rede inteira → 422 e o usuário NÃO é criado', async () => {
    const r = await cadastrar([{ perfil: 'GESTOR_REGIONAL', escopo_tipo: 'GLOBAL' }]);
    assert.equal(r.status, 422, JSON.stringify(r.dados));
    assert.equal(r.dados.error.codigo, 'GESTOR_REGIONAL_EXIGE_REGIONAL');
    const { rows } = await query('SELECT id FROM usuarios WHERE email = $1', [r.email]);
    assert.equal(rows.length, 0, 'a criação é atômica: sem o acesso, nada é gravado');
  });

  it('Gestor Regional com abrangência de loja → 422', async () => {
    const r = await cadastrar([{ perfil: 'GESTOR_REGIONAL', escopo_tipo: 'LOJA', escopo_id: lojaA }]);
    assert.equal(r.status, 422, JSON.stringify(r.dados));
  });

  it('outros perfis seguem aceitando rede inteira, e sem perfil continua permitido', async () => {
    const comPerfil = await cadastrar([{ perfil: 'DIRETORIA', escopo_tipo: 'GLOBAL' }]);
    assert.equal(comPerfil.status, 201, JSON.stringify(comPerfil.dados));
    const semPerfil = await cadastrar([]);
    assert.equal(semPerfil.status, 201, JSON.stringify(semPerfil.dados));
    assert.equal(semPerfil.dados.vinculos.length, 0);
  });

  it('vincular depois (POST /usuarios/:id/perfis) aplica a mesma regra', async () => {
    const r = await cadastrar([]);
    const errado = await req(`/usuarios/${r.dados.id}/perfis`, {
      metodo: 'POST', corpo: { perfil: 'GESTOR_REGIONAL', escopo_tipo: 'GLOBAL' },
    });
    assert.equal(errado.status, 422, JSON.stringify(errado.dados));
    const certo = await req(`/usuarios/${r.dados.id}/perfis`, {
      metodo: 'POST', corpo: { perfil: 'GESTOR_REGIONAL', escopo_tipo: 'REGIONAL', escopo_id: regionalB },
    });
    assert.equal(certo.status, 201, JSON.stringify(certo.dados));
  });
});

describe('o que o Gestor Regional pode fazer', () => {
  let token;

  before(async () => {
    const r = await cadastrar([{ perfil: 'GESTOR_REGIONAL', escopo_tipo: 'REGIONAL', escopo_id: regionalA }]);
    assert.equal(r.status, 201, JSON.stringify(r.dados));
    await query('UPDATE usuarios SET deve_trocar_senha = FALSE WHERE id = $1', [r.dados.id]);
    token = await entrar(r.email);
  });

  // RN-57 (18/11/2026): não há mais aprovação nem justificativa, então `auditoria.aprovar` e
  // `justificativa.avaliar` saíram do perfil. Ele só acompanha a regional.
  it('permissões: acompanha a regional, sem aprovar, criar auditoria nem mexer em cadastro', async () => {
    const r = await req('/auth/me', { token });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const perms = new Set(r.dados.permissoes);
    for (const p of ['auditoria.listar',
      'indicador.visualizar', 'relatorio.visualizar', 'relatorio.exportar',
      'agenda.visualizar', 'loja.listar', 'desempenho.equipe_visualizar']) {
      assert.ok(perms.has(p), `deveria ter ${p}`);
    }
    for (const p of ['auditoria.criar', 'auditoria.contar', 'auditoria.aprovar', 'justificativa.avaliar',
      'loja.criar', 'loja.editar', 'usuario.criar', 'perfil.gerenciar']) {
      assert.ok(!perms.has(p), `não deveria ter ${p}`);
    }
  });

  it('enxerga só as lojas da própria regional', async () => {
    const r = await req(`/lojas?q=${sufixo}&limit=50`, { token });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const ids = r.dados.data.map((l) => String(l.id));
    assert.ok(ids.includes(lojaA), 'vê a loja da sua regional');
    assert.ok(!ids.includes(lojaB), 'não vê a loja de outra regional');
  });

  it('não cadastra loja nem cria auditoria (403)', async () => {
    const loja = await req('/lojas', {
      token, metodo: 'POST', corpo: { codigo_loja: `X${sufixo}`, nome_loja: 'X', estado: 'CE' },
    });
    assert.equal(loja.status, 403);
    const auditoria = await req('/auditorias', {
      token, metodo: 'POST', corpo: { loja_id: lojaA, data_prevista: '2026-12-20' },
    });
    assert.equal(auditoria.status, 403);
  });
});
