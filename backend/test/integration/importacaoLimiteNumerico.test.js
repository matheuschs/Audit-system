import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * Valor numérico acima do que a coluna comporta (NUMERIC(18,4) / (18,6) / (18,2)).
 *
 * Antes: o INSERT estourava no banco, `POST .../validar` respondia 500
 * ERRO_INTERNO e a importação inteira morria por causa de UMA linha. Agora a
 * linha vira ERRO de validação (como qualquer outro valor inválido) e as
 * demais seguem.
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
  return { status: resposta.status, dados };
}

async function validarCsv(linhas) {
  const form = new FormData();
  form.append('arquivo', new File([linhas.join('\n')], 'saldo.csv', { type: 'text/csv' }));
  const envio = await req(`/auditorias/${auditoriaId}/importacoes`, { metodo: 'POST', form });
  assert.equal(envio.status, 201, JSON.stringify(envio.dados));
  return req(`/auditorias/${auditoriaId}/importacoes/${envio.dados.importacao.id}/validar`, {
    metodo: 'POST',
    corpo: { mapeamento: envio.dados.mapeamento_sugerido, separador_decimal: '.' },
  });
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const email = `teste.limite.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ('TESTE Limite Admin', $1, $2, TRUE, FALSE) RETURNING id`,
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
    [`QL${sufixo}`, `TESTE Regional Limite ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);
  const { rows: m } = await query(
    'INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id',
    [`QLM${sufixo}`, `TESTE Marca Limite ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `QL${sufixo}`, nome_loja: `TESTE Loja Limite ${sufixo}`, cnpj: cnpjTeste(`ql-${sufixo}`),
      lider_responsavel: 'Responsável Teste',
      regional_id: regionalId, marca_id: marcaId, cidade: 'Fortaleza', estado: 'CE',
    },
  });
  assert.equal(loja.status, 201, JSON.stringify(loja.dados));
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  const aud = await req('/auditorias', { metodo: 'POST', corpo: { loja_id: lojaId, data_prevista: '2026-12-01' } });
  assert.equal(aud.status, 201, JSON.stringify(aud.dados));
  auditoriaId = aud.dados.id;
  criados.auditorias.push(auditoriaId);

  const { rows: a } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ('TESTE Limite Auditor', $1, $2, TRUE, FALSE) RETURNING id`,
    [`teste.limite.aud.${randomUUID().slice(0, 8)}@exemplo.local`, await hashSenha(SENHA)],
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

/** Valida um CSV com o separador dado; `undefined` = o cliente não informa (vale o sugerido). */
async function validarComSeparador(linhas, separador) {
  const form = new FormData();
  form.append('arquivo', new File([linhas.join('\n')], 'saldo.csv', { type: 'text/csv' }));
  const envio = await req(`/auditorias/${auditoriaId}/importacoes`, { metodo: 'POST', form });
  assert.equal(envio.status, 201, JSON.stringify(envio.dados));
  const corpo = { mapeamento: envio.dados.mapeamento_sugerido };
  if (separador) corpo.separador_decimal = separador;
  const validacao = await req(`/auditorias/${auditoriaId}/importacoes/${envio.dados.importacao.id}/validar`, {
    metodo: 'POST', corpo,
  });
  return { envio, validacao };
}

describe('Importação de saldo — separador decimal sem adivinhar (L5-04)', () => {
  it('modo vírgula: valor que seria ×10 vira erro NUMERO_FORMATO_AMBIGUO com o valor original', async () => {
    const { validacao } = await validarComSeparador([
      'SKU;Nome do produto;Saldo;Custo unitário',
      `TESTE-NF1-${sufixo};Coerente;1.234,56;2,5`,
      `TESTE-NF2-${sufixo};Ponto em modo vírgula;12.5;1`,
      `TESTE-NF3-${sufixo};Dois pontos;1.2.3;1`,
      `TESTE-NF4-${sufixo};Inglês;1,234.56;1`,
      `TESTE-NF5-${sufixo};Custo ambíguo;3;3.00`,
    ], ',');
    assert.equal(validacao.status, 200, JSON.stringify(validacao.dados));
    assert.equal(validacao.dados.pode_aplicar, false);
    assert.equal(validacao.dados.linhas_validas, 1, 'só a linha coerente passa');

    const erros = validacao.dados.primeiras_ocorrencias.filter((o) => o.severidade === 'ERRO');
    assert.equal(erros.length, 4);
    for (const o of erros) assert.equal(o.erro_codigo, 'NUMERO_FORMATO_AMBIGUO');
    assert.deepEqual(erros.map((o) => o.valor_original).sort(), ['1,234.56', '1.2.3', '12.5', '3.00']);
    assert.match(erros[0].mensagem, /vírgula/);
  });

  it('modo ponto: "12,5" e "R$ 3,00" não viram 125 nem 300', async () => {
    const { validacao } = await validarComSeparador([
      'SKU;Nome do produto;Saldo;Custo unitário',
      `TESTE-NP1-${sufixo};Coerente;1,234.5;2.5`,
      `TESTE-NP2-${sufixo};Vírgula em modo ponto;12,5;1`,
      `TESTE-NP3-${sufixo};Custo com vírgula;1;R$ 3,00`,
    ], '.');
    assert.equal(validacao.dados.linhas_validas, 1);
    const erros = validacao.dados.primeiras_ocorrencias.filter((o) => o.severidade === 'ERRO');
    assert.deepEqual(erros.map((o) => o.erro_codigo), ['NUMERO_FORMATO_AMBIGUO', 'NUMERO_FORMATO_AMBIGUO']);
    assert.match(erros[0].mensagem, /ponto/);
  });

  it('sem separador informado vale a vírgula, mesmo que o arquivo sugira ponto (a detecção só pré-seleciona)', async () => {
    const { envio, validacao } = await validarComSeparador([
      'SKU;Nome do produto;Saldo;Custo unitário',
      `TESTE-NS1-${sufixo};Decimais com ponto;12.5;1.5`,
      `TESTE-NS2-${sufixo};Outro;3.25;2.75`,
    ], undefined);
    assert.equal(envio.dados.separador_decimal_sugerido, '.', 'a tela recebe a sugestão');
    assert.equal(validacao.status, 200, JSON.stringify(validacao.dados));
    assert.equal(validacao.dados.linhas_validas, 0, 'em modo vírgula o ponto decimal não é adivinhado');
    assert.equal(validacao.dados.pode_aplicar, false);
    const erros = validacao.dados.primeiras_ocorrencias.filter((o) => o.severidade === 'ERRO');
    assert.ok(erros.length >= 2);
    for (const o of erros) assert.equal(o.erro_codigo, 'NUMERO_FORMATO_AMBIGUO');
  });

  it('amostra só de milhar ("1.234", "12.345") não gera sugestão; omitido = vírgula lê milhar', async () => {
    const { envio, validacao } = await validarComSeparador([
      'SKU;Nome do produto;Saldo;Custo unitário',
      `TESTE-NM1-${sufixo};Milhar;1.234;2`,
      `TESTE-NM2-${sufixo};Milhar 2;12.345;1`,
    ], undefined);
    assert.equal(envio.dados.separador_decimal_sugerido, '');
    assert.equal(validacao.dados.linhas_validas, 2);
    const linhas = await req(`/auditorias/${auditoriaId}/importacoes/${envio.dados.importacao.id}/linhas`);
    const quantidades = linhas.dados.data.map((l) => Number(l.quantidade)).sort((x, y) => x - y);
    assert.deepEqual(quantidades, [1234, 12345]);
  });

  it('devolver a sugestão vazia ("") em validar vale como não informado (vírgula); ";" segue 400', async () => {
    const form = new FormData();
    form.append('arquivo', new File([[
      'SKU;Nome do produto;Saldo;Custo unitário',
      `TESTE-SV1-${sufixo};Inteiro;1.234;2`,
      `TESTE-SV2-${sufixo};Inteiro 2;12.345;1`,
    ].join('\n')], 'saldo.csv', { type: 'text/csv' }));
    const envio = await req(`/auditorias/${auditoriaId}/importacoes`, { metodo: 'POST', form });
    assert.equal(envio.status, 201, JSON.stringify(envio.dados));
    assert.equal(envio.dados.separador_decimal_sugerido, '');
    const url = `/auditorias/${auditoriaId}/importacoes/${envio.dados.importacao.id}/validar`;
    const mapeamento = envio.dados.mapeamento_sugerido;

    const ok = await req(url, { metodo: 'POST', corpo: { mapeamento, separador_decimal: envio.dados.separador_decimal_sugerido } });
    assert.equal(ok.status, 200, JSON.stringify(ok.dados));
    assert.equal(ok.dados.linhas_validas, 2);

    const ruim = await req(url, { metodo: 'POST', corpo: { mapeamento, separador_decimal: ';' } });
    assert.equal(ruim.status, 400);
    assert.equal(ruim.dados.error.codigo, 'VALIDACAO');
  });

  it('"12.5" tardio (fora da amostra) em modo vírgula continua erro NUMERO_FORMATO_AMBIGUO', async () => {
    const linhas = ['SKU;Nome do produto;Saldo;Custo unitário'];
    for (let i = 0; i < 12; i += 1) linhas.push(`TESTE-NT${i}-${sufixo};Milhar ${i};1.${String(234 + i)};1,5`);
    linhas.push(`TESTE-NT99-${sufixo};Tardio;12.5;1,5`);
    const { validacao } = await validarComSeparador(linhas, undefined);
    assert.equal(validacao.dados.linhas_validas, 12);
    const erros = validacao.dados.primeiras_ocorrencias.filter((o) => o.severidade === 'ERRO');
    assert.deepEqual(erros.map((o) => o.erro_codigo), ['NUMERO_FORMATO_AMBIGUO']);
    assert.equal(erros[0].valor_original, '12.5');
  });

  it('célula numérica nativa do XLSX continua certa em modo vírgula', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Saldo');
    ws.addRow(['SKU', 'Nome do produto', 'Saldo']);
    ws.addRow([`TESTE-NX1-${sufixo}`, 'Numérica', 12.5]);
    const form = new FormData();
    form.append('arquivo', new File([Buffer.from(await wb.xlsx.writeBuffer())], 'saldo.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }));
    const envio = await req(`/auditorias/${auditoriaId}/importacoes`, { metodo: 'POST', form });
    const validacao = await req(`/auditorias/${auditoriaId}/importacoes/${envio.dados.importacao.id}/validar`, {
      metodo: 'POST', corpo: { mapeamento: envio.dados.mapeamento_sugerido, separador_decimal: ',' },
    });
    assert.equal(validacao.dados.linhas_validas, 1, JSON.stringify(validacao.dados));
    assert.equal(validacao.dados.resumo.total_erros, 0);
  });
});

describe('Importação de saldo — valor além do que a coluna comporta', () => {
  it('marca só a linha como erro de validação, sem derrubar as demais', async () => {
    const GRANDE = '99999999999999999999';
    const validacao = await validarCsv([
      'SKU;Nome do produto;Saldo;Custo unitário;Preço de venda',
      `QL-OK-${sufixo};Linha boa;10;2.5;5`,
      `QL-QTD-${sufixo};Quantidade enorme;${GRANDE};1;1`,
      `QL-CUS-${sufixo};Custo enorme;1;${GRANDE};1`,
      `QL-PRE-${sufixo};Preço enorme;1;1;${GRANDE}`,
      // Cada campo cabe na sua coluna, mas quantidade × custo estoura o total (18,2).
      `QL-TOT-${sufixo};Total enorme;10000000000000;100000000000;1`,
    ]);
    assert.equal(validacao.status, 200, JSON.stringify(validacao.dados));
    assert.equal(validacao.dados.pode_aplicar, false);
    assert.equal(validacao.dados.linhas_validas, 1, 'a linha boa segue válida');

    const erros = validacao.dados.primeiras_ocorrencias.filter((o) => o.severidade === 'ERRO');
    assert.deepEqual(
      erros.map((o) => o.erro_codigo).sort(),
      ['CUSTO_FORA_DO_LIMITE', 'PRECO_FORA_DO_LIMITE', 'QTD_FORA_DO_LIMITE', 'VALOR_TOTAL_FORA_DO_LIMITE'],
      'um erro por linha ruim, e nenhum para a linha boa',
    );
    assert.equal(validacao.dados.resumo.total_erros, 4);
  });

  it('notação científica de célula numérica também é recusada, não estoura', async () => {
    const validacao = await validarCsv([
      'SKU;Nome do produto;Saldo',
      `QL-EXP-${sufixo};Notação;1e30`,
    ]);
    assert.notEqual(validacao.status, 500, JSON.stringify(validacao.dados));
    assert.equal(validacao.status, 200, JSON.stringify(validacao.dados));
    assert.equal(validacao.dados.pode_aplicar, false);
  });

  it('quantidade e custo 1e-7 de célula numérica do XLSX não derrubam o /validar com 500', async () => {
    // Regressão: String(1e-7) = '1e-7' fazia excedeValorTotal lançar TypeError.
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Saldo');
    ws.addRow(['SKU', 'Nome do produto', 'Saldo', 'Custo unitário']);
    ws.addRow([`QL-PEQ-${sufixo}`, 'Valor minúsculo', 1e-7, 1e-7]);
    ws.addRow([`QL-OK2-${sufixo}`, 'Linha boa', 10, 2.5]);
    const form = new FormData();
    form.append('arquivo', new File([Buffer.from(await wb.xlsx.writeBuffer())], 'saldo.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }));
    const envio = await req(`/auditorias/${auditoriaId}/importacoes`, { metodo: 'POST', form });
    assert.equal(envio.status, 201, JSON.stringify(envio.dados));
    const validacao = await req(`/auditorias/${auditoriaId}/importacoes/${envio.dados.importacao.id}/validar`, {
      metodo: 'POST',
      corpo: { mapeamento: envio.dados.mapeamento_sugerido, separador_decimal: '.' },
    });
    assert.equal(validacao.status, 200, JSON.stringify(validacao.dados));
    assert.ok(
      !validacao.dados.primeiras_ocorrencias.some((o) => /FORA_DO_LIMITE/.test(o.erro_codigo)),
      'valor minúsculo não é "fora do limite"',
    );
    assert.equal(validacao.dados.linhas_validas, 2, 'as duas linhas seguem o caminho normal de validação');
  });
});

describe('Importação de saldo — a SOMA do saldo cabe nas colunas do snapshot', () => {
  async function enviarEValidar(linhas) {
    const form = new FormData();
    form.append('arquivo', new File([linhas.join('\n')], 'saldo.csv', { type: 'text/csv' }));
    const envio = await req(`/auditorias/${auditoriaId}/importacoes`, { metodo: 'POST', form });
    assert.equal(envio.status, 201, JSON.stringify(envio.dados));
    const validacao = await req(`/auditorias/${auditoriaId}/importacoes/${envio.dados.importacao.id}/validar`, {
      metodo: 'POST', corpo: { mapeamento: envio.dados.mapeamento_sugerido, separador_decimal: '.' },
    });
    return { envio, validacao };
  }

  it('duas linhas no teto de quantidade: recusa limpa na validação, sem 500', async () => {
    const { validacao } = await enviarEValidar([
      'SKU;Nome do produto;Saldo',
      `TESTE-SQ1-${sufixo};Teto 1;99999999999999`,
      `TESTE-SQ2-${sufixo};Teto 2;99999999999999`,
    ]);
    assert.equal(validacao.status, 422, JSON.stringify(validacao.dados));
    assert.equal(validacao.dados.error.codigo, 'SALDO_TOTAL_FORA_DO_LIMITE');
    assert.deepEqual(validacao.dados.error.detalhes?.totais_fora_do_limite ?? validacao.dados.error.detalhes, ['quantidade']);
  });

  it('duas linhas no teto de valor de custo: recusa limpa, sem 500 ao aplicar', async () => {
    const { validacao } = await enviarEValidar([
      'SKU;Nome do produto;Saldo;Custo unitário;Preço de venda',
      `TESTE-SV1-${sufixo};Valor 1;1000000;9999999999;1`,
      `TESTE-SV2-${sufixo};Valor 2;1000000;9999999999;1`,
    ]);
    assert.equal(validacao.status, 422, JSON.stringify(validacao.dados));
    assert.equal(validacao.dados.error.codigo, 'SALDO_TOTAL_FORA_DO_LIMITE');
  });

  it('um saldo grande mas que cabe continua passando', async () => {
    const { validacao } = await enviarEValidar([
      'SKU;Nome do produto;Saldo;Custo unitário',
      `TESTE-SO1-${sufixo};Grande 1;1000000;100`,
      `TESTE-SO2-${sufixo};Grande 2;1000000;100`,
    ]);
    assert.equal(validacao.status, 200, JSON.stringify(validacao.dados));
    assert.equal(validacao.dados.pode_aplicar, true);
  });
});

describe('Upload — nome de arquivo acima de 255 caracteres', () => {
  it('a planilha de saldo entra com o nome cortado em vez de dar 500', async () => {
    const form = new FormData();
    const nome = `${'n'.repeat(300)}.csv`;
    form.append('arquivo', new File([`SKU;Nome do produto;Saldo\nTESTE-NN1-${sufixo};Nome longo;1`], nome, { type: 'text/csv' }));
    const envio = await req(`/auditorias/${auditoriaId}/importacoes`, { metodo: 'POST', form });
    assert.equal(envio.status, 201, JSON.stringify(envio.dados));
    assert.ok(envio.dados.importacao.arquivo_nome.length <= 200);
    assert.match(envio.dados.importacao.arquivo_nome, /\.csv$/);
  });
});
