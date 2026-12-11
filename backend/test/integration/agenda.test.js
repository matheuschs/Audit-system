import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS, ESCOPO } from '../../src/config/constants.js';
import { situacaoDaAgenda } from '../../src/services/calculo/agenda.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * Agenda de Auditorias (RN-42) — de ponta a ponta contra o banco real.
 *
 * Massa: regional A (lojas A1..A5) e regional B (loja B1), uma auditoria por
 * loja (o índice único parcial só permite uma auditoria ABERTA por loja):
 *   A1 — AGENDADA, ontem (atrasada)
 *   A2 — AGENDADA, hoje, com horário 08:00–12:00
 *   A3 — AGENDADA, daqui a 3 dias
 *   A4 — EM_CONTAGEM, data prevista ontem (iniciada — nunca "atrasada")
 *   A5 — CANCELADA, data prevista ontem (nunca "atrasada")
 *   B1 — AGENDADA, daqui a 5 dias (fora do escopo de quem só alcança a regional A)
 *
 * As asserções de contagem usam sempre `?regional_id=`/`?loja_id=` da MASSA
 * DESTE teste (recém-criada, sufixo único) — nunca uma contagem global sem
 * filtro, que ficaria sujeita a dado de outros testes/demo rodando no mesmo
 * banco de desenvolvimento.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let hoje;
let ontem;
let daqui3Dias;
let daqui5Dias;

let tokenAdmin;
let tokenGestorAuditoria;
let tokenGestorLoja;
let tokenDiretoria;
let tokenAuditor;

let regionalAId;
let regionalBId;
let marcaId;
let lojaA1Id;
let lojaA2Id;
let lojaA3Id;
let lojaA4Id;
let lojaA5Id;
let lojaB1Id;

let auditorXId;
let gestorYId;
let auditoriaA1Id;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };

function somarDiasISO(base, n) {
  const [y, m, d] = base.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

async function req(caminho, { metodo = 'GET', corpo, comoToken } = {}) {
  const headers = { Accept: 'application/json', Authorization: `Bearer ${comoToken ?? tokenAdmin}` };
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil, escopo) {
  const email = `agenda.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Usuário ${perfil}`, email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, $3, $4 FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil, escopo?.tipo ?? ESCOPO.GLOBAL, escopo?.id ?? null],
  );
  return { id: rows[0].id, email };
}

async function entrar(email) {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  const dados = await r.json();
  assert.ok(dados.access_token, `login falhou para ${email}: ${JSON.stringify(dados)}`);
  return dados.access_token;
}

async function criarLoja(codigo, regionalId) {
  const r = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `${codigo}${sufixo}`,
      lider_responsavel: 'Responsável Teste',
      nome_loja: `Loja ${codigo} ${sufixo}`,
      estado: 'SP',
      regional_id: regionalId,
      marca_id: marcaId,
      cidade: 'São Paulo',
      cnpj: cnpjTeste(`${sufixo}-${codigo}`),
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  criados.lojas.push(r.dados.id);
  return r.dados.id;
}

/** Cria, adiciona participantes e agenda — não avança além de AGENDADA. */
async function criarEAgendar({ lojaId, dataPrevista, horaInicio, horaFim, gestorExtra }) {
  const corpo = { loja_id: lojaId, data_prevista: dataPrevista, descricao: `Agenda ${sufixo}` };
  if (horaInicio) corpo.hora_inicio_prevista = horaInicio;
  if (horaFim) corpo.hora_fim_prevista = horaFim;

  const criada = await req('/auditorias', { metodo: 'POST', corpo });
  assert.equal(criada.status, 201, JSON.stringify(criada.dados));
  const auditoriaId = criada.dados.id;
  criados.auditorias.push(auditoriaId);

  await req(`/auditorias/${auditoriaId}/participantes`, {
    metodo: 'POST', corpo: { usuario_id: auditorXId, papel: 'AUDITOR' },
  });
  if (gestorExtra) {
    await req(`/auditorias/${auditoriaId}/participantes`, {
      metodo: 'POST', corpo: { usuario_id: gestorExtra, papel: 'GESTOR' },
    });
  }

  const agendada = await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });
  assert.equal(agendada.status, 200, JSON.stringify(agendada.dados));
  return auditoriaId;
}

