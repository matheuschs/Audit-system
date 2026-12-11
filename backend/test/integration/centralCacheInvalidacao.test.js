import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * Cache derivado do resultado de auditoria (TESTE, L6-06): finalizar, reabrir e cancelar
 * invalidam Central, dashboards e indicadores por um ponto só (`invalidarDerivadosDeAuditoria`).
 * Cada leitura abaixo vem DEPOIS de uma leitura que já encheu o cache — sem a invalidação, a
 * segunda resposta repetiria a primeira por até CACHE_TTL_DASHBOARD_SEGUNDOS.
 */

// TTL alto ANTES de importar o app (env.js lê na carga): com o TTL padrão de poucos segundos, o
// cache poderia expirar sozinho e o teste passaria sem a invalidação.
process.env.CACHE_TTL_DASHBOARD_SEGUNDOS = '3600';
const { criarApp } = await import('../../src/app.js');
const { pool, query } = await import('../../src/config/database.js');
const { default: justificativaService } = await import('../../src/services/tratativa/justificativaService.js');

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);
const hoje = new Date().toISOString().slice(0, 10);

let servidor;
let base;
let token;
let lojaId;
let regionalId;
let marcaId;
let adminId;
let auditorId;
const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const catalogo = {};

async function req(caminho, { metodo = 'GET', corpo } = {}) {
  const headers = { Accept: 'application/json', Authorization: `Bearer ${token}` };
  if (corpo) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${base}${caminho}`, { method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined });
  const texto = await r.text();
  return { status: r.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarAdmin() {
  const email = `teste.cache.${sufixo}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ('TESTE cache', $1, $2, TRUE, FALSE) RETURNING id`,
    [email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [rows[0].id, PERFIS.ADMIN],
  );
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, senha: SENHA }),
  });
  const dados = await r.json();
  assert.ok(dados.access_token, JSON.stringify(dados));
  token = dados.access_token;
  return rows[0].id;
}

/** Auditoria levada até EM_ANALISE (contagem encerrada, pronta para finalizar). */
async function auditoriaEmAnalise({ contado = 10 } = {}) {
  const a = await req('/auditorias', { metodo: 'POST', corpo: { loja_id: lojaId, data_prevista: hoje, descricao: 'TESTE cache' } });
  assert.equal(a.status, 201, JSON.stringify(a.dados));
  const id = a.dados.id;
  criados.auditorias.push(id);
  const auditor = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ('TESTE auditor', $1, 'x', TRUE, FALSE) RETURNING id`,
    [`teste.cache.aud.${randomUUID().slice(0, 8)}@exemplo.local`],
  );
  criados.usuarios.push(auditor.rows[0].id);
  auditorId = auditor.rows[0].id;
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [auditor.rows[0].id, PERFIS.AUDITOR],
  );
  await req(`/auditorias/${id}/participantes`, { metodo: 'POST', corpo: { usuario_id: auditor.rows[0].id, papel: 'AUDITOR' } });
  assert.equal((await req(`/auditorias/${id}/agendar`, { metodo: 'POST' })).status, 200);

  const linhas = ['Codigo;Descricao;Estoque;Custo;Preco'];
  for (const codigo of Object.keys(catalogo)) linhas.push(`${codigo};Produto ${codigo};10;10,00;25,00`);
  const form = new FormData();
  form.append('arquivo', new Blob([linhas.join('\n')], { type: 'text/csv' }), 'saldo.csv');
  const envio = await fetch(`${base}/auditorias/${id}/importacoes`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  const dadosEnvio = await envio.json();
  assert.equal(envio.status, 201, JSON.stringify(dadosEnvio));
  await req(`/auditorias/${id}/importacoes/${dadosEnvio.importacao.id}/validar`, {
    metodo: 'POST',
    corpo: {
      mapeamento: { Codigo: 'codigo_produto', Descricao: 'descricao', Estoque: 'quantidade', Custo: 'custo_unitario', Preco: 'preco_venda' },
      separador_decimal: ',',
    },
  });
  await req(`/auditorias/${id}/importacoes/${dadosEnvio.importacao.id}/aplicar`, { metodo: 'POST' });
  assert.equal((await req(`/auditorias/${id}/iniciar`, { metodo: 'POST' })).status, 200);
  const scans = Object.values(catalogo).map((p) => ({
    client_uuid: randomUUID(), codigo_lido: p.ean, quantidade: contado, tipo_entrada: 'SCANNER', lido_em: new Date().toISOString(),
  }));
  await req(`/auditorias/${id}/contagem/scans`, { metodo: 'POST', corpo: { dispositivo_id: `teste-${sufixo}`, scans } });
  await req(`/auditorias/${id}/finalizar-contagem`, { metodo: 'POST', corpo: { scans_pendentes_no_dispositivo: 0 } });
  await req(`/auditorias/${id}/analisar`, { metodo: 'POST' });
  return id;
}

