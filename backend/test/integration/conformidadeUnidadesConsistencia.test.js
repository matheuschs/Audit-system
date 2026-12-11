import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query, withTransaction } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { consolidar } from '../../src/services/calculo/acuracidade.js';
import indicadorRepo from '../../src/repositories/indicador.repository.js';
import resultadoRepo from '../../src/repositories/resultado.repository.js';
import { montarRelatorioFinal } from '../../src/services/notificacao/relatorioFinal.js';
import { definicao } from '../../src/services/notificacao/catalogoEventos.js';
import { limparMassaDeTeste } from '../limpeza.js';

/**
 * RN-23 (01/12/2026): a conformidade é medida em UNIDADES, e TODA fonte que a mostra precisa dizer
 * o mesmo número para a mesma loja — histórico (série e categoria), ranking de lojas, dashboard,
 * Central e a mensagem de auditoria finalizada. Antes, o histórico seguia contando SKUs
 * (62,5% contra 91,35% na mesma loja), o ranking fazia média simples e o assunto do e-mail citava
 * o índice de divergência por SKU ao lado de um corpo em unidades.
 *
 * Massa TESTE de números conhecidos (uma loja, duas auditorias FINALIZADAS):
 *
 *   A: saldo/contado (10,10) (20,15) (10,12) (10,10) → corretas 45, base 52 → 86,5385%  (2 de 4 SKUs)
 *   B: saldo/contado  (5,5)  (5,4)                   → corretas  9, base 10 → 90,0000%  (1 de 2 SKUs)
 *
 * Loja inteira: 54 ÷ 62 = 87,0968% (média ponderada; a média simples daria 88,27% e a de SKUs 50%).
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8).toUpperCase();
const CATEGORIA = `TESTE-CAT-${sufixo}`;
const ESPERADO = 87.1; // 54/62 = 87,0968 → 2 casas
const ESPERADO_PRECISO = 54 / 62 * 100;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
let servidor;
let base;
let lojaId;
let token;
let tokenAdmin;

const AUDITORIAS = {
  A: [[10, 10], [20, 15], [10, 12], [10, 10]],
  B: [[5, 5], [5, 4]],
};

function classificar(saldo, contado) {
  if (contado === saldo) return 'CONFORME';
  return contado < saldo ? 'FALTA' : 'SOBRA';
}

async function criarAuditoriaFinalizada(chave) {
  const itens = AUDITORIAS[chave];
  const produtos = [];
  for (let i = 0; i < itens.length; i += 1) {
    const { rows } = await query(
      `INSERT INTO produtos (codigo_produto, descricao, categoria)
       VALUES ($1, $2, $3) RETURNING id`,
      [`TESTE-${sufixo}-${chave}${i}`, `TESTE produto ${chave}${i}`, CATEGORIA],
    );
    criados.produtos.push(rows[0].id);
    produtos.push(rows[0].id);
  }

  const { rows } = await query(
    `INSERT INTO auditorias (numero, loja_id, status, data_prevista)
     VALUES ('TESTE-' || nextval('auditoria_numero_seq')::text, $1, 'EM_ANALISE', CURRENT_DATE)
     RETURNING id`,
    [lojaId],
  );
  const auditoriaId = rows[0].id;
  criados.auditorias.push(auditoriaId);

  for (let i = 0; i < itens.length; i += 1) {
    const [saldo, contado] = itens[i];
    await query(
      `INSERT INTO auditoria_itens_resultado
         (auditoria_id, produto_id, quantidade_teorica_ajustada, quantidade_final, classificacao)
       VALUES ($1, $2, $3, $4, $5)`,
      [auditoriaId, produtos[i], saldo, contado, classificar(saldo, contado)],
    );
  }

  // Mesmo caminho do encerramento: consolida os itens congelados e grava os indicadores.
  const consolidado = await withTransaction(async (client) => {
    const resultado = consolidar(await resultadoRepo.itensParaIndicadores(auditoriaId, { client }));
    await indicadorRepo.materializar(auditoriaId, resultado, { client });
    return resultado;
  });

  await query(
    `UPDATE auditorias SET status = 'FINALIZADA', iniciada_em = now(), finalizada_em = now()
      WHERE id = $1`,
    [auditoriaId],
  );
  return { auditoriaId, consolidado };
}

async function req(caminho) {
  const resposta = await fetch(`${base}${caminho}`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

let auditoriaB;

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const loja = await query(
    `INSERT INTO lojas (codigo_loja, nome_loja, status) VALUES ($1, $2, 'ATIVA') RETURNING id`,
    [`QA${sufixo.slice(0, 6)}`, `TESTE Loja conformidade ${sufixo}`],
  );
  lojaId = loja.rows[0].id;
  criados.lojas.push(lojaId);

  await criarAuditoriaFinalizada('A');
  auditoriaB = await criarAuditoriaFinalizada('B');

  // Gestor preso à loja: todas as leituras (Central, dashboard, ranking) ficam recortadas nela.
  const email = `teste.conf.${sufixo.toLowerCase()}@exemplo.local`;
  const usuario = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`TESTE gestor ${sufixo}`, email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(usuario.rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'LOJA', $2 FROM perfis WHERE codigo = $3`,
    [usuario.rows[0].id, lojaId, PERFIS.GESTOR_LOJA],
  );
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  token = (await login.json()).access_token;

  // Exportar exige relatorio.exportar, que o gestor da loja não tem.
  const emailAdmin = `teste.conf.adm.${sufixo.toLowerCase()}@exemplo.local`;
  const admin = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`TESTE admin ${sufixo}`, emailAdmin, await hashSenha(SENHA)],
  );
  criados.usuarios.push(admin.rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [admin.rows[0].id, PERFIS.ADMIN],
  );
  const loginAdmin = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: emailAdmin, senha: SENHA }),
  });
  tokenAdmin = (await loginAdmin.json()).access_token;
});

after(async () => {
  await limparMassaDeTeste({
    auditorias: criados.auditorias, lojas: criados.lojas, produtos: criados.produtos, usuarios: criados.usuarios,
  });
  servidor?.close();
  await pool.end();
});

describe('a mesma conformidade em unidades em todas as fontes (RN-23)', () => {
  it('as duas auditorias gravam o número conhecido', async () => {
    const { rows } = await query(
      `SELECT acuracidade_sku FROM auditoria_indicadores WHERE auditoria_id = ANY($1) ORDER BY auditoria_id`,
      [criados.auditorias],
    );
    assert.deepEqual(rows.map((r) => Number(r.acuracidade_sku)), [86.5385, 90]);
  });

  it('histórico por ano: série em unidades, ponderada, não por SKU', async () => {
    const { status, dados } = await req(`/indicadores/historico-conformidade/${lojaId}`);
    assert.equal(status, 200);
    assert.equal(dados.serie.length, 1);
    assert.equal(dados.serie[0].pontuacao, ESPERADO);
    assert.equal(dados.serie[0].unidades_corretas, 54);
    assert.equal(dados.serie[0].unidades_base, 62);
    assert.equal(dados.resumo.conformidade_atual, ESPERADO);
    // A contagem por SKU continua como informação (3 de 6 SKUs conformes seria 50%).
    assert.equal(dados.serie[0].total_skus, 6);
    assert.equal(dados.serie[0].skus_divergentes, 3);
  });

  it('histórico por categoria usa as mesmas unidades', async () => {
    const { dados } = await req(`/indicadores/historico-conformidade/${lojaId}`);
    const categoria = dados.categorias.find((c) => c.categoria === CATEGORIA);
    assert.ok(categoria, 'a categoria da massa precisa aparecer');
    assert.equal(categoria.pontuacao_atual, ESPERADO);
    assert.equal(categoria.historico[0].unidades_base, 62);
  });

  it('a exportação CSV do histórico traz a mesma conformidade', async () => {
    const resposta = await fetch(`${base}/indicadores/historico-conformidade/${lojaId}/export?formato=csv`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(resposta.status, 200);
    const linhas = (await resposta.text()).replace(/^﻿/, '').split('\r\n');
    assert.match(linhas[0], /Conformidade \(unidades, %\)/);
    assert.match(linhas[1], /;87[.,]1;/, `linha do ano: ${linhas[1]}`);
  });

  it('ranking de lojas: média ponderada pela base, não AVG simples', async () => {
    const { status, dados } = await req('/indicadores/ranking-lojas?limit=100');
    assert.equal(status, 200);
    const lista = Array.isArray(dados) ? dados : dados.data;
    const linha = lista.find((l) => String(l.loja.id) === String(lojaId));
    assert.ok(linha, 'a loja precisa estar no ranking');
    assert.ok(Math.abs(linha.acuracidade_sku_media - ESPERADO_PRECISO) < 0.01,
      `esperado ~${ESPERADO_PRECISO}, veio ${linha.acuracidade_sku_media} (AVG simples daria 88,27)`);
  });

  it('dashboard e Central dizem o mesmo número', async () => {
    const dash = await req('/dashboard/executivo');
    assert.equal(dash.status, 200);
    const central = await req('/central?periodo=7d');
    assert.equal(central.status, 200);

    const doDashboard = dash.dados.totais.acuracidade_sku_media;
    const daCentral = central.dados.conformidade.atual;
    assert.ok(Math.abs(doDashboard - ESPERADO_PRECISO) < 0.01);
    assert.ok(Math.abs(daCentral - ESPERADO_PRECISO) < 0.01);

    const historico = await req(`/indicadores/historico-conformidade/${lojaId}`);
    assert.ok(Math.abs(historico.dados.serie[0].pontuacao - doDashboard) < 0.01);
  });

  it('a mensagem de auditoria finalizada cita a mesma conformidade no assunto, no título e no corpo', async () => {
    const { auditoriaId, consolidado } = auditoriaB;
    const apuracao = await resultadoRepo.resumoParaNotificacao(auditoriaId);
    const ctx = {
      auditoria: { id: auditoriaId, numero: 'TESTE-1', tipo: 'GERAL' },
      loja: { id: lojaId, codigo: 'QA', nome: 'TESTE Loja' },
      autor: { id: 1, nome: 'TESTE' },
      apuracao,
      relatorio: await montarRelatorioFinal(auditoriaId, consolidado),
    };
    const evento = definicao('AUDITORIA_FINALIZADA');

    // Auditoria B: 90% em unidades; por SKU seria 50% (1 de 2) — e é isso que NÃO pode aparecer.
    assert.match(evento.emailAssunto(ctx), /acuracidade 90,00%/);
    assert.doesNotMatch(evento.emailAssunto(ctx), /divergência 50,00%/);
    assert.match(evento.resumo(ctx), /90,00%/);
    assert.match(evento.whatsapp(ctx), /90,00%/);

    const resumo = new Map(evento.emailBlocos(ctx).resumo);
    assert.equal(resumo.get('Acuracidade (unidades)'), '90,00%');

    // O contexto podado (contagem cega) não vaza o número nem imprime "0,00%".
    const restrito = { ...ctx, apuracao: undefined, restrito: true, relatorio: undefined };
    assert.doesNotMatch(evento.emailAssunto(restrito), /%/);
    assert.match(evento.resumo(restrito), /—/);
  });
});