/** Cria e cancela direto (RASCUNHO → CANCELADA), sem precisar de participante. */
async function criarECancelar({ lojaId, dataPrevista }) {
  const criada = await req('/auditorias', {
    metodo: 'POST',
    corpo: { loja_id: lojaId, data_prevista: dataPrevista, descricao: `Agenda cancelada ${sufixo}` },
  });
  assert.equal(criada.status, 201, JSON.stringify(criada.dados));
  criados.auditorias.push(criada.dados.id);

  const cancelada = await req(`/auditorias/${criada.dados.id}/cancelar`, {
    metodo: 'POST',
    corpo: { motivo: 'Motivo de teste com trinta e tantos caracteres para passar na validação.' },
  });
  assert.equal(cancelada.status, 200, JSON.stringify(cancelada.dados));
  return criada.dados.id;
}

/** Agenda e leva até EM_CONTAGEM (iniciada), para testar a situação EM_ANDAMENTO. */
async function criarEIniciar({ lojaId, dataPrevista }) {
  const auditoriaId = await criarEAgendar({ lojaId, dataPrevista });

  const produto = await req('/produtos', {
    metodo: 'POST', corpo: { codigo_produto: `AG${sufixo}`, descricao: 'Produto Agenda', loja_id: lojaId },
  });
  criados.produtos.push(produto.dados.id);
  const ean = `789${Date.now().toString().slice(-10)}`;
  await req(`/produtos/${produto.dados.id}/codigos-barras`, {
    metodo: 'POST', corpo: { codigo_barras: ean, tipo: 'EAN13', principal: true },
  });

  const form = new FormData();
  form.append('arquivo', new Blob([`Codigo;Descricao;Estoque;Custo;Preco\nAG${sufixo};Produto Agenda;10;10,00;25,00`], { type: 'text/csv' }), 'saldo.csv');
  const envio = await fetch(`${base}/auditorias/${auditoriaId}/importacoes`, {
    method: 'POST', headers: { Authorization: `Bearer ${tokenAdmin}` }, body: form,
  });
  const dadosEnvio = await envio.json();
  assert.equal(envio.status, 201, JSON.stringify(dadosEnvio));

  const mapeamento = {
    Codigo: 'codigo_produto', Descricao: 'descricao', Estoque: 'quantidade',
    Custo: 'custo_unitario', Preco: 'preco_venda',
  };
  await req(`/auditorias/${auditoriaId}/importacoes/${dadosEnvio.importacao.id}/validar`, {
    metodo: 'POST', corpo: { mapeamento, separador_decimal: ',' },
  });
  await req(`/auditorias/${auditoriaId}/importacoes/${dadosEnvio.importacao.id}/aplicar`, { metodo: 'POST' });

  const iniciada = await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });
  assert.equal(iniciada.status, 200, JSON.stringify(iniciada.dados));
  return auditoriaId;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  tokenAdmin = await entrar(admin.email);

  const { rows } = await query('SELECT CURRENT_DATE::text AS hoje');
  hoje = rows[0].hoje;
  ontem = somarDiasISO(hoje, -1);
  daqui3Dias = somarDiasISO(hoje, 3);
  daqui5Dias = somarDiasISO(hoje, 5);

  const regionalA = await req('/regionais', { metodo: 'POST', corpo: { codigo: `RA${sufixo}`, nome: `Regional A ${sufixo}` } });
  const regionalB = await req('/regionais', { metodo: 'POST', corpo: { codigo: `RB${sufixo}`, nome: `Regional B ${sufixo}` } });
  regionalAId = regionalA.dados.id;
  regionalBId = regionalB.dados.id;

  // Marca de teste: campo obrigatório para loja ATIVA (ver lojaValidator.js).
  const marca = await req('/marcas', { metodo: 'POST', corpo: { codigo: `MA${sufixo}`, nome: `Marca Agenda ${sufixo}` } });
  marcaId = marca.dados.id;

  lojaA1Id = await criarLoja('A1', regionalAId);
  lojaA2Id = await criarLoja('A2', regionalAId);
  lojaA3Id = await criarLoja('A3', regionalAId);
  lojaA4Id = await criarLoja('A4', regionalAId);
  lojaA5Id = await criarLoja('A5', regionalAId);
  lojaB1Id = await criarLoja('B1', regionalBId);

  const auditorX = await criarUsuario(PERFIS.AUDITOR);
  auditorXId = auditorX.id;
  const gestorY = await criarUsuario(PERFIS.GESTOR_AUDITORIA, { tipo: ESCOPO.GLOBAL });
  gestorYId = gestorY.id;

  auditoriaA1Id = await criarEAgendar({ lojaId: lojaA1Id, dataPrevista: ontem, gestorExtra: gestorYId });
  await criarEAgendar({ lojaId: lojaA2Id, dataPrevista: hoje, horaInicio: '08:00', horaFim: '12:00' });
  await criarEAgendar({ lojaId: lojaA3Id, dataPrevista: daqui3Dias });
  await criarEIniciar({ lojaId: lojaA4Id, dataPrevista: ontem });
  await criarECancelar({ lojaId: lojaA5Id, dataPrevista: ontem });
  await criarEAgendar({ lojaId: lojaB1Id, dataPrevista: daqui5Dias });

  const gestorAuditoria = await criarUsuario(PERFIS.GESTOR_AUDITORIA, { tipo: ESCOPO.REGIONAL, id: regionalAId });
  tokenGestorAuditoria = await entrar(gestorAuditoria.email);

  const gestorLoja = await criarUsuario(PERFIS.GESTOR_LOJA, { tipo: ESCOPO.LOJA, id: lojaA1Id });
  tokenGestorLoja = await entrar(gestorLoja.email);

  const diretoria = await criarUsuario(PERFIS.DIRETORIA);
  tokenDiretoria = await entrar(diretoria.email);

  const auditorGenerico = await criarUsuario(PERFIS.AUDITOR);
  tokenAuditor = await entrar(auditorGenerico.email);
});

