import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';
import env from '../../src/config/env.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * Contagem visual por IA com a feature DESLIGADA — o padrão de todo
 * ambiente sem OPENAI_API_KEY (VISUAL_COUNT_ENABLED=false, ver env.js).
 *
 * Arquivo próprio, de propósito: `env` é `Object.freeze`d (falha rápido, sem
 * flag mudando em runtime) — a única forma honesta de testar "desligado" é
 * rodar este processo SEM a variável, em vez de mutar `env` no meio do
 * teste (ver visualCount.test.js, que exige VISUAL_COUNT_ENABLED=true).
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let token;
let tokenAuditor;
let auditoriaId;
let lojaId;
let regionalId;
let marcaId;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

async function req(caminho, { metodo = 'GET', corpo, form, comoAuditor = false } = {}) {
  const headers = { Accept: 'application/json', Authorization: `Bearer ${comoAuditor ? tokenAuditor : token}` };
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo, headers, body: form ?? (corpo ? JSON.stringify(corpo) : undefined),
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil) {
  const email = `visualcountoff.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Usuário ${perfil}`, email, await hashSenha(SENHA)],
  );
  const id = rows[0].id;
  criados.usuarios.push(id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [id, perfil],
  );
  return { id, email };
}

async function entrar(email) {
  const resposta = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  return (await resposta.json()).access_token;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  token = await entrar(admin.email);

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`VCOFF${sufixo}`, `Regional VC Off ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`VCOM${sufixo}`, `Marca VC Off ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `VCOFF${sufixo}`, nome_loja: `Loja VC Off ${sufixo}`, estado: 'SP',
      lider_responsavel: 'Responsável Teste',
      cidade: 'São Paulo', cnpj: cnpjTeste(sufixo), regional_id: regionalId, marca_id: marcaId,
    },
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  const auditoria = await req('/auditorias', {
    metodo: 'POST',
    corpo: { loja_id: lojaId, data_prevista: '2026-09-15', descricao: 'Contagem visual desligada' },
  });
  auditoriaId = auditoria.dados.id;
  criados.auditorias.push(auditoriaId);

  const auditor = await criarUsuario(PERFIS.AUDITOR);
  await req(`/auditorias/${auditoriaId}/participantes`, {
    metodo: 'POST', corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
  });
  tokenAuditor = await entrar(auditor.email);
});

after(async () => {
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  servidor?.close();
  await pool.end();
});

// Simétrico ao `visualCount.test.js`: os dois exigem estados opostos da flag
// (env é congelado), então cada um se pula quando o ambiente liga o outro.
describe(
  'feature flag desligada (padrão do ambiente sem OPENAI_API_KEY)',
  { skip: env.VISUAL_COUNT_ENABLED ? 'requer VISUAL_COUNT_ENABLED=false no ambiente (env é congelado)' : false },
  () => {
    it('env.VISUAL_COUNT_ENABLED é false por padrão neste ambiente de teste', () => {
      assert.equal(env.VISUAL_COUNT_ENABLED, false);
    });

    it('recusa a análise com RegraNegocioError, antes de qualquer chamada à OpenAI', async () => {
      const form = new FormData();
      form.append('codigo_produto', 'QUALQUER');
      form.append('capture_uuid', randomUUID());
      const jpeg = new Uint8Array(64);
      jpeg.set([0xff, 0xd8, 0xff], 0);
      form.append('arquivo', new Blob([jpeg], { type: 'image/jpeg' }), 'foto.jpg');

      const r = await req(`/auditorias/${auditoriaId}/contagem/foto/analisar`, {
        metodo: 'POST', form, comoAuditor: true,
      });
      assert.equal(r.status, 422);
      assert.equal(r.dados.error.codigo, 'CONTAGEM_VISUAL_DESABILITADA');
    });
  },
);