const central = async () => (await req(`/central?periodo=180d&loja_id=${lojaId}`)).dados.auditorias;

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;
  adminId = await criarAdmin();

  const regional = await req('/regionais', { metodo: 'POST', corpo: { codigo: `QR${sufixo}`, nome: `TESTE Regional ${sufixo}` } });
  regionalId = regional.dados.id;
  const marca = await req('/marcas', { metodo: 'POST', corpo: { codigo: `QM${sufixo}`, nome: `TESTE Marca ${sufixo}` } });
  marcaId = marca.dados.id;
  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `QL${sufixo}`, nome_loja: `TESTE Loja ${sufixo}`, estado: 'SP', lider_responsavel: 'TESTE',
      regional_id: regionalId, marca_id: marcaId, cidade: 'São Paulo', cnpj: cnpjTeste(`${sufixo}-QL`),
    },
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);
  await req('/configuracoes/contagem.recontagem_automatica', {
    metodo: 'PUT', corpo: { valor: false, escopo_tipo: 'LOJA', escopo_id: lojaId },
  });

  const semente = Date.now().toString().slice(-9);
  const codigo = `QC1-${sufixo}`;
  const p = await req('/produtos', { metodo: 'POST', corpo: { codigo_produto: codigo, descricao: 'TESTE produto' } });
  assert.equal(p.status, 201, JSON.stringify(p.dados));
  const ean = `789${semente}0`.slice(0, 13).padEnd(13, '0');
  await req(`/produtos/${p.dados.id}/codigos-barras`, { metodo: 'POST', corpo: { codigo_barras: ean, tipo: 'EAN13', principal: true } });
  catalogo[codigo] = { id: p.dados.id, ean };
  criados.produtos.push(p.dados.id);
});