after(async () => {
  await query(
    'UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])',
    [[regionalAId, regionalBId]],
  ).catch(() => {});
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [[regionalAId, regionalBId]]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [[marcaId]]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [[marcaId]]).catch(() => {});
  servidor?.close();
  await pool.end();
});

// ---------------------------------------------------------------------------

describe('Agenda — permissões', () => {
  const janela = () => `de=${somarDiasISO(hoje, -20)}&ate=${somarDiasISO(hoje, 20)}`;

  for (const [nome, tokenGetter] of [
    ['ADMIN', () => tokenAdmin],
    ['GESTOR_AUDITORIA', () => tokenGestorAuditoria],
    ['GESTOR_LOJA', () => tokenGestorLoja],
    ['DIRETORIA', () => tokenDiretoria],
  ]) {
    it(`${nome} acessa as três rotas da Agenda`, async () => {
      const comoToken = tokenGetter();
      const eventos = await req(`/agenda?${janela()}`, { comoToken });
      assert.equal(eventos.status, 200, JSON.stringify(eventos.dados));
      const resumo = await req('/agenda/resumo', { comoToken });
      assert.equal(resumo.status, 200, JSON.stringify(resumo.dados));
      const opcoes = await req('/agenda/opcoes', { comoToken });
      assert.equal(opcoes.status, 200, JSON.stringify(opcoes.dados));
    });
  }

  // 18/11/2026: o AUDITOR também vê a Agenda (`agenda.visualizar`), recortada pelo escopo dele.
  it('AUDITOR acessa as três rotas da Agenda (18/11/2026)', async () => {
    const eventos = await req(`/agenda?${janela()}`, { comoToken: tokenAuditor });
    assert.equal(eventos.status, 200, JSON.stringify(eventos.dados));
    const resumo = await req('/agenda/resumo', { comoToken: tokenAuditor });
    assert.equal(resumo.status, 200, JSON.stringify(resumo.dados));
    const opcoes = await req('/agenda/opcoes', { comoToken: tokenAuditor });
    assert.equal(opcoes.status, 200, JSON.stringify(opcoes.dados));
  });

  it('AJUDANTE (só conta, sem agenda.visualizar) recebe 403 nas três rotas', async () => {
    const ajudante = await criarUsuario(PERFIS.AJUDANTE);
    const comoToken = await entrar(ajudante.email);
    for (const rota of [`/agenda?${janela()}`, '/agenda/resumo', '/agenda/opcoes']) {
      const r = await req(rota, { comoToken });
      assert.equal(r.status, 403, `${rota}: ${JSON.stringify(r.dados)}`);
    }
  });
});

