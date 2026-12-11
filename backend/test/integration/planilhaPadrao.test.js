import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import ExcelJS from 'exceljs';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { CABECALHOS } from '../../src/services/importacao/planilhaPadrao.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * Planilha padrão — saldo da loja e SKUs por loja, de ponta a ponta.
 *
 * Cada `it` é um caminho em que, antes da padronização, as duas importações
 * não conversavam: decimal de XLSX multiplicado, SKU do saldo que não casava
 * com o cadastro (mas o EAN sim), e o saldo importado ANTES do cadastro
 * deixando o produto sem EAN para sempre.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8).toUpperCase();

let servidor;
let base;
let token;
let lojaId;
let auditoriaId;
let regionalId;
let marcaId;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

function comDigito(prefixo) {
  let acumulado = 0;
  let peso = 3;
  for (let i = prefixo.length - 1; i >= 0; i -= 1) {
    acumulado += Number(prefixo[i]) * peso;
    peso = peso === 3 ? 1 : 3;
  }
  return `${prefixo}${(10 - (acumulado % 10)) % 10}`;
}

// EANs únicos por execução: o índice de código de barras é por loja, mas a
// loja também é nova a cada execução — o sufixo numérico só evita colisão
// entre execuções paralelas acidentais.
const numerico = String(parseInt(sufixo.slice(0, 6), 16) % 1_000_000).padStart(6, '0');
const EAN_1 = comDigito(`789${numerico}001`);
const EAN_2 = comDigito(`789${numerico}002`);
const SKU_1 = `PP1-${sufixo}`;
const SKU_2 = `PP2-${sufixo}`;

async function req(caminho, { metodo = 'GET', corpo, form } = {}) {
  const headers = { Accept: 'application/json', Authorization: `Bearer ${token}` };
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers,
    body: form ?? (corpo ? JSON.stringify(corpo) : undefined),
  });
  const texto = await resposta.text();
  let dados = null;
  try { dados = texto ? JSON.parse(texto) : null; } catch { dados = texto; }
  return { status: resposta.status, dados, headers: resposta.headers };
}

function arquivo(conteudo, nome, tipo) {
  const form = new FormData();
  form.append('arquivo', new File([conteudo], nome, { type: tipo }));
  return form;
}

async function importarSkus(linhas) {
  const form = arquivo(linhas.join('\n'), 'skus.csv', 'text/csv');
  return req('/produtos/importacoes', { metodo: 'POST', form });
}

async function xlsx(cabecalho, linhas) {
  const wb = new ExcelJS.Workbook();
  const aba = wb.addWorksheet('Produtos');
  aba.addRow(cabecalho);
  for (const l of linhas) aba.addRow(l);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function produto(codigo) {
  const { rows } = await query(
    `SELECT p.id, p.ativo, p.categoria, p.descricao,
            ARRAY(SELECT codigo_barras FROM produtos_codigos_barras b WHERE b.produto_id = p.id) AS eans
       FROM produtos p WHERE p.codigo_produto = $1 AND p.deleted_at IS NULL`,
    [codigo],
  );
  return rows[0] ?? null;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const email = `planilha.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ('Planilha Admin', $1, $2, TRUE, FALSE) RETURNING id`,
    [email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo)
     SELECT $1, id, 'GLOBAL' FROM perfis WHERE codigo = $2`,
    [rows[0].id, PERFIS.ADMIN],
  );
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  token = (await login.json()).access_token;

  const { rows: r } = await query(
    'INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id',
    [`PP${sufixo}`, `Regional Planilha ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);
  const { rows: m } = await query(
    'INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id',
    [`PPM${sufixo}`, `Marca Planilha ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `PP${sufixo}`, nome_loja: `Loja Planilha ${sufixo}`, cnpj: cnpjTeste(`pp-${sufixo}`),
      lider_responsavel: 'Responsável Teste',
      regional_id: regionalId, marca_id: marcaId, cidade: 'Fortaleza', estado: 'CE',
    },
  });
  assert.equal(loja.status, 201, JSON.stringify(loja.dados));
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  // Cadastro da loja: só o SKU 1, com EAN.
  const envio = await importarSkus([
    'SKU;Nome do produto;EAN/GTIN;Categoria',
    `${SKU_1};Perfume Planilha;${EAN_1};Perfumaria`,
  ]);
  assert.equal(envio.status, 201, JSON.stringify(envio.dados));
  const conf = await req(`/produtos/importacoes/${envio.dados.importacao.id}/confirmar`, { metodo: 'POST' });
  assert.equal(conf.status, 200, JSON.stringify(conf.dados));

  const aud = await req('/auditorias', { metodo: 'POST', corpo: { loja_id: lojaId, data_prevista: '2026-12-01' } });
  assert.equal(aud.status, 201, JSON.stringify(aud.dados));
  auditoriaId = aud.dados.id;
  criados.auditorias.push(auditoriaId);

  // Saldo só entra em auditoria agendada — e agendar exige um auditor.
  const emailAuditor = `planilha.aud.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows: a } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ('Planilha Auditor', $1, $2, TRUE, FALSE) RETURNING id`,
    [emailAuditor, await hashSenha(SENHA)],
  );
  criados.usuarios.push(a[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo)
     SELECT $1, id, 'GLOBAL' FROM perfis WHERE codigo = $2`,
    [a[0].id, PERFIS.AUDITOR],
  );
  await req(`/auditorias/${auditoriaId}/participantes`, {
    metodo: 'POST', corpo: { usuario_id: a[0].id, papel: 'AUDITOR' },
  });
  const agendar = await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });
  assert.equal(agendar.status, 200, JSON.stringify(agendar.dados));
});

