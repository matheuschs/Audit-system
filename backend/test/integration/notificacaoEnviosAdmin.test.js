import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';

/** Tela administrativa "Envios": filtros, resumo e reenvio de falhas. */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let token;
let tokenSemPermissao;
let envioFalhou;
let envioEnviado;
const usuarios = [];

async function criarUsuario(perfil, nome) {
  const email = `envios.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [nome, email, await hashSenha(SENHA)],
  );
  usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo)
     SELECT $1, id, 'GLOBAL' FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil],
  );
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  return { id: rows[0].id, token: (await login.json()).access_token };
}

async function novoEnvio(usuarioId, status, canal = 'EMAIL') {
  const { rows: [n] } = await query(
    `INSERT INTO notificacoes (tipo_codigo, categoria, prioridade, destinatario_usuario_id,
                               titulo, resumo, entidade_tipo, chave_dedupe)
     SELECT codigo, categoria, 'INFORMATIVA', $1, 'Teste envios', 'r', 'AUDITORIA', $2
       FROM notificacao_tipos LIMIT 1 RETURNING id`,
    [usuarioId, `envios-${randomUUID()}`],
  );
  const { rows: [e] } = await query(
    `INSERT INTO notificacao_envios (notificacao_id, canal, destinatario, assunto, corpo, status,
                                     tentativas, mensagem_erro)
     VALUES ($1, $2, 'fulano@exemplo.local', 'Assunto X', '<p>x</p>', $3::varchar, 5,
             CASE WHEN $3::varchar = 'FALHOU' THEN 'smtp caiu' END) RETURNING id`,
    [n.id, canal, status],
  );
  return e.id;
}

const chamar = (caminho, { metodo = 'GET', t = token } = {}) => fetch(`${base}${caminho}`, {
  method: metodo, headers: { Authorization: `Bearer ${t}` },
}).then(async (r) => ({ status: r.status, dados: await r.json() }));

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((resolve) => servidor.once('listening', resolve));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN, `Zeta Admin ${sufixo}`);
  token = admin.token;
  tokenSemPermissao = (await criarUsuario(PERFIS.AUDITOR, `Zeta Auditor ${sufixo}`)).token;
  envioFalhou = await novoEnvio(admin.id, 'FALHOU');
  envioEnviado = await novoEnvio(admin.id, 'ENVIADA');
});

after(async () => {
  await query('DELETE FROM notificacoes WHERE destinatario_usuario_id = ANY($1::int[])', [usuarios]);
  await limparMassaDeTeste({ usuarios });
  servidor?.close();
  await pool.end();
});

describe('Envios (admin)', () => {
  it('lista com filtros de situação e busca por nome', async () => {
    const r = await chamar(`/notificacoes/envios?status=FALHOU&busca=Zeta Admin ${sufixo}`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.total, 1);
    assert.equal(r.dados.data[0].mensagemErro, 'smtp caiu');
    assert.equal(r.dados.data[0].assunto, 'Assunto X');
    assert.match(r.dados.data[0].destinoMascarado, /^f\*\*\*@/);
  });

  it('resumo conta por situação', async () => {
    const r = await chamar('/notificacoes/envios/resumo');
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const falhou = r.dados.porStatus.find((l) => l.canal === 'EMAIL' && l.status === 'FALHOU');
    assert.ok(falhou.total >= 1);
  });

  it('reenviar devolve FALHOU à fila; enviada não pode', async () => {
    const ok = await chamar(`/notificacoes/envios/${envioFalhou}/reenviar`, { metodo: 'POST' });
    assert.equal(ok.status, 200, JSON.stringify(ok.dados));
    const { rows: [e] } = await query('SELECT status, tentativas FROM notificacao_envios WHERE id = $1', [envioFalhou]);
    assert.deepEqual([e.status, e.tentativas], ['PENDENTE', 0]);

    const nao = await chamar(`/notificacoes/envios/${envioEnviado}/reenviar`, { metodo: 'POST' });
    assert.equal(nao.status, 409);
  });

  it('exige permissão de gerenciar regras', async () => {
    const r = await chamar('/notificacoes/envios/resumo', { t: tokenSemPermissao });
    assert.equal(r.status, 403);
  });
});