after(async () => {
  await query("DELETE FROM configuracoes WHERE chave = 'contagem.recontagem_automatica' AND escopo_id = $1", [lojaId]).catch(() => {});
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = $1', [regionalId]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = $1', [marcaId]).catch(() => {});
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = $1', [regionalId]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = $1', [marcaId]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('Central — cache invalidado por finalizar, reabrir e cancelar', () => {
  it('finalizar, reabrir e cancelar aparecem na resposta seguinte, sem esperar o TTL', async () => {
    const id = await auditoriaEmAnalise();

    const antes = await central();
    assert.equal(antes.concluidas, 0);
    assert.equal(antes.em_andamento, 1);
    assert.deepEqual(await central(), antes, 'segunda leitura vem do cache e é idêntica');

    const fin = await req(`/auditorias/${id}/finalizar`, { metodo: 'POST', corpo: {} });
    assert.equal(fin.status, 200, JSON.stringify(fin.dados));
    const depoisFinalizar = await central();
    assert.equal(depoisFinalizar.concluidas, 1, 'a finalizada já conta como concluída');
    assert.equal(depoisFinalizar.em_andamento, 0);

    const reab = await req(`/auditorias/${id}/reabrir`, {
      metodo: 'POST', corpo: { motivo: 'TESTE reabertura para testar a invalidação do cache' },
    });
    assert.equal(reab.status, 200, JSON.stringify(reab.dados));
    const depoisReabrir = await central();
    assert.equal(depoisReabrir.concluidas, 0, 'reabrir tira das concluídas');
    assert.equal(depoisReabrir.em_andamento, 1);

    const canc = await req(`/auditorias/${id}/cancelar`, {
      metodo: 'POST', corpo: { motivo: 'TESTE cancelamento para testar a invalidação do cache' },
    });
    assert.equal(canc.status, 200, JSON.stringify(canc.dados));
    const depoisCancelar = await central();
    assert.equal(depoisCancelar.em_andamento, 0, 'cancelar tira das em andamento');
    assert.equal(depoisCancelar.concluidas, 0);
  });
});

// --- sentinelas: cada prefixo derivado é limpo, com o TTL alto fixado no topo ---------------------

const PREFIXOS = ['dashboard:', 'indicadores:', 'central:'];

/** Enche uma chave em cada prefixo; `intactas()` diz se alguma delas ainda vale (não foi invalidada). */
async function sentinelas() {
  const { default: cacheService } = await import('../../src/services/cache/cacheService.js');
  const marca = randomUUID();
  const cargas = {};
  for (const p of PREFIXOS) {
    cargas[p] = { n: 0 };
    await cacheService.obterOuCarregar(`${p}teste:${marca}`, 3600, async () => { cargas[p].n += 1; return { v: 1 }; });
  }
  return async function intactas() {
    const vivas = [];
    for (const p of PREFIXOS) {
      const antes = cargas[p].n;
      await cacheService.obterOuCarregar(`${p}teste:${marca}`, 3600, async () => { cargas[p].n += 1; return { v: 1 }; });
      if (cargas[p].n === antes) vivas.push(p);
    }
    return vivas;
  };
}

describe('Cache derivado — todos os prefixos e os outros pontos de escrita', () => {
  it('finalizar limpa dashboard:, indicadores: e central:', async () => {
    const id = await auditoriaEmAnalise();
    const intactas = await sentinelas();
    assert.equal((await req(`/auditorias/${id}/finalizar`, { metodo: 'POST', corpo: {} })).status, 200);
    assert.deepEqual(await intactas(), [], 'nenhum prefixo derivado pode sobrar com valor antigo');
  });

  it('tratativa (registrar e avaliar) limpa os caches que leem status_tratativa', async () => {
    const id = await auditoriaEmAnalise({ contado: 7 });
    const motivo = await query('SELECT id FROM motivos_divergencia WHERE ativo LIMIT 1');
    const produtoId = Object.values(catalogo)[0].id;
    // Quem registra é o auditor; quem avalia é o admin (a segregação de funções vale no service).
    const principalAdmin = { sub: String(adminId), perms: [], escopos: [{ p: PERFIS.ADMIN, t: 'GLOBAL', i: null }] };
    const registrante = { id: auditorId, nome: 'TESTE auditor' };
    const avaliador = { id: adminId, nome: 'TESTE cache' };

    let intactas = await sentinelas();
    const j = await justificativaService.registrar(
      id, produtoId, { motivo_id: motivo.rows[0].id }, registrante, principalAdmin, { emitirAviso: false },
    );
    assert.deepEqual(await intactas(), [], 'registrar muda status_tratativa para JUSTIFICADA');

    intactas = await sentinelas();
    await justificativaService.avaliar(j.id, { decisao: 'APROVADA', parecer: 'TESTE' }, avaliador, principalAdmin);
    assert.deepEqual(await intactas(), [], 'avaliar muda status_tratativa para APROVADA');

    // A loja só admite uma auditoria aberta: libera para o teste seguinte.
    await req(`/auditorias/${id}/cancelar`, { metodo: 'POST', corpo: { motivo: 'TESTE encerrando o cenário de tratativa' } });
  });

  it('mudança de equipe aparece no recorte por auditor da Central, sem esperar o TTL', async () => {
    const a = await req('/auditorias', { metodo: 'POST', corpo: { loja_id: lojaId, data_prevista: hoje, descricao: 'TESTE equipe' } });
    assert.equal(a.status, 201, JSON.stringify(a.dados));
    criados.auditorias.push(a.dados.id);
    const novo = await query(
      `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
       VALUES ('TESTE equipe', $1, 'x', TRUE, FALSE) RETURNING id`,
      [`teste.cache.eq.${randomUUID().slice(0, 8)}@exemplo.local`],
    );
    criados.usuarios.push(novo.rows[0].id);
    await query(
      `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
       SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
      [novo.rows[0].id, PERFIS.AUDITOR],
    );
    const porAuditor = async () => (await req(`/central?periodo=180d&loja_id=${lojaId}&auditor_id=${novo.rows[0].id}`)).dados.auditorias.em_andamento;

    assert.equal(await porAuditor(), 0);
    assert.equal(await porAuditor(), 0, 'segunda leitura vem do cache');

    const add = await req(`/auditorias/${a.dados.id}/participantes`, { metodo: 'POST', corpo: { usuario_id: novo.rows[0].id, papel: 'AUDITOR' } });
    assert.ok([200, 201].includes(add.status), JSON.stringify(add.dados));
    assert.equal(await porAuditor(), 1, 'entrar na equipe passa a valer na hora');

    const vinculo = add.dados.data.find((x) => String(x.usuario.id) === String(novo.rows[0].id));
    const rem = await req(`/auditorias/${a.dados.id}/participantes/${vinculo.id}`, { metodo: 'DELETE' });
    assert.equal(rem.status, 200, JSON.stringify(rem.dados));
    assert.equal(await porAuditor(), 0, 'sair da equipe também');
  });
});
