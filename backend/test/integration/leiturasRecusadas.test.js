import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { ehProibido } from '../../src/middlewares/blindCountGuard.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * Leituras recusadas pelo aparelho (RN-70): o aparelho sobe a leitura que o servidor recusou em
 * definitivo e o gestor resolve (vincular ou descartar). Enquanto houver ABERTA, nada finaliza.
 * TESTE: toda a massa leva o sufixo e é removida no teardown.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

const EAN_UNIDADE = `789${Date.now().toString().slice(-10)}`;
const EAN_CAIXA = `1${EAN_UNIDADE}`.slice(0, 14);

let servidor;
let base;
let token;          // ADMIN / gestor da auditoria
let tokenAuditor;   // AUDITOR participante — o olhar cego
let tokenSemImportar; // Gestor de Loja: sem `auditoria.importar` (o Auditor tem desde 23/11/2026, RN-58)
let lojaId;
let auditoriaId;
let importacaoId;
let contagemId;
let areaId;
let produtoNoSaldo;
let produtoForaDoSaldo;

let regionalId;
let marcaId;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

// Loja ATIVA (default do repository) exige código/nome/CNPJ/regional/marca/
// cidade/UF — ver lojaValidator.js.
function dadosLoja(codigo, nome) {
  return {
    codigo_loja: codigo,
    lider_responsavel: 'Responsável Teste',
    nome_loja: nome,
    cnpj: cnpjTeste(`${sufixo}-${codigo}`),
    regional_id: regionalId,
    marca_id: marcaId,
    cidade: 'São Paulo',
    estado: 'SP',
  };
}