describe('Agenda — escopo (RN-35)', () => {
  // `hoje` só existe depois de `before()` rodar — nunca calcular a janela na
  // hora do registro do describe (roda antes), só dentro de cada `it`.
  const janela = () => `de=${somarDiasISO(hoje, -20)}&ate=${somarDiasISO(hoje, 20)}`;

  it('GESTOR_LOJA(A1) vê só a própria loja', async () => {
    const r = await req(`/agenda?${janela()}`, { comoToken: tokenGestorLoja });
    assert.equal(r.status, 200);
    assert.ok(r.dados.eventos.length >= 1);
    assert.ok(r.dados.eventos.every((e) => e.loja.id === String(lojaA1Id)));
  });

  it('GESTOR_LOJA(A1) filtrando por outra loja não vaza — devolve vazio, não 403', async () => {
    const r = await req(`/agenda?${janela()}&loja_id=${lojaB1Id}`, { comoToken: tokenGestorLoja });
    assert.equal(r.status, 200);
    assert.deepEqual(r.dados.eventos, []);
  });

  it('/agenda/opcoes do GESTOR_LOJA(A1) só lista a própria loja e suas pessoas', async () => {
    const r = await req('/agenda/opcoes', { comoToken: tokenGestorLoja });
    assert.equal(r.status, 200);
    assert.deepEqual(r.dados.lojas.map((l) => l.id), [String(lojaA1Id)]);
    assert.ok(r.dados.auditores.some((a) => a.id === String(auditorXId)));
    assert.ok(r.dados.gestores.some((g) => g.id === String(gestorYId)));
  });

  it('GESTOR_AUDITORIA(regional A) não vê a loja B1', async () => {
    const r = await req(`/agenda?${janela()}`, { comoToken: tokenGestorAuditoria });
    assert.equal(r.status, 200);
    assert.ok(!r.dados.eventos.some((e) => e.loja.id === String(lojaB1Id)));
  });

  it('DIRETORIA vê tudo, inclusive B1', async () => {
    const r = await req(`/agenda?${janela()}&loja_id=${lojaB1Id}`, { comoToken: tokenDiretoria });
    assert.equal(r.status, 200);
    assert.equal(r.dados.eventos.length, 1);
  });
});

describe('Agenda — validação da janela', () => {
  it('sem de/ate → 400', async () => {
    const r = await req('/agenda');
    assert.equal(r.status, 400);
  });

  it('ate < de → 400', async () => {
    const r = await req(`/agenda?de=${hoje}&ate=${somarDiasISO(hoje, -1)}`);
    assert.equal(r.status, 400);
  });

  it('janela de 94 dias → 400; 93 dias → 200', async () => {
    const r94 = await req(`/agenda?de=${hoje}&ate=${somarDiasISO(hoje, 94)}`);
    assert.equal(r94.status, 400);
    const r93 = await req(`/agenda?de=${hoje}&ate=${somarDiasISO(hoje, 93)}`);
    assert.equal(r93.status, 200);
  });
});

describe('Agenda — situação derivada', () => {
  it('cada evento devolvido bate com situacaoDaAgenda(evento, hoje)', async () => {
    const r = await req(`/agenda?de=${somarDiasISO(hoje, -20)}&ate=${somarDiasISO(hoje, 20)}&regional_id=${regionalAId}`);
    assert.equal(r.status, 200);
    assert.ok(r.dados.eventos.length >= 5);
    for (const evento of r.dados.eventos) {
      assert.equal(evento.situacao, situacaoDaAgenda(evento, hoje), JSON.stringify(evento));
    }
  });

  it('?situacao=ATRASADA devolve só a auditoria A1 (a EM_CONTAGEM/CANCELADA não contam)', async () => {
    const r = await req(`/agenda?de=${somarDiasISO(hoje, -20)}&ate=${somarDiasISO(hoje, 20)}&regional_id=${regionalAId}&situacao=ATRASADA`);
    assert.equal(r.status, 200);
    assert.equal(r.dados.eventos.length, 1);
    assert.equal(r.dados.eventos[0].id, String(auditoriaA1Id));
  });

  it('a auditoria EM_CONTAGEM com data prevista passada aparece como EM_ANDAMENTO', async () => {
    const r = await req(`/agenda?de=${somarDiasISO(hoje, -20)}&ate=${somarDiasISO(hoje, 20)}&loja_id=${lojaA4Id}`);
    assert.equal(r.status, 200);
    assert.equal(r.dados.eventos.length, 1);
    assert.equal(r.dados.eventos[0].situacao, 'EM_ANDAMENTO');
  });
});

