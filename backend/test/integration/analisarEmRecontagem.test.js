import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * `POST /:id/analisar` é CONTAGEM_FINALIZADA → EM_ANALISE (docs/03, 3.2). Em
 * EM_RECONTAGEM do modelo antigo (`usa_areas` false, com divergência) a
 * contagem 2 está ABERTA: aceitar o apurado por essa rota deixava a auditoria
 * em EM_ANALISE com a contagem aberta, sem saída (finalizar 422, finalizar-
 * contagem 409, recontagem 409, bipar 422) a não ser cancelar. A saída
 * legítima de EM_RECONTAGEM é `finalizar-contagem`, que encerra a contagem.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let token;
let lojaId;
let auditoriaId;
let regionalId;
let marcaId;

const produtos = {};
const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };

async function req(caminho, { metodo = 'GET', corpo, form } = {}) {
  const headers = { Accept: 'application/json', Authorization: `Bearer ${token}` };
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo, headers, body: form ?? (corpo ? JSON.stringify(corpo) : undefined),
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function bipar(codigo, vezes) {
  const r = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
    metodo: 'POST',
    corpo: {
      dispositivo_id: `teste-${sufixo}`,
      scans: Array.from({ length: vezes }, () => ({
        client_uuid: randomUUID(),
        codigo_lido: produtos[codigo].ean,
        quantidade: 1,
        tipo_entrada: 'SCANNER',
        lido_em: new Date().toISOString(),
      })),
    },
  });
  assert.equal(r.status, 207, JSON.stringify(r.dados));
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const email = `teste.analisar.${sufixo}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    ['TESTE Admin', email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [rows[0].id, PERFIS.ADMIN],
  );
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  token = (await login.json()).access_token;

  regionalId = (await query(
    'INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id',
    [`QA${sufixo}`, `TESTE Regional ${sufixo}`],
  )).rows[0].id;
  marcaId = (await query(
    'INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id',
    [`QAM${sufixo}`, `TESTE Marca ${sufixo}`],
  )).rows[0].id;

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `QA${sufixo}`, nome_loja: `TESTE Loja ${sufixo}`, estado: 'SP',
      lider_responsavel: 'TESTE', cidade: 'São Paulo', cnpj: cnpjTeste(sufixo),
      regional_id: regionalId, marca_id: marcaId,
    },
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  const semente = Date.now().toString().slice(-9);
  for (const [i, codigo] of ['CONF', 'FALT'].entries()) {
    const p = await req('/produtos', {
      metodo: 'POST',
      corpo: { codigo_produto: `${codigo}-${sufixo}`, descricao: `TESTE ${codigo}`, loja_id: lojaId },
    });
    const ean = `789${semente}${i}`;
    await req(`/produtos/${p.dados.id}/codigos-barras`, {
      metodo: 'POST', corpo: { codigo_barras: ean, tipo: 'EAN13', principal: true },
    });
    produtos[codigo] = { id: p.dados.id, ean };
    criados.produtos.push(p.dados.id);
  }

  const auditoria = await req('/auditorias', {
    metodo: 'POST',
    corpo: { loja_id: lojaId, data_prevista: '2026-09-15', descricao: 'TESTE analisar' },
  });
  auditoriaId = auditoria.dados.id;
  criados.auditorias.push(auditoriaId);
  const emailAud = `teste.analisar.aud.${sufixo}@exemplo.local`;
  const aud = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    ['TESTE Auditor', emailAud, await hashSenha(SENHA)],
  );
  criados.usuarios.push(aud.rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [aud.rows[0].id, PERFIS.AUDITOR],
  );
  await req(`/auditorias/${auditoriaId}/participantes`, {
    metodo: 'POST', corpo: { usuario_id: aud.rows[0].id, papel: 'AUDITOR' },
  });
  await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });

  const linhas = ['Codigo;Descricao;Estoque;Custo;Preco'];
  for (const codigo of ['CONF', 'FALT']) linhas.push(`${codigo}-${sufixo};TESTE ${codigo};10;10,00;25,00`);
  const form = new FormData();
  form.append('arquivo', new Blob([linhas.join('\n')], { type: 'text/csv' }), 'saldo.csv');
  const envio = await req(`/auditorias/${auditoriaId}/importacoes`, { metodo: 'POST', form });
  const importacaoId = envio.dados.importacao.id;
  await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/validar`, {
    metodo: 'POST',
    corpo: {
      mapeamento: {
        Codigo: 'codigo_produto', Descricao: 'descricao', Estoque: 'quantidade',
        Custo: 'custo_unitario', Preco: 'preco_venda',
      },
      separador_decimal: ',',
    },
  });
  await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/aplicar`, { metodo: 'POST' });
  await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });
});

after(async () => {
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = $1', [regionalId]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = $1', [marcaId]).catch(() => {});
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = $1', [regionalId]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = $1', [marcaId]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('analisar com a recontagem em andamento (modelo antigo)', () => {
  it('a contagem 1 com divergência abre a recontagem', async () => {
    await bipar('CONF', 10);
    await bipar('FALT', 8);
    const r = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, {
      metodo: 'POST', corpo: { scans_pendentes_no_dispositivo: 0 },
    });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const a = await req(`/auditorias/${auditoriaId}`);
    assert.equal(a.dados.status, 'EM_RECONTAGEM');
  });

  it('POST /analisar é recusado (409) e não deixa a contagem aberta em EM_ANALISE', async () => {
    const r = await req(`/auditorias/${auditoriaId}/analisar`, { metodo: 'POST' });
    assert.equal(r.status, 409, JSON.stringify(r.dados));
    assert.equal(r.dados.error?.codigo ?? r.dados.codigo ?? r.dados.error?.code, 'TRANSICAO_INVALIDA', JSON.stringify(r.dados));

    const a = await req(`/auditorias/${auditoriaId}`);
    assert.equal(a.dados.status, 'EM_RECONTAGEM');
    const c = await req(`/auditorias/${auditoriaId}/contagens`);
    assert.equal(c.dados.data[1].status, 'ABERTA');
  });

  it('a saída legítima, finalizar-contagem, continua levando a EM_ANALISE', async () => {
    await bipar('FALT', 8);
    const r = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, {
      metodo: 'POST', corpo: { scans_pendentes_no_dispositivo: 0 },
    });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const a = await req(`/auditorias/${auditoriaId}`);
    assert.equal(a.dados.status, 'EM_ANALISE');
    const c = await req(`/auditorias/${auditoriaId}/contagens`);
    assert.ok(c.dados.data.every((x) => x.status === 'FINALIZADA'));
  });
});