after(async () => {
  await limparMassaDeTeste(criados);
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('Planilha padrão — modelo único', () => {
  it('o saldo e os SKUs baixam o MESMO modelo', async () => {
    const saldo = await fetch(`${base}/auditorias/importacoes/modelo`, { headers: { Authorization: `Bearer ${token}` } });
    const skus = await fetch(`${base}/produtos/importacoes/modelo`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(saldo.status, 200);
    assert.equal(skus.status, 200);

    const cabecalhos = async (resposta) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(Buffer.from(await resposta.arrayBuffer()));
      return wb.worksheets[0].getRow(1).values.slice(1);
    };
    assert.deepEqual(await cabecalhos(saldo), [...CABECALHOS]);
    assert.deepEqual(await cabecalhos(skus), [...CABECALHOS]);
  });
});

describe('Planilha padrão — saldo XLSX', () => {
  it('decimal do XLSX não é multiplicado, SKU desconhecido casa pelo EAN e o resto vira provisório', async () => {
    const conteudo = await xlsx(
      ['SKU *', 'EAN/GTIN', 'Nome do produto *', 'Saldo', 'Custo unitário'],
      [
        // SKU que o cadastro não conhece, mas EAN que conhece → produto SKU_1.
        [`ERP-${sufixo}`, EAN_1, 'Perfume Planilha', 3.5, 24.5],
        // SKU fora do cadastro e sem EAN conhecido → provisório (RN-04).
        [SKU_2, '', 'Hidratante Planilha', 2, 10],
      ],
    );
    const envio = await req(`/auditorias/${auditoriaId}/importacoes`, {
      metodo: 'POST',
      form: arquivo(conteudo, 'saldo.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    });
    assert.equal(envio.status, 201, JSON.stringify(envio.dados));
    assert.equal(envio.dados.mapeamento_sugerido['EAN/GTIN'], 'codigo_barras');
    assert.deepEqual(envio.dados.campos_obrigatorios_faltando, []);

    const validacao = await req(`/auditorias/${auditoriaId}/importacoes/${envio.dados.importacao.id}/validar`, {
      metodo: 'POST',
      corpo: { mapeamento: envio.dados.mapeamento_sugerido, separador_decimal: ',' },
    });
    assert.equal(validacao.status, 200, JSON.stringify(validacao.dados));
    assert.equal(validacao.dados.pode_aplicar, true, JSON.stringify(validacao.dados.primeiras_ocorrencias));
    assert.equal(validacao.dados.casados_por_ean, 1);

    const aplicar = await req(`/auditorias/${auditoriaId}/importacoes/${envio.dados.importacao.id}/aplicar`, { metodo: 'POST' });
    assert.equal(aplicar.status, 200, JSON.stringify(aplicar.dados));
    assert.equal(aplicar.dados.produtos_criados, 1, 'só o SKU_2; o outro casou pelo EAN');

    const { rows } = await query(
      `SELECT i.codigo_produto_origem, i.quantidade::text, i.custo_unitario::text
         FROM auditoria_snapshot_itens i
         JOIN auditorias a ON a.snapshot_id = i.snapshot_id
        WHERE a.id = $1 ORDER BY i.codigo_produto_origem`,
      [auditoriaId],
    );
    const porCodigo = Object.fromEntries(rows.map((r) => [r.codigo_produto_origem, r]));
    assert.ok(porCodigo[SKU_1], 'a linha do ERP entra com o SKU do cadastro');
    assert.equal(Number(porCodigo[SKU_1].quantidade), 3.5, 'não 35');
    assert.equal(Number(porCodigo[SKU_1].custo_unitario), 24.5, 'não 245');

    const provisorio = await produto(SKU_2);
    assert.equal(provisorio.ativo, false);
    assert.equal(await produto(`ERP-${sufixo}`), null, 'não cria duplicado do produto casado pelo EAN');
  });
});

describe('Planilha padrão — ordem inversa', () => {
  it('a importação de SKUs completa e ativa o produto provisório criado pelo saldo', async () => {
    const envio = await importarSkus([
      'SKU;Nome do produto;EAN/GTIN;Categoria',
      `${SKU_2};Hidratante Corporal Planilha;${EAN_2};Dermocosméticos`,
      `${SKU_1};Perfume Planilha;;Perfumaria`,
    ]);
    assert.equal(envio.status, 201, JSON.stringify(envio.dados));
    const porSku = Object.fromEntries(envio.dados.previa.map((l) => [l.codigo_produto, l.situacao]));
    assert.equal(porSku[SKU_2], 'COMPLETAR');
    assert.equal(porSku[SKU_1], 'EXISTENTE', 'produto completo continua não sendo sobrescrito');
    assert.equal(envio.dados.pode_confirmar, true);

    const conf = await req(`/produtos/importacoes/${envio.dados.importacao.id}/confirmar`, { metodo: 'POST' });
    assert.equal(conf.status, 200, JSON.stringify(conf.dados));
    assert.equal(conf.dados.produtos_completados, 1);
    assert.equal(conf.dados.produtos_criados, 0);

    const completo = await produto(SKU_2);
    assert.equal(completo.ativo, true);
    // RN-65: o nome da categoria sai sempre em maiúsculas, como o ERP manda (colunasProduto.limparCategoria).
    assert.equal(completo.categoria, 'DERMOCOSMÉTICOS');
    assert.equal(completo.descricao, 'Hidratante Corporal Planilha');
    assert.deepEqual(completo.eans, [EAN_2]);
  });
});