describe('Agenda — KPIs (RN-38: sem recorte de período)', () => {
  it('regional A: hoje=1, atrasadas=1, em_andamento=1, proximas=1', async () => {
    const r = await req(`/agenda/resumo?regional_id=${regionalAId}`);
    assert.equal(r.status, 200);
    assert.equal(r.dados.kpis.hoje, 1, JSON.stringify(r.dados.kpis));
    assert.equal(r.dados.kpis.atrasadas, 1, JSON.stringify(r.dados.kpis));
    assert.equal(r.dados.kpis.em_andamento, 1, JSON.stringify(r.dados.kpis));
    assert.equal(r.dados.kpis.proximas, 1, JSON.stringify(r.dados.kpis));
  });

  it('filtrando por loja B1, atrasadas=0 e proximas=1 (a +5 dias)', async () => {
    const r = await req(`/agenda/resumo?loja_id=${lojaB1Id}`);
    assert.equal(r.status, 200);
    assert.equal(r.dados.kpis.atrasadas, 0);
    assert.equal(r.dados.kpis.proximas, 1);
  });

  it('"próximas auditorias" vem ordenada, sem a cancelada, respeitando o limite', async () => {
    const r = await req(`/agenda/resumo?regional_id=${regionalAId}&limite=1`);
    assert.equal(r.status, 200);
    assert.equal(r.dados.proximas.length, 1);
    assert.equal(r.dados.proximas[0].loja.id, String(lojaA3Id));
    assert.ok(!r.dados.proximas.some((e) => e.situacao === 'CANCELADA'));
  });
});

describe('Agenda — horário previsto em POST/PUT /auditorias', () => {
  it('POST com horário válido devolve HH:MM (sem segundos)', async () => {
    const r = await req(`/agenda?de=${hoje}&ate=${hoje}&loja_id=${lojaA2Id}`);
    assert.equal(r.status, 200);
    assert.equal(r.dados.eventos[0].hora_inicio_prevista, '08:00');
    assert.equal(r.dados.eventos[0].hora_fim_prevista, '12:00');
  });

  it('POST com fim <= início → 400', async () => {
    const r = await req('/auditorias', {
      metodo: 'POST',
      corpo: {
        loja_id: lojaA3Id, data_prevista: daqui3Dias,
        hora_inicio_prevista: '12:00', hora_fim_prevista: '08:00',
      },
    });
    assert.equal(r.status, 400);
  });

  it('PUT só com hora_fim_prevista incoerente contra o início salvo → erro de negócio', async () => {
    const r = await req(`/auditorias/${auditoriaA1Id}`, {
      metodo: 'PUT', corpo: { hora_inicio_prevista: '10:00' },
    });
    assert.equal(r.status, 200, JSON.stringify(r.dados));

    const incoerente = await req(`/auditorias/${auditoriaA1Id}`, {
      metodo: 'PUT', corpo: { hora_fim_prevista: '09:00' },
    });
    assert.equal(incoerente.status, 422, JSON.stringify(incoerente.dados));
    assert.equal(incoerente.dados.error.codigo, 'HORARIO_INCOERENTE');
  });

  it('PUT com null nos dois campos limpa o horário', async () => {
    const r = await req(`/auditorias/${auditoriaA1Id}`, {
      metodo: 'PUT', corpo: { hora_inicio_prevista: null, hora_fim_prevista: null },
    });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.hora_inicio_prevista, null);
    assert.equal(r.dados.hora_fim_prevista, null);
  });
});