async function req(caminho, {
  metodo = 'GET', corpo, form, comoAuditor = false, comoSemImportar = false, comToken = null,
} = {}) {
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${comToken ?? (comoSemImportar ? tokenSemImportar : comoAuditor ? tokenAuditor : token)}`,
  };
  if (corpo) headers['Content-Type'] = 'application/json';

  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers,
    body: form ?? (corpo ? JSON.stringify(corpo) : undefined),
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil) {
  const email = `contagem.${randomUUID().slice(0, 8)}@exemplo.local`;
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
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  return (await resposta.json()).access_token;
}

/** Percorre o JSON inteiro procurando campo proibido pela RN-07. */
function campoProibidoEm(valor, caminho = '') {
  if (valor === null || typeof valor !== 'object') return null;

  if (Array.isArray(valor)) {
    for (let i = 0; i < valor.length; i += 1) {
      const achado = campoProibidoEm(valor[i], `${caminho}[${i}]`);
      if (achado) return achado;
    }
    return null;
  }

  for (const [chave, filho] of Object.entries(valor)) {
    const atual = caminho ? `${caminho}.${chave}` : chave;
    if (ehProibido(chave)) return atual;
    const achado = campoProibidoEm(filho, atual);
    if (achado) return achado;
  }
  return null;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  token = await entrar(admin.email);

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`CT${sufixo}`, `Regional Contagem ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`CTM${sufixo}`, `Marca Contagem ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: dadosLoja(`CT${sufixo}`, `Loja Contagem ${sufixo}`),
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  // Um produto que estará no saldo, com dois códigos: a unidade e a caixa
  // fechada com fator 12 (RN-10).
  const p1 = await req('/produtos', {
    metodo: 'POST',
    corpo: { codigo_produto: `CP1-${sufixo}`, descricao: 'Produto no saldo', loja_id: lojaId },
  });
  produtoNoSaldo = p1.dados.id;
  criados.produtos.push(produtoNoSaldo);

  await req(`/produtos/${produtoNoSaldo}/codigos-barras`, {
    metodo: 'POST',
    corpo: { codigo_barras: EAN_UNIDADE, tipo: 'EAN13', principal: true, fator_conversao: 1 },
  });
  await req(`/produtos/${produtoNoSaldo}/codigos-barras`, {
    metodo: 'POST',
    corpo: { codigo_barras: EAN_CAIXA, tipo: 'DUN14', fator_conversao: 12 },
  });

  // Cadastrado, mas fora do saldo importado: é o achado de auditoria (RN-11).
  const p2 = await req('/produtos', {
    metodo: 'POST',
    corpo: { codigo_produto: `CP2-${sufixo}`, descricao: 'Produto fora do saldo', loja_id: lojaId },
  });
  produtoForaDoSaldo = p2.dados.id;
  criados.produtos.push(produtoForaDoSaldo);

  // Auditoria completa até EM_CONTAGEM.
  const auditoria = await req('/auditorias', {
    metodo: 'POST',
    corpo: { loja_id: lojaId, data_prevista: '2026-09-15', descricao: 'Contagem' },
  });
  auditoriaId = auditoria.dados.id;
  criados.auditorias.push(auditoriaId);
  areaId = auditoria.dados.areas[0].id;

  const auditor = await criarUsuario(PERFIS.AUDITOR);
  await req(`/auditorias/${auditoriaId}/participantes`, {
    metodo: 'POST',
    corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
  });
  tokenAuditor = await entrar(auditor.email);
  tokenSemImportar = await entrar((await criarUsuario(PERFIS.GESTOR_LOJA)).email);

  await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });

  const linhas = [
    'Codigo;Descricao;Estoque;Custo',
    `CP1-${sufixo};Produto no saldo;10;5,00`,
  ];
  const form = new FormData();
  form.append('arquivo', new Blob([linhas.join('\n')], { type: 'text/csv' }), 'saldo.csv');
  const envio = await req(`/auditorias/${auditoriaId}/importacoes`, { metodo: 'POST', form });
  importacaoId = envio.dados.importacao.id;

  await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/validar`, {
    metodo: 'POST',
    corpo: {
      mapeamento: {
        Codigo: 'codigo_produto',
        Descricao: 'descricao',
        Estoque: 'quantidade',
        Custo: 'custo_unitario',
      },
      separador_decimal: ',',
    },
  });
  await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/aplicar`, { metodo: 'POST' });
  await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });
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


const novoUuid = () => randomUUID();
const recusada = (uuid, extra = {}) => ({
  client_uuid: uuid,
  codigo_lido: EAN_UNIDADE,
  quantidade: 2,
  lido_em: new Date().toISOString(),
  area_nome: `Setor Apagado TESTE ${sufixo}`,
  motivo_recusa: 'SETOR_INEXISTENTE',
  mensagem_recusa: 'O setor foi apagado enquanto o aparelho estava sem rede.',
  ...extra,
});
const uuids = [novoUuid(), novoUuid(), novoUuid()];
let tokenOutraLoja;
let tokenAjudante;
let auditorId;
let idsRecusadas = {};
const caminho = () => `/auditorias/${auditoriaId}/contagem/leituras-recusadas`;

async function linhasDoBanco() {
  const { rows } = await query(
    'SELECT * FROM auditoria_leituras_recusadas WHERE auditoria_id = $1 ORDER BY id', [auditoriaId],
  );
  return rows;
}

describe('RN-70 — leituras recusadas sobem para o gestor', () => {
  it('prepara: contagem aberta e usuários', async () => {
    const r = await req(`/auditorias/${auditoriaId}/contagem`, { comoAuditor: true });
    assert.equal(r.status, 200);
    contagemId = r.dados.contagem.id;
    areaId = r.dados.areas[0].id;
    auditorId = (await query('SELECT usuario_id FROM auditoria_participantes WHERE auditoria_id = $1 AND papel = \'AUDITOR\'', [auditoriaId])).rows[0].usuario_id;

    const outra = await req('/lojas', { metodo: 'POST', corpo: dadosLoja(`CY${sufixo}`, `Loja Outra ${sufixo}`) });
    criados.lojas.push(outra.dados.id);
    const u = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    await query(
      `UPDATE usuarios_perfis SET escopo_tipo = 'LOJA', escopo_id = $2 WHERE usuario_id = $1`, [u.id, outra.dados.id],
    );
    tokenOutraLoja = await entrar(u.email);
    tokenAjudante = await entrar((await criarUsuario(PERFIS.AJUDANTE)).email);
  });

  it('o aparelho sobe o lote; o usuário vem do token, não do corpo', async () => {
    const r = await req(caminho(), {
      metodo: 'POST',
      comoAuditor: true,
      corpo: {
        dispositivo_id: `teste-${sufixo}`,
        leituras: uuids.map((u) => recusada(u, { usuario_id: '1' })),
      },
    });
    assert.equal(r.status, 201);
    assert.deepEqual([...r.dados.aceitos].sort(), [...uuids].sort());
    assert.deepEqual(r.dados.duplicados, []);
    assert.equal(campoProibidoEm(r.dados), null);

    const linhas = await linhasDoBanco();
    assert.equal(linhas.length, 3);
    assert.ok(linhas.every((l) => String(l.usuario_id) === String(auditorId) && l.estado === 'ABERTA' && l.area_id === null));
  });

  it('é idempotente por client_uuid: reenviar não duplica', async () => {
    const r = await req(caminho(), {
      metodo: 'POST', comoAuditor: true, corpo: { leituras: uuids.map((u) => recusada(u)) },
    });
    assert.equal(r.status, 201);
    assert.deepEqual(r.dados.aceitos, []);
    assert.equal(r.dados.duplicados.length, 3);
    assert.equal((await linhasDoBanco()).length, 3);
  });

  it('IDOR: quem não alcança a loja não envia nem lista', async () => {
    const envio = await req(caminho(), { metodo: 'POST', comToken: tokenOutraLoja, corpo: { leituras: [recusada(novoUuid())] } });
    assert.equal(envio.status, 404);
    const lista = await req(caminho(), { comToken: tokenOutraLoja });
    assert.equal(lista.status, 404);
    assert.equal((await linhasDoBanco()).length, 3);
  });

  it('quem só conta (Ajudante) sobe, mas não lista nem resolve', async () => {
    const sobe = await req(caminho(), { metodo: 'POST', comToken: tokenAjudante, corpo: { leituras: [recusada(uuids[0])] } });
    assert.equal(sobe.status, 201);
    assert.equal((await req(caminho(), { comToken: tokenAjudante })).status, 403);
    assert.equal((await req(`${caminho()}/1/descartar`, { metodo: 'POST', comToken: tokenAjudante, corpo: { motivo: 'motivo suficiente aqui' } })).status, 403);
  });

  it('o gestor lista, sem saldo nem divergência, com o setor que não existe mais', async () => {
    const r = await req(caminho());
    assert.equal(r.status, 200);
    assert.equal(r.dados.abertas, 3);
    assert.equal(campoProibidoEm(r.dados), null);
    const item = r.dados.data[0];
    assert.equal(item.estado, 'ABERTA');
    assert.equal(item.setor.existe, false);
    assert.match(item.setor.nome, /Setor Apagado TESTE/);
    assert.equal(item.usuario.id, String(auditorId));
    idsRecusadas = Object.fromEntries(r.dados.data.map((l, i) => [i, l.id]));
    const filtrada = await req(`${caminho()}?estado=RESOLVIDA`);
    assert.equal(filtrada.dados.data.length, 0);
  });

  it('finalizar a contagem fica bloqueado com LEITURAS_RECUSADAS (422 PENDENCIAS)', async () => {
    const r = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, { metodo: 'POST', corpo: { scans_pendentes_no_dispositivo: 0 } });
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo ?? r.dados.error.code, 'PENDENCIAS');
    const p = r.dados.error.detalhes.pendencias.find((x) => x.codigo === 'LEITURAS_RECUSADAS');
    assert.ok(p);
    assert.equal(p.detalhes.total, 3);
  });

  it('descartar exige motivo de ao menos 10 caracteres', async () => {
    const sem = await req(`${caminho()}/${idsRecusadas[1]}/descartar`, { metodo: 'POST', corpo: {} });
    const curto = await req(`${caminho()}/${idsRecusadas[1]}/descartar`, { metodo: 'POST', corpo: { motivo: 'curto' } });
    assert.ok([400, 422].includes(sem.status));
    assert.ok([400, 422].includes(curto.status));
    assert.equal((await linhasDoBanco()).filter((l) => l.estado === 'ABERTA').length, 3);
  });

  it('vincular grava uma leitura normal, com a autoria de quem bipou', async () => {
    const r = await req(`${caminho()}/${idsRecusadas[0]}/vincular`, { metodo: 'POST', corpo: { area_id: areaId } });
    assert.equal(r.status, 200);
    assert.equal(r.dados.estado, 'RESOLVIDA');
    const { rows } = await query('SELECT * FROM auditoria_scans WHERE auditoria_id = $1 AND client_uuid = $2', [auditoriaId, uuids[0]]);
    assert.equal(rows.length, 1);
    assert.equal(String(rows[0].usuario_id), String(auditorId));
    assert.equal(rows[0].status, 'APLICADO');
    assert.equal(Number(rows[0].quantidade), 2);
    assert.equal(String(rows[0].area_id), String(areaId));
    const { rows: it } = await query('SELECT COALESCE(SUM(quantidade),0)::float8 AS q FROM auditoria_contagem_itens WHERE contagem_id = $1 AND produto_id = $2', [contagemId, produtoNoSaldo]);
    assert.equal(it[0].q, 2);
    // Trilha: quem decidiu fica registrado.
    const { rows: log } = await query(`SELECT valores_novos FROM audit_logs WHERE auditoria_id = $1 AND entidade = 'auditoria_leituras_recusadas' AND acao = 'ATUALIZAR'`, [auditoriaId]);
    assert.equal(log.length, 1);
    assert.equal(log[0].valores_novos.estado, 'RESOLVIDA');
  });

  it('vincular de novo a mesma leitura dá 409 e não conta duas vezes', async () => {
    const r = await req(`${caminho()}/${idsRecusadas[0]}/vincular`, { metodo: 'POST', corpo: { area_id: areaId } });
    assert.equal(r.status, 409);
    const { rows: it } = await query('SELECT COALESCE(SUM(quantidade),0)::float8 AS q FROM auditoria_contagem_itens WHERE contagem_id = $1 AND produto_id = $2', [contagemId, produtoNoSaldo]);
    assert.equal(it[0].q, 2);
  });

  it('vincular a setor de outra auditoria é recusado', async () => {
    const r = await req(`${caminho()}/${idsRecusadas[1]}/vincular`, { metodo: 'POST', corpo: { area_id: '999999999' } });
    assert.equal(r.status, 404);
  });

  it('descartar com motivo libera; ainda falta uma e continua bloqueando', async () => {
    const d = await req(`${caminho()}/${idsRecusadas[1]}/descartar`, { metodo: 'POST', corpo: { motivo: 'Leitura duplicada do setor apagado' } });
    assert.equal(d.status, 200);
    assert.equal(d.dados.estado, 'DESCARTADA');
    const { rows } = await query('SELECT COUNT(*)::int AS n FROM auditoria_scans WHERE auditoria_id = $1', [auditoriaId]);
    assert.equal(rows[0].n, 1);
    const f = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, { metodo: 'POST', corpo: { scans_pendentes_no_dispositivo: 0 } });
    assert.equal(f.status, 422);
    assert.equal(f.dados.error.detalhes.pendencias.find((x) => x.codigo === 'LEITURAS_RECUSADAS').detalhes.total, 1);
  });

  it('resolvida a última, a contagem encerra', async () => {
    const d = await req(`${caminho()}/${idsRecusadas[2]}/descartar`, { metodo: 'POST', corpo: { motivo: 'Setor não existe mais na loja' } });
    assert.equal(d.status, 200);
    const f = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, { metodo: 'POST', corpo: { scans_pendentes_no_dispositivo: 0 } });
    assert.equal(f.status, 200);
  });

  it('Finalizar auditoria também enxerga a recusada aberta, e libera ao resolver', async () => {
    const novo = novoUuid();
    const sobe = await req(caminho(), { metodo: 'POST', comoAuditor: true, corpo: { leituras: [recusada(novo)] } });
    assert.equal(sobe.status, 201);
    const p = await req(`/auditorias/${auditoriaId}/pendencias-encerramento`);
    assert.ok(p.dados.pendencias.some((x) => x.codigo === 'LEITURAS_RECUSADAS'));

    const lista = await req(`${caminho()}?estado=ABERTA`);
    await req(`${caminho()}/${lista.dados.data[0].id}/descartar`, { metodo: 'POST', corpo: { motivo: 'Descartada no teste de encerramento' } });
    const depois = await req(`/auditorias/${auditoriaId}/pendencias-encerramento`);
    assert.ok(!depois.dados.pendencias.some((x) => x.codigo === 'LEITURAS_RECUSADAS'));
  });

  it('auditoria cancelada responde 409 AUDITORIA_ENCERRADA e nada é gravado', async () => {
    const c = await req(`/auditorias/${auditoriaId}/cancelar`, { metodo: 'POST', corpo: { motivo: 'TESTE cancelamento de teste' } });
    assert.equal(c.status, 200);
    const antes = (await linhasDoBanco()).length;
    const r = await req(caminho(), { metodo: 'POST', comoAuditor: true, corpo: { leituras: [recusada(novoUuid())] } });
    assert.equal(r.status, 409);
    assert.equal(r.dados.error.codigo ?? r.dados.error.code, 'AUDITORIA_ENCERRADA');
    assert.equal((await linhasDoBanco()).length, antes);
  });
});
