import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';
import logger from '../../src/config/logger.js';
import erpDriver from '../../src/services/erp/erpDriver.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * Integração ERP (Fase 8+, seções 7/38): saldo por API e movimentações em
 * tempo real.
 *
 * O driver real (`ERP_DRIVER=mock` por padrão) busca produtos de verdade no
 * banco e sorteia valores — ótimo para demonstração, inútil para um teste
 * determinístico. Por isso o teste substitui os métodos do driver
 * (`erpDriver.buscarSaldo`/`buscarMovimentacoes`) por respostas fixas antes de
 * cada cenário — o mesmo objeto que `erpSaldoService`/`erpMovimentacaoService`
 * importam como valor padrão, então a troca vale para as chamadas feitas via
 * HTTP também, sem precisar fabricar um `principal` à mão.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let token;
let tokenAuditor;
let lojaId;
let auditoriaId;
let regionalId;
let marcaId;

const produtos = {}; // codigo curto -> codigo_produto completo (com sufixo)
const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

const buscarSaldoOriginal = erpDriver.buscarSaldo;
const buscarMovimentacoesOriginal = erpDriver.buscarMovimentacoes;
let saldoFake = null;
let movimentacoesFake = [];

async function req(caminho, { metodo = 'GET', corpo, comoAuditor = false } = {}) {
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${comoAuditor ? tokenAuditor : token}`,
  };
  if (corpo) headers['Content-Type'] = 'application/json';

  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers,
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil) {
  const email = `erp.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Usuário ${perfil}`, email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);

  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil],
  );
  return { id: rows[0].id, email };
}

async function entrar(email) {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  return (await r.json()).access_token;
}

async function habilitarParametro(chave, valor) {
  const r = await req(`/configuracoes/${chave}`, {
    metodo: 'PUT',
    corpo: { valor, escopo_tipo: 'LOJA', escopo_id: lojaId },
  });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  erpDriver.buscarSaldo = async () => saldoFake;
  erpDriver.buscarMovimentacoes = async () => movimentacoesFake;

  const admin = await criarUsuario(PERFIS.ADMIN);
  token = await entrar(admin.email);

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`ERP${sufixo}`, `Regional ERP ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`ERPM${sufixo}`, `Marca ERP ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `ERP${sufixo}`, nome_loja: `Loja ERP ${sufixo}`, estado: 'SP',
      lider_responsavel: 'Responsável Teste',
      cidade: 'São Paulo', cnpj: cnpjTeste(sufixo), regional_id: regionalId, marca_id: marcaId,
    },
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  for (const codigo of ['ERP1', 'ERP2', 'MOV1']) {
    const p = await req('/produtos', {
      metodo: 'POST',
      corpo: { codigo_produto: `${codigo}-${sufixo}`, descricao: `Produto ${codigo}`, loja_id: lojaId },
    });
    produtos[codigo] = `${codigo}-${sufixo}`;
    criados.produtos.push(p.dados.id);
  }

  const auditoria = await req('/auditorias', {
    metodo: 'POST',
    corpo: { loja_id: lojaId, data_prevista: '2026-09-20', descricao: 'Integração ERP' },
  });
  auditoriaId = auditoria.dados.id;
  criados.auditorias.push(auditoriaId);

  const auditor = await criarUsuario(PERFIS.AUDITOR);
  await req(`/auditorias/${auditoriaId}/participantes`, {
    metodo: 'POST',
    corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
  });
  tokenAuditor = await entrar(auditor.email);

  await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });
});

after(async () => {
  erpDriver.buscarSaldo = buscarSaldoOriginal;
  erpDriver.buscarMovimentacoes = buscarMovimentacoesOriginal;
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('saldo por API (seção 7) — desabilitado por padrão', () => {
  it('recusa com 422 antes do parâmetro da loja ser ligado', async () => {
    saldoFake = { colunas: ['COD_PROD', 'QTDE_ATUAL'], linhas: [{ COD_PROD: produtos.ERP1, QTDE_ATUAL: '1' }] };
    const r = await req(`/auditorias/${auditoriaId}/erp/saldo/sincronizar`, { metodo: 'POST' });
    assert.equal(r.status, 422, JSON.stringify(r.dados));
    assert.equal(r.dados.error.codigo, 'ERP_SALDO_DESABILITADO');
  });
});

describe('saldo por API (seção 7) — parâmetro ligado', () => {
  it('cria snapshot origem API reaproveitando mapeamento por nome de campo', async () => {
    await habilitarParametro('erp.saldo_via_api_habilitado', true);

    saldoFake = {
      colunas: ['COD_PROD', 'DESCR_PROD', 'QTDE_ATUAL', 'VLR_CUSTO_UNIT', 'VLR_VENDA_UNIT'],
      linhas: [
        { COD_PROD: produtos.ERP1, DESCR_PROD: 'Produto ERP1', QTDE_ATUAL: '10', VLR_CUSTO_UNIT: '5.00', VLR_VENDA_UNIT: '12.50' },
        { COD_PROD: produtos.ERP2, DESCR_PROD: 'Produto ERP2', QTDE_ATUAL: '20', VLR_CUSTO_UNIT: '3.00', VLR_VENDA_UNIT: '9.00' },
      ],
    };

    const r = await req(`/auditorias/${auditoriaId}/erp/saldo/sincronizar`, { metodo: 'POST' });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.itens_processados, 2);
    assert.equal(r.dados.snapshot.total_skus, 2);

    const snapshot = await query('SELECT origem FROM auditoria_snapshots WHERE id = $1', [r.dados.snapshot.id]);
    assert.equal(snapshot.rows[0].origem, 'API');

    const historico = await req(`/auditorias/${auditoriaId}/erp/sincronizacoes?tipo=SALDO`);
    assert.equal(historico.status, 200);
    assert.equal(historico.dados.data[0].status, 'CONCLUIDA');
    assert.equal(historico.dados.data[0].itens_processados, 2);
  });

  it('salva o mapa detectado como template reutilizável (RN-01 aplicada sem tela)', async () => {
    const { rows } = await query(
      `SELECT mapa FROM importacao_mapeamentos
        WHERE origem = 'ERP' AND padrao AND loja_id IS NULL`,
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].mapa.COD_PROD, 'codigo_produto');
    assert.equal(rows[0].mapa.QTDE_ATUAL, 'quantidade');
  });

  // RN-58 (23/11/2026): o AUDITOR conduz a auditoria e tem `erp.sincronizar`; quem só conta
  // (AJUDANTE) não tem, e o servidor recusa com 403.
  it('o auditor tem erp.sincronizar (RN-58) e o ajudante recebe 403', async () => {
    const ajudante = await criarUsuario(PERFIS.AJUDANTE);
    const tokenAjudante = await entrar(ajudante.email);
    const recusado = await fetch(`${base}/auditorias/${auditoriaId}/erp/saldo/sincronizar`, {
      method: 'POST',
      headers: { Accept: 'application/json', Authorization: `Bearer ${tokenAjudante}` },
    });
    assert.equal(recusado.status, 403, await recusado.text());

    const r = await req(`/auditorias/${auditoriaId}/erp/saldo/sincronizar`, {
      metodo: 'POST', comoAuditor: true,
    });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
  });
});

describe('movimentações em tempo real (seção 38)', () => {
  before(async () => {
    await habilitarParametro('erp.movimentacao_tempo_real_habilitada', true);
    const iniciar = await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });
    assert.equal(iniciar.status, 200, JSON.stringify(iniciar.dados));
  });

  it('sincroniza um evento novo (origem ERP)', async () => {
    movimentacoesFake = [{
      id_externo: `FIXO-${sufixo}-1`,
      codigo_produto: produtos.MOV1,
      tipo: 'ENTRADA',
      quantidade: '3',
      documento: 'NF-MOCK-1',
      ocorrido_em: new Date().toISOString(),
    }];

    const r = await req(`/auditorias/${auditoriaId}/erp/movimentacoes/sincronizar`, { metodo: 'POST' });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.deepEqual(r.dados, { recebidas: 1, processadas: 1, ignoradas: 0 });

    const lista = await req(`/auditorias/${auditoriaId}/movimentacoes`);
    assert.equal(lista.dados.data.length, 1);
    assert.equal(lista.dados.data[0].origem, 'ERP');
    assert.equal(lista.dados.data[0].documento, 'NF-MOCK-1');
  });

  it('evento com quantidade fora do limite é ignorado E deixa rastro no log', async () => {
    const eventosAnteriores = movimentacoesFake;
    const avisos = [];
    const original = logger.warn;
    logger.warn = (...args) => { avisos.push(args); };
    try {
      movimentacoesFake = [{
        id_externo: `FIXO-${sufixo}-GRANDE`,
        codigo_produto: produtos.MOV1,
        tipo: 'ENTRADA',
        quantidade: '99999999999999999999',
        documento: 'NF-MOCK-GRANDE',
        ocorrido_em: new Date().toISOString(),
      }];
      const r = await req(`/auditorias/${auditoriaId}/erp/movimentacoes/sincronizar`, { metodo: 'POST' });
      assert.equal(r.status, 200, JSON.stringify(r.dados));
      assert.deepEqual(r.dados, { recebidas: 1, processadas: 0, ignoradas: 1 });
    } finally {
      logger.warn = original;
      movimentacoesFake = eventosAnteriores;
    }
    const rastro = avisos.find(([contexto, mensagem]) => (
      contexto?.idExterno === `FIXO-${sufixo}-GRANDE` && /fora do limite/.test(mensagem)
    ));
    assert.ok(rastro, 'o descarte por limite precisa aparecer no log com o id do evento');
    assert.equal(rastro[0].codigoProduto, produtos.MOV1);
  });

  it('reentregar o mesmo evento (mesmo id_externo) não duplica', async () => {
    const r = await req(`/auditorias/${auditoriaId}/erp/movimentacoes/sincronizar`, { metodo: 'POST' });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.deepEqual(r.dados, { recebidas: 1, processadas: 0, ignoradas: 1 });

    const lista = await req(`/auditorias/${auditoriaId}/movimentacoes`);
    assert.equal(lista.dados.data.length, 1);
  });

  it('regista o ciclo no histórico de sincronizações', async () => {
    const historico = await req(`/auditorias/${auditoriaId}/erp/sincronizacoes?tipo=MOVIMENTACAO`);
    assert.equal(historico.status, 200);
    assert.ok(historico.dados.data.length >= 2);
    assert.ok(historico.dados.data.every((s) => s.status === 'CONCLUIDA'));
  });
});
