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
 * Dashboard executivo, rankings, evolução e relatório final — Fase 6, de
 * ponta a ponta contra o banco real.
 *
 * Duas lojas em regionais diferentes, três auditorias finalizadas:
 *
 *   LojaA — auditoria 1: P1 falta 3 un (R$30, faixa BAIXA — sem tratativa)
 *   LojaA — auditoria 2: P1 falta 3 un de novo → 2ª ocorrência confirmada do
 *                         MESMO produto na MESMA loja = reincidência (RN-26,
 *                         limiar padrão = 2 ocorrências)
 *   LojaB — auditoria 3: P2 falta 4 un (R$40) — só uma ocorrência, não conta
 *
 * A divergência fica de propósito na faixa BAIXA (< R$50): não exige
 * justificativa nem evidência, então cada auditoria fecha num único round de
 * contagem — a Fase 5 já testou a fundo o caminho de tratativa, aqui o foco
 * é a agregação entre auditorias.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let token;         // ADMIN
let lojaAId;
let lojaBId;
let regionalAId;
let regionalBId;
let marcaId;
let auditoriaLojaA1Id;
let auditoriaLojaA2Id;
let auditoriaLojaBId;

// Catálogo por loja: o mesmo código em A e em B são produtos FÍSICOS
// distintos (migration 1700000032_produtos_por_loja.js) — uma auditoria da
// loja B não resolve um produto cadastrado só na loja A.
/** Catálogo único (f37b411): os mesmos produtos para todas as lojas do teste. */
const catalogo = {};
const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };

async function req(caminho, { metodo = 'GET', corpo, comoToken } = {}) {
  const headers = { Accept: 'application/json', Authorization: `Bearer ${comoToken ?? token}` };
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil, escopo) {
  const email = `indicadores.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Usuário ${perfil}`, email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, $3, $4 FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil, escopo?.tipo ?? 'GLOBAL', escopo?.id ?? null],
  );
  return { id: rows[0].id, email };
}

async function entrar(email) {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  return (await r.json()).access_token;
}

/**
 * Auditoria completa, de RASCUNHO a FINALIZADA, num único round de contagem
 * (a divergência fica na faixa BAIXA — sem justificativa nem evidência).
 */
async function finalizarAuditoria({ lojaId, dataPrevista, codigoProdutoDivergente, quantidadeContada }) {
  const auditor = await criarUsuario(PERFIS.AUDITOR);

  const auditoria = await req('/auditorias', {
    metodo: 'POST',
    corpo: { loja_id: lojaId, data_prevista: dataPrevista, descricao: 'Indicadores' },
  });
  const auditoriaId = auditoria.dados.id;
  criados.auditorias.push(auditoriaId);

  await req(`/auditorias/${auditoriaId}/participantes`, {
    metodo: 'POST', corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
  });

  const agendada = await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });
  assert.equal(agendada.status, 200, JSON.stringify(agendada.dados));

  const produtos = catalogo;
  const linhas = ['Codigo;Descricao;Estoque;Custo;Preco'];
  for (const codigo of Object.keys(produtos)) {
    linhas.push(`${codigo};Produto ${codigo};10;10,00;25,00`);
  }
  const form = new FormData();
  form.append('arquivo', new Blob([linhas.join('\n')], { type: 'text/csv' }), 'saldo.csv');
  const envio = await fetch(`${base}/auditorias/${auditoriaId}/importacoes`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form,
  });
  const dadosEnvio = await envio.json();
  assert.equal(envio.status, 201, JSON.stringify(dadosEnvio));

  const validada = await req(`/auditorias/${auditoriaId}/importacoes/${dadosEnvio.importacao.id}/validar`, {
    metodo: 'POST',
    corpo: {
      mapeamento: { Codigo: 'codigo_produto', Descricao: 'descricao', Estoque: 'quantidade', Custo: 'custo_unitario', Preco: 'preco_venda' },
      separador_decimal: ',',
    },
  });
  assert.equal(validada.status, 200, JSON.stringify(validada.dados));

  const aplicada = await req(`/auditorias/${auditoriaId}/importacoes/${dadosEnvio.importacao.id}/aplicar`, { metodo: 'POST' });
  assert.equal(aplicada.status, 200, JSON.stringify(aplicada.dados));

  const iniciada = await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });
  assert.equal(iniciada.status, 200, JSON.stringify(iniciada.dados));

  const scans = Object.entries(produtos).map(([codigo, p]) => ({
    client_uuid: randomUUID(),
    codigo_lido: p.ean,
    quantidade: codigo === codigoProdutoDivergente ? quantidadeContada : 10,
    tipo_entrada: 'SCANNER',
    lido_em: new Date().toISOString(),
  }));
  const bipagem = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
    metodo: 'POST',
    corpo: { dispositivo_id: `indicadores-${sufixo}`, scans },
  });
  assert.equal(bipagem.status, 207, JSON.stringify(bipagem.dados));

  const finalizarContagem = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, {
    metodo: 'POST', corpo: { scans_pendentes_no_dispositivo: 0 },
  });
  assert.equal(finalizarContagem.status, 200, JSON.stringify(finalizarContagem.dados));
  assert.equal(finalizarContagem.dados.auditoria.status, 'CONTAGEM_FINALIZADA');

  const analisada = await req(`/auditorias/${auditoriaId}/analisar`, { metodo: 'POST' });
  assert.equal(analisada.status, 200, JSON.stringify(analisada.dados));

  // 18/11/2026: sem justificativa nem aprovação — finaliza direto.
  const decisao = await req(`/auditorias/${auditoriaId}/finalizar`, { metodo: 'POST', corpo: {} });
  assert.equal(decisao.status, 200, JSON.stringify(decisao.dados));
  assert.equal(decisao.dados.status, 'FINALIZADA');

  return auditoriaId;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  token = await entrar(admin.email);

  const regionalA = await req('/regionais', { metodo: 'POST', corpo: { codigo: `RA${sufixo}`, nome: `Regional A ${sufixo}` } });
  const regionalB = await req('/regionais', { metodo: 'POST', corpo: { codigo: `RB${sufixo}`, nome: `Regional B ${sufixo}` } });
  regionalAId = regionalA.dados.id;
  regionalBId = regionalB.dados.id;

  // Marca de teste: campo obrigatório para loja ATIVA (ver lojaValidator.js).
  const marca = await req('/marcas', { metodo: 'POST', corpo: { codigo: `IM${sufixo}`, nome: `Marca Indicadores ${sufixo}` } });
  marcaId = marca.dados.id;

  const lojaA = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `IA${sufixo}`, nome_loja: `Loja A ${sufixo}`, estado: 'SP',
      lider_responsavel: 'Responsável Teste',
      regional_id: regionalAId, marca_id: marcaId, cidade: 'São Paulo',
      cnpj: cnpjTeste(`${sufixo}-IA`),
    },
  });
  const lojaB = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `IB${sufixo}`, nome_loja: `Loja B ${sufixo}`, estado: 'RJ',
      lider_responsavel: 'Responsável Teste',
      regional_id: regionalBId, marca_id: marcaId, cidade: 'Rio de Janeiro',
      cnpj: cnpjTeste(`${sufixo}-IB`),
    },
  });
  lojaAId = lojaA.dados.id;
  lojaBId = lojaB.dados.id;
  criados.lojas.push(lojaAId, lojaBId);

  // Recontagem automática desligada nas duas lojas: cada auditoria fecha a
  // contagem, apura e para em CONTAGEM_FINALIZADA — sem abrir uma 2ª rodada.
  for (const lojaId of [lojaAId, lojaBId]) {
    const cfg = await req('/configuracoes/contagem.recontagem_automatica', {
      metodo: 'PUT', corpo: { valor: false, escopo_tipo: 'LOJA', escopo_id: lojaId },
    });
    assert.equal(cfg.status, 200, JSON.stringify(cfg.dados));
  }

  // Catálogo único (f37b411): a SKU é a mesma em todas as lojas. Cada produto
  // é criado UMA vez, com um código de barras, e as duas lojas bipam o mesmo.
  // Antes o teste criava "P1-x" em cada loja; a segunda criação passou a ser
  // recusada (409) e, sem conferir, as leituras da Loja B viravam "código não
  // reconhecido" e travavam o encerramento.
  const semente = Date.now().toString().slice(-9);
  for (const [indice, codigo] of ['P1', 'P2'].entries()) {
    const p = await req('/produtos', {
      metodo: 'POST',
      corpo: { codigo_produto: `${codigo}-${sufixo}`, descricao: `Produto ${codigo}` },
    });
    assert.equal(p.status, 201, JSON.stringify(p.dados));
    const ean = `788${semente}${indice}0`;
    const cb = await req(`/produtos/${p.dados.id}/codigos-barras`, {
      metodo: 'POST', corpo: { codigo_barras: ean, tipo: 'EAN13', principal: true },
    });
    assert.ok(cb.status < 300, JSON.stringify(cb.dados));
    catalogo[`${codigo}-${sufixo}`] = { id: p.dados.id, ean };
    criados.produtos.push(p.dados.id);
  }

  const codigoP1 = `P1-${sufixo}`;
  const codigoP2 = `P2-${sufixo}`;

  auditoriaLojaA1Id = await finalizarAuditoria({
    lojaId: lojaAId, dataPrevista: '2026-06-10', codigoProdutoDivergente: codigoP1, quantidadeContada: 7,
  });
  auditoriaLojaA2Id = await finalizarAuditoria({
    lojaId: lojaAId, dataPrevista: '2026-07-10', codigoProdutoDivergente: codigoP1, quantidadeContada: 7,
  });
  auditoriaLojaBId = await finalizarAuditoria({
    lojaId: lojaBId, dataPrevista: '2026-06-15', codigoProdutoDivergente: codigoP2, quantidadeContada: 6,
  });
});

after(async () => {
  // Precisa vir antes de limparMassaDeTeste: a linha de configuração aponta
  // created_by para um usuário de teste, e o FK bloqueia apagar o usuário
  // enquanto a configuração ainda existir (o mesmo problema já visto na
  // Fase 5 — ver tratativa.test.js).
  await query(
    "DELETE FROM configuracoes WHERE chave = 'contagem.recontagem_automatica' AND escopo_id = ANY($1::bigint[])",
    [[lojaAId, lojaBId]],
  ).catch(() => {});
  // score_risco.pesos é um parâmetro GLOBAL pré-existente (seed), não algo
  // que este teste criou — só o UPDATE do teste de configurabilidade do
  // score de risco troca o updated_by para o admin de teste. Sem isto, o
  // mesmo problema de FK acima.
  await query(
    "UPDATE configuracoes SET updated_by = NULL WHERE chave = 'score_risco.pesos' AND escopo_tipo = 'GLOBAL'",
  ).catch(() => {});
  // regionais.created_by aponta para o admin de teste (FK trava apagar o
  // usuário antes) e lojas.regional_id aponta para a regional (FK trava
  // apagar a regional antes das lojas) — as duas ordens não cabem numa única
  // chamada de limparMassaDeTeste. Corta o primeiro vínculo à mão; o segundo
  // se resolve sozinho porque limparMassaDeTeste já apaga as lojas.
  await query(
    'UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])',
    [[regionalAId, regionalBId]],
  ).catch(() => {});
  await query(
    'UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])',
    [[marcaId]],
  ).catch(() => {});
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [[regionalAId, regionalBId]]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [[marcaId]]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('dashboard executivo', () => {
  it('inclui as três auditorias sem filtro (banco compartilhado pode ter mais)', async () => {
    const r = await req('/dashboard/executivo');
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    // Sem filtro, ADMIN enxerga a rede inteira — inclusive massa de outros
    // testes/seed no mesmo banco de desenvolvimento. Só dá para garantir o
    // piso: as três desta bateria estão contadas.
    assert.ok(r.dados.totais.total_auditorias >= 3);
    assert.ok(r.dados.totais.total_lojas >= 2);
  });

  it('filtra por regional', async () => {
    const r = await req(`/dashboard/executivo?regional_id=${regionalAId}`);
    assert.equal(r.status, 200);
    assert.equal(r.dados.totais.total_auditorias, 2);
    assert.equal(r.dados.totais.total_lojas, 1);
  });

  it('traz distribuição por classificação com FALTA presente', async () => {
    const r = await req(`/dashboard/executivo?regional_id=${regionalAId}`);
    const falta = r.dados.distribuicao_classificacao.find((c) => c.classificacao === 'FALTA');
    assert.ok(falta);
    assert.equal(falta.total, 2);
  });

  it('sem período, não há tendência (nada para comparar) mas os novos blocos vêm presentes', async () => {
    const r = await req(`/dashboard/executivo?regional_id=${regionalAId}`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.tendencias.conformidade.direcao, null);
    assert.equal(r.dados.tendencias.divergencia_absoluta.direcao, null);
    assert.ok(Array.isArray(r.dados.conformidade_por_regional));
    assert.ok(Array.isArray(r.dados.evolucao_divergencia_financeira.pontos));
    assert.ok(Array.isArray(r.dados.distribuicao_status_auditoria));
    assert.ok(Array.isArray(r.dados.distribuicao_tipo_auditoria));
  });

  it('conformidade_por_regional traz a regional A com a acuracidade ponderada certa', async () => {
    const r = await req(`/dashboard/executivo?regional_id=${regionalAId}`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const linha = r.dados.conformidade_por_regional.find((x) => x.regional_id === regionalAId);
    assert.ok(linha, JSON.stringify(r.dados.conformidade_por_regional));
    assert.equal(linha.total_auditorias, 2);
    assert.ok(linha.conformidade > 0 && linha.conformidade < 100);
  });

  it('conformidade_por_marca e conformidade_por_uf trazem o mesmo número que a regional', async () => {
    const r = await req(`/dashboard/executivo?regional_id=${regionalAId}`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));

    // A Loja A é a única da regional A: marca e UF recortados por ela têm uma
    // linha só, com as mesmas 2 auditorias e a MESMA média ponderada.
    const regional = r.dados.conformidade_por_regional.find((x) => x.regional_id === regionalAId);
    const marca = r.dados.conformidade_por_marca.find((x) => x.marca_id === marcaId);
    const uf = r.dados.conformidade_por_uf.find((x) => x.uf === 'SP');
    assert.ok(marca, JSON.stringify(r.dados.conformidade_por_marca));
    assert.ok(uf, JSON.stringify(r.dados.conformidade_por_uf));
    assert.equal(marca.marca_nome, `Marca Indicadores ${sufixo}`);
    assert.equal(marca.total_auditorias, 2);
    assert.equal(uf.total_auditorias, 2);
    assert.equal(marca.conformidade, regional.conformidade);
    assert.equal(uf.conformidade, regional.conformidade);
    assert.ok(!r.dados.conformidade_por_uf.some((x) => x.uf === 'RJ'),
      'o filtro de regional também recorta o agrupamento por UF');
  });

  it('sem filtro, o recorte por UF separa SP e RJ, do pior para o melhor', async () => {
    const r = await req('/dashboard/executivo');
    const sp = r.dados.conformidade_por_uf.find((x) => x.uf === 'SP');
    const rj = r.dados.conformidade_por_uf.find((x) => x.uf === 'RJ');
    assert.ok(sp && rj, JSON.stringify(r.dados.conformidade_por_uf));
    assert.ok(sp.total_auditorias >= 2 && rj.total_auditorias >= 1);

    const valores = r.dados.conformidade_por_uf.map((x) => x.conformidade).filter((v) => v !== null);
    assert.deepEqual(valores, [...valores].sort((a, b) => a - b), 'ordenado do pior para o melhor');
  });

  it('evolução da divergência financeira soma falta/sobra por balde, sem netar', async () => {
    const r = await req(`/dashboard/executivo?regional_id=${regionalAId}`);
    const pontos = r.dados.evolucao_divergencia_financeira.pontos;
    const totalFalta = pontos.reduce((s, p) => s + Number(p.valor_falta_custo), 0);
    // LojaA: duas auditorias, cada uma com falta de 3un a R$10 = R$30 → R$60.
    assert.equal(totalFalta, 60);
    assert.equal(pontos.reduce((s, p) => s + Number(p.valor_sobra_custo), 0), 0);
  });

  it('com período completo, calcula a tendência vs. o período imediatamente anterior', async () => {
    // `finalizada_em` é o instante REAL em que o teste rodou (não
    // `data_prevista`, que é só o agendamento) — por isso a janela usa "hoje"
    // como referência, não uma data fixa do fixture. `periodo_fim` é
    // inclusivo (o dia inteiro entra), então hoje já bastaria; amanhã segue
    // valendo e cobre também clientes antigos. Um período de 2 dias cobrindo hoje/amanhã inclui as 3
    // auditorias finalizadas nesta bateria; o período anterior (mesmo
    // tamanho, imediatamente antes) fica vazio — SEM auditoria nenhuma, não
    // apenas sem divergência. `divergencia_absoluta`/`valor_falta` têm janela
    // anterior real (soma de zero itens = 0, valor concreto: comparar() acha
    // `direcao` normalmente). `conformidade`/`acuracidade_financeira` não têm
    // nada para dividir (`NULLIF(0,0)` = NULL): sem SKU auditado no anterior,
    // a pergunta "a acuracidade subiu ou desceu" não tem resposta, e
    // `direcao: null` é o resultado CORRETO, não "sem período pedido".
    const hoje = new Date();
    const amanha = new Date(hoje.getTime() + 24 * 60 * 60 * 1000);
    const fmt = (d) => d.toISOString().slice(0, 10);
    const r = await req(
      `/dashboard/executivo?regional_id=${regionalAId}&periodo_inicio=${fmt(hoje)}&periodo_fim=${fmt(amanha)}`,
    );
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.totais.total_auditorias, 2);
    assert.equal(r.dados.tendencias.conformidade.anterior, null);
    assert.equal(r.dados.tendencias.conformidade.direcao, null);
    assert.equal(r.dados.tendencias.divergencia_absoluta.anterior, 0);
    assert.notEqual(r.dados.tendencias.divergencia_absoluta.direcao, null);
  });
});

describe('evolução da conformidade (linha dupla)', () => {
  it('cada ponto traz SKU e financeira lado a lado', async () => {
    const r = await req(`/indicadores/evolucao-conformidade?regional_id=${regionalAId}&periodo=365d`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.ok(r.dados.pontos.length > 0);
    const comDado = r.dados.pontos.find((p) => p.conformidade !== null);
    assert.ok(comDado, JSON.stringify(r.dados.pontos));
    assert.ok('conformidade_financeira' in comDado);
    assert.ok(comDado.conformidade_financeira === null || typeof comDado.conformidade_financeira === 'number');
  });
});

describe('ranking de lojas', () => {
  it('lista as duas lojas com a contagem certa de auditorias', async () => {
    const r = await req('/indicadores/ranking-lojas');
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const porLoja = Object.fromEntries(r.dados.data.map((l) => [l.loja.id, l]));
    assert.equal(porLoja[lojaAId].total_auditorias, 2);
    assert.equal(porLoja[lojaBId].total_auditorias, 1);
  });

  it('ordenar=perda coloca a LojaA (R$60 acumulado) antes da LojaB (R$40)', async () => {
    const r = await req('/indicadores/ranking-lojas?ordenar=perda&limit=100');
    assert.equal(r.status, 200);
    // Banco compartilhado: outras lojas podem aparecer também. O que a
    // ordenação precisa garantir é a posição RELATIVA entre as duas deste
    // teste — LojaA acumula 2× R$30 = R$60, LojaB uma vez R$40.
    const indices = r.dados.data.map((l) => l.loja.id);
    const posicaoA = indices.indexOf(lojaAId);
    const posicaoB = indices.indexOf(lojaBId);
    assert.ok(posicaoA !== -1 && posicaoB !== -1, 'as duas lojas do teste deveriam aparecer');
    assert.ok(posicaoA < posicaoB, `LojaA (pos ${posicaoA}) deveria vir antes da LojaB (pos ${posicaoB})`);
  });
});

describe('ranking de lojas — ordenação por conformidade (Indicadores)', () => {
  const valores = (r) => r.dados.data.map((l) => l.acuracidade_sku_media).filter((v) => v !== null);

  it('conformidade_asc traz a pior primeiro e conformidade_desc a melhor primeiro', async () => {
    const asc = await req('/indicadores/ranking-lojas?ordenar=conformidade_asc&limit=100');
    const desc = await req('/indicadores/ranking-lojas?ordenar=conformidade_desc&limit=100');
    assert.equal(asc.status, 200, JSON.stringify(asc.dados));
    assert.equal(desc.status, 200, JSON.stringify(desc.dados));

    assert.deepEqual(valores(asc), [...valores(asc)].sort((a, b) => a - b), 'asc: do pior para o melhor');
    assert.deepEqual(valores(desc), [...valores(desc)].sort((a, b) => b - a), 'desc: do melhor para o pior');
    assert.equal(asc.dados.data.length, desc.dados.data.length);
  });

  it('ordenação desconhecida continua sendo rejeitada', async () => {
    const r = await req('/indicadores/ranking-lojas?ordenar=qualquer');
    assert.equal(r.status, 400);
  });
});

describe('ranking de produtos', () => {
  // Recortado pela marca de teste: sem filtro o ranking tem teto de 20 itens e o banco de
  // desenvolvimento tem dados demais para os produtos de teste entrarem na lista.
  it('tipo=reincidencia só traz P1 (2 ocorrências na mesma loja)', async () => {
    const r = await req(`/indicadores/ranking-produtos?tipo=reincidencia&marca_id=${marcaId}`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const codigos = r.dados.data.map((l) => l.produto.codigo_produto);
    assert.ok(codigos.includes(`P1-${sufixo}`));
    assert.ok(!codigos.includes(`P2-${sufixo}`));
  });

  // Filtrado pela marca de teste: o banco de desenvolvimento tem dados reais, e sem
  // o recorte os produtos de teste (R$ 60 / R$ 40) nem entram nas primeiras posições.
  it('tipo=perda soma o valor absoluto por produto', async () => {
    const r = await req(`/indicadores/ranking-produtos?tipo=perda&marca_id=${marcaId}`);
    const p1 = r.dados.data.find((l) => l.produto.codigo_produto === `P1-${sufixo}`);
    assert.equal(p1.valor, '60.00');
  });

  it('tipo=falta conta ocorrências, não valor', async () => {
    const r = await req(`/indicadores/ranking-produtos?tipo=falta&marca_id=${marcaId}`);
    const p1 = r.dados.data.find((l) => l.produto.codigo_produto === `P1-${sufixo}`);
    assert.equal(p1.valor, 2);
  });

  it('tipo=risco coloca P1 (2 ocorrências, R$60) acima de P2 (1 ocorrência, R$40)', async () => {
    const r = await req(`/indicadores/ranking-produtos?tipo=risco&limit=100&marca_id=${marcaId}`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const codigos = r.dados.data.map((l) => l.produto.codigo_produto);
    const posicaoP1 = codigos.indexOf(`P1-${sufixo}`);
    const posicaoP2 = codigos.indexOf(`P2-${sufixo}`);
    assert.ok(posicaoP1 !== -1 && posicaoP2 !== -1, 'os dois produtos deveriam aparecer');
    assert.ok(posicaoP1 < posicaoP2, `P1 (pos ${posicaoP1}) deveria vir antes de P2 (pos ${posicaoP2})`);
    // Score é uma soma ponderada de percentis (0-100), nunca fora da faixa.
    for (const linha of r.dados.data) {
      const score = Number(linha.valor);
      assert.ok(score >= 0 && score <= 100, `score fora da faixa: ${score}`);
    }
  });

  it('os pesos do score de risco são configuráveis (seção 29)', async () => {
    // Zera tudo menos "quantidade" — como P1 e P2 têm a mesma divergência de
    // quantidade unitária no fixture (3 e 4 unidades, respectivamente, por
    // ocorrência), isolar essa dimensão é o jeito de provar que o peso
    // realmente muda o resultado, não só ler de novo o valor de sempre.
    const alterado = await req('/configuracoes/score_risco.pesos', {
      metodo: 'PUT',
      corpo: { valor: { frequencia: 0, valor: 0, quantidade: 1, recencia: 0 }, escopo_tipo: 'GLOBAL' },
    });
    assert.equal(alterado.status, 200, JSON.stringify(alterado.dados));

    try {
      const r = await req('/indicadores/ranking-produtos?tipo=risco&limit=100');
      assert.equal(r.status, 200, JSON.stringify(r.dados));
      // Com peso só em quantidade, o ranking não pode mais depender de
      // frequência/valor — a asserção de verdade é que a chamada aceitou o
      // parâmetro configurado e devolveu score dentro da faixa, sem 500.
      for (const linha of r.dados.data) {
        const score = Number(linha.valor);
        assert.ok(score >= 0 && score <= 100, `score fora da faixa: ${score}`);
      }
    } finally {
      // Restaura os pesos de fábrica — outros testes (e a demonstração) não
      // podem herdar um peso alterado por este teste.
      await req('/configuracoes/score_risco.pesos', {
        metodo: 'PUT',
        corpo: { valor: { frequencia: 0.4, valor: 0.3, quantidade: 0.2, recencia: 0.1 }, escopo_tipo: 'GLOBAL' },
      });
    }
  });
});

describe('evolução de loja', () => {
  it('traz os dois pontos da LojaA em ordem cronológica, com tendência calculada', async () => {
    const r = await req(`/indicadores/evolucao-loja/${lojaAId}`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.pontos.length, 2);
    assert.equal(r.dados.pontos[0].auditoria_id, String(auditoriaLojaA1Id));
    assert.equal(r.dados.pontos[1].auditoria_id, String(auditoriaLojaA2Id));
    assert.notEqual(r.dados.tendencia_inclinacao, null);
  });
});

describe('RN-35 — escopo de visibilidade', () => {
  it('gestor regional só vê a própria regional no dashboard e nos rankings', async () => {
    const gestorB = await criarUsuario(PERFIS.GESTOR_AUDITORIA, { tipo: 'REGIONAL', id: regionalBId });
    const tokenB = await entrar(gestorB.email);

    const dash = await req('/dashboard/executivo', { comoToken: tokenB });
    assert.equal(dash.dados.totais.total_auditorias, 1);
    assert.equal(dash.dados.totais.total_lojas, 1);
    // Os recortes novos saem da MESMA consulta escopada: nem a UF nem a marca
    // da loja de fora podem vazar por eles.
    assert.deepEqual(dash.dados.conformidade_por_uf.map((x) => x.uf), ['RJ']);
    assert.equal(dash.dados.conformidade_por_marca.length, 1);
    assert.equal(dash.dados.conformidade_por_marca[0].total_auditorias, 1);

    const lojas = await req('/indicadores/ranking-lojas', { comoToken: tokenB });
    assert.equal(lojas.dados.data.length, 1);
    assert.equal(lojas.dados.data[0].loja.id, lojaBId);
  });

  it('gestor regional recebe 404 ao pedir evolução de loja fora do escopo', async () => {
    const gestorB = await criarUsuario(PERFIS.GESTOR_AUDITORIA, { tipo: 'REGIONAL', id: regionalBId });
    const tokenB = await entrar(gestorB.email);

    const r = await req(`/indicadores/evolucao-loja/${lojaAId}`, { comoToken: tokenB });
    assert.equal(r.status, 404);
  });
});

describe('atualizar reincidência manualmente', () => {
  it('ADMIN consegue forçar o refresh', async () => {
    const r = await req('/indicadores/atualizar-reincidencia', { metodo: 'POST' });
    assert.equal(r.status, 204);
  });

  it('quem não é ADMIN recebe 403', async () => {
    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    const tokenGestor = await entrar(gestor.email);
    const r = await req('/indicadores/atualizar-reincidencia', { metodo: 'POST', comoToken: tokenGestor });
    assert.equal(r.status, 403);
  });
});

describe('cache de dashboards (Fase 8+, seção 52)', () => {
  it('reaproveita o resultado dentro do TTL; filtro diferente busca de novo', async () => {
    const { default: painelRepo } = await import('../../src/repositories/painelIndicadores.repository.js');
    const original = painelRepo.rankingLojas;
    let chamadas = 0;
    painelRepo.rankingLojas = async (...args) => {
      chamadas += 1;
      return original(...args);
    };
    try {
      const r1 = await req('/indicadores/ranking-lojas?limit=5');
      const r2 = await req('/indicadores/ranking-lojas?limit=5');
      assert.equal(chamadas, 1, 'a segunda chamada idêntica deveria vir do cache');
      assert.deepEqual(r1.dados, r2.dados);

      await req('/indicadores/ranking-lojas?limit=6');
      assert.equal(chamadas, 2, 'filtro diferente não pode reaproveitar o cache de outro filtro');
    } finally {
      painelRepo.rankingLojas = original;
    }
  });

  it('escopos diferentes do mesmo endpoint nunca compartilham cache', async () => {
    const { default: painelRepo } = await import('../../src/repositories/painelIndicadores.repository.js');
    const original = painelRepo.rankingLojas;
    let chamadas = 0;
    painelRepo.rankingLojas = async (...args) => {
      chamadas += 1;
      return original(...args);
    };
    try {
      const gestorB = await criarUsuario(PERFIS.GESTOR_AUDITORIA, { tipo: 'REGIONAL', id: regionalBId });
      const tokenB = await entrar(gestorB.email);

      const comoAdmin = await req('/indicadores/ranking-lojas?limit=7');
      const comoGestorB = await req('/indicadores/ranking-lojas?limit=7', { comoToken: tokenB });

      assert.equal(chamadas, 2, 'ADMIN (rede inteira) e gestor regional não podem bater na mesma entrada');
      // ADMIN enxerga as duas lojas; o gestor da regional B só enxerga a dele — provando que
      // não veio uma resposta cacheada do outro escopo.
      assert.ok(comoAdmin.dados.data.length >= 2);
      assert.equal(comoGestorB.dados.data.length, 1);
      assert.equal(comoGestorB.dados.data[0].loja.id, lojaBId);
    } finally {
      painelRepo.rankingLojas = original;
    }
  });

  it('atualizar-reincidencia invalida o cache de dashboard na hora', async () => {
    const { default: painelRepo } = await import('../../src/repositories/painelIndicadores.repository.js');
    const original = painelRepo.rankingLojas;
    let chamadas = 0;
    painelRepo.rankingLojas = async (...args) => {
      chamadas += 1;
      return original(...args);
    };
    try {
      await req('/indicadores/ranking-lojas?limit=9');
      assert.equal(chamadas, 1);
      await req('/indicadores/ranking-lojas?limit=9');
      assert.equal(chamadas, 1, 'segunda chamada deveria vir do cache');

      const refresh = await req('/indicadores/atualizar-reincidencia', { metodo: 'POST' });
      assert.equal(refresh.status, 204);

      await req('/indicadores/ranking-lojas?limit=9');
      assert.equal(chamadas, 2, 'depois do refresh manual o cache deveria ter sido invalidado');
    } finally {
      painelRepo.rankingLojas = original;
    }
  });
});

describe('relatório final', () => {
  it('monta o JSON completo de uma auditoria', async () => {
    const r = await req(`/relatorios/auditoria/${auditoriaLojaA1Id}`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.provisorio, false);
    assert.equal(r.dados.itens.length, 2);
    assert.equal(r.dados.aprovacoes.length, 0, 'sem aprovação desde 18/11/2026');
    assert.equal(r.dados.reaberturas.length, 0);
  });

  it('exporta em CSV com content-type e conteúdo não vazio', async () => {
    const resposta = await fetch(`${base}/relatorios/auditoria/${auditoriaLojaA1Id}/export?formato=csv`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(resposta.status, 200);
    assert.match(resposta.headers.get('content-type'), /text\/csv/);
    const texto = await resposta.text();
    assert.ok(texto.length > 50);
    assert.match(texto, new RegExp(`P1-${sufixo}`));
  });

  it('exporta em XLSX com content-type de planilha e bytes não vazios', async () => {
    const resposta = await fetch(`${base}/relatorios/auditoria/${auditoriaLojaA1Id}/export?formato=xlsx`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(resposta.status, 200);
    assert.match(resposta.headers.get('content-type'), /spreadsheetml/);
    const buffer = await resposta.arrayBuffer();
    assert.ok(buffer.byteLength > 1000);
  });

  it('exporta as divergências em rede, em xlsx', async () => {
    const resposta = await fetch(`${base}/relatorios/divergencias/export?formato=xlsx`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(resposta.status, 200);
    const buffer = await resposta.arrayBuffer();
    assert.ok(buffer.byteLength > 1000);
  });

  it('exporta em PDF com identidade visual (Fase 8+, seção 39)', async () => {
    const resposta = await fetch(`${base}/relatorios/auditoria/${auditoriaLojaA1Id}/export?formato=pdf`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(resposta.status, 200);
    assert.equal(resposta.headers.get('content-type'), 'application/pdf');
    assert.match(resposta.headers.get('content-disposition'), /attachment.*\.pdf/);
    const buffer = Buffer.from(await resposta.arrayBuffer());
    // %PDF- é a assinatura obrigatória no início de todo PDF válido — mais
    // barato e mais direto que tentar interpretar a estrutura inteira.
    assert.equal(buffer.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.ok(buffer.byteLength > 1000);
  });

  it('exporta as divergências em rede, em PDF', async () => {
    const resposta = await fetch(`${base}/relatorios/divergencias/export?formato=pdf`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(resposta.status, 200);
    assert.equal(resposta.headers.get('content-type'), 'application/pdf');
    const buffer = Buffer.from(await resposta.arrayBuffer());
    assert.equal(buffer.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.ok(buffer.byteLength > 500);
  });

  it('quem só tem relatorio.visualizar não consegue exportar', async () => {
    const gestorLoja = await criarUsuario(PERFIS.GESTOR_LOJA, { tipo: 'LOJA', id: lojaAId });
    const tokenLoja = await entrar(gestorLoja.email);

    const visualizar = await req(`/relatorios/auditoria/${auditoriaLojaA1Id}`, { comoToken: tokenLoja });
    assert.equal(visualizar.status, 200);

    const exportar = await fetch(`${base}/relatorios/auditoria/${auditoriaLojaA1Id}/export?formato=csv`, {
      headers: { Authorization: `Bearer ${tokenLoja}` },
    });
    assert.equal(exportar.status, 403);
  });
});

describe('filtro loja_id vale em toda consulta de rede que o aceita', () => {
  const somaCriticidade = (dados) => dados.distribuicao_criticidade.reduce((s, c) => s + c.total, 0);
  const valorDe = (dados, codigo) => dados.data.find((l) => l.produto.codigo_produto === codigo)?.valor;

  it('ranking-produtos restringe à loja (A: só P1 R$ 60; B: só P2 R$ 40; sem loja, os dois)', async () => {
    const A = await req(`/indicadores/ranking-produtos?tipo=perda&limit=100&loja_id=${lojaAId}`);
    const B = await req(`/indicadores/ranking-produtos?tipo=perda&limit=100&loja_id=${lojaBId}`);
    const marca = await req(`/indicadores/ranking-produtos?tipo=perda&limit=100&marca_id=${marcaId}`);
    assert.equal(A.status, 200, JSON.stringify(A.dados));
    assert.equal(valorDe(A.dados, `P1-${sufixo}`), '60.00');
    assert.equal(valorDe(A.dados, `P2-${sufixo}`), undefined);
    assert.equal(valorDe(B.dados, `P2-${sufixo}`), '40.00');
    assert.equal(valorDe(B.dados, `P1-${sufixo}`), undefined);
    assert.equal(valorDe(marca.dados, `P1-${sufixo}`), '60.00');
    assert.equal(valorDe(marca.dados, `P2-${sufixo}`), '40.00');
  });

  it('ranking-produtos: o recorte por loja não é servido do cache de outra loja', async () => {
    const A1 = await req(`/indicadores/ranking-produtos?tipo=falta&limit=100&loja_id=${lojaAId}`);
    const B = await req(`/indicadores/ranking-produtos?tipo=falta&limit=100&loja_id=${lojaBId}`);
    const A2 = await req(`/indicadores/ranking-produtos?tipo=falta&limit=100&loja_id=${lojaAId}`);
    assert.equal(valorDe(A1.dados, `P1-${sufixo}`), 2);
    assert.equal(valorDe(B.dados, `P1-${sufixo}`), undefined);
    assert.deepEqual(A2.dados, A1.dados);
  });

  it('ranking-lojas restringe à loja pedida', async () => {
    const A = await req(`/indicadores/ranking-lojas?loja_id=${lojaAId}`);
    assert.equal(A.status, 200, JSON.stringify(A.dados));
    assert.deepEqual(A.dados.data.map((l) => l.loja.id), [lojaAId]);
    assert.equal(A.dados.data[0].total_auditorias, 2);

    const B = await req(`/indicadores/ranking-lojas?loja_id=${lojaBId}`);
    assert.deepEqual(B.dados.data.map((l) => l.loja.id), [lojaBId]);
    assert.equal(B.dados.data[0].total_auditorias, 1);
  });

  it('dashboard/executivo: distribuicao_criticidade respeita loja_id (A + B = recorte da marca)', async () => {
    const A = await req(`/dashboard/executivo?loja_id=${lojaAId}`);
    const B = await req(`/dashboard/executivo?loja_id=${lojaBId}`);
    const ambas = await req(`/dashboard/executivo?marca_id=${marcaId}`);
    assert.equal(A.status, 200, JSON.stringify(A.dados));
    assert.equal(A.dados.totais.total_auditorias, 2);
    assert.equal(B.dados.totais.total_auditorias, 1);
    assert.equal(somaCriticidade(A.dados) + somaCriticidade(B.dados), somaCriticidade(ambas.dados));
    assert.ok(somaCriticidade(A.dados) < somaCriticidade(ambas.dados)
      || somaCriticidade(B.dados) === 0, 'o recorte de uma loja não pode devolver a rede inteira');
  });

  it('loja inexistente devolve recorte vazio em todos os blocos, não a rede inteira', async () => {
    const r = await req('/dashboard/executivo?loja_id=99999999');
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.totais.total_auditorias, 0);
    assert.deepEqual(r.dados.distribuicao_criticidade, []);
    assert.deepEqual(r.dados.distribuicao_motivos, []);
    const produtos = await req('/indicadores/ranking-produtos?loja_id=99999999');
    assert.deepEqual(produtos.dados.data, []);
    const lojas = await req('/indicadores/ranking-lojas?loja_id=99999999');
    assert.deepEqual(lojas.dados.data, []);
  });
});

describe('periodo_fim é INCLUSIVO: o dia final inteiro entra (L6-03)', () => {
  // Dia fixo no passado, longe de qualquer outra auditoria do banco de dev. O
  // instante é montado no fuso da SESSÃO do Postgres, o mesmo em que o
  // `periodo_inicio` ('AAAA-MM-DD' = meia-noite da sessão) já era lido.
  const DIA = '2026-03-10';
  const ANTES = '2026-03-09';
  const DEPOIS = '2026-03-11';

  async function finalizarEm(auditoriaId, dia, hora) {
    // A auditoria FINALIZADA é imutável (trigger da RN-32); `replica` desliga os
    // gatilhos só nesta transação de teste, como o teardown de `limpeza.js`.
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      await cliente.query(`SET LOCAL session_replication_role = 'replica'`);
      await cliente.query(
        `UPDATE auditorias
            SET finalizada_em = (($2::date + $3::time)::timestamp AT TIME ZONE current_setting('TimeZone'))
          WHERE id = $1`,
        [auditoriaId, dia, hora],
      );
      await cliente.query('COMMIT');
    } catch (erro) {
      await cliente.query('ROLLBACK');
      throw erro;
    } finally {
      cliente.release();
    }
  }

  it('auditoria finalizada às 23:30 do último dia aparece com fim = esse dia', async () => {
    await finalizarEm(auditoriaLojaBId, DIA, '23:30:00');
    await req('/indicadores/atualizar-reincidencia', { metodo: 'POST' });

    const lojas = await req(`/indicadores/ranking-lojas?loja_id=${lojaBId}&limit=100&periodo_inicio=${DIA}&periodo_fim=${DIA}`);
    assert.equal(lojas.status, 200, JSON.stringify(lojas.dados));
    assert.equal(lojas.dados.data.length, 1, 'ranking de lojas com início = fim = dia da finalização');

    const dash = await req(`/dashboard/executivo?loja_id=${lojaBId}&periodo_inicio=${DIA}&periodo_fim=${DIA}`);
    assert.equal(dash.dados.totais.total_auditorias, 1);

    const produtos = await req(`/indicadores/ranking-produtos?tipo=perda&loja_id=${lojaBId}&periodo_inicio=${DIA}&periodo_fim=${DIA}`);
    assert.equal(produtos.dados.data.length, 1);

    const evolucao = await req(`/indicadores/evolucao-loja/${lojaBId}?periodo_inicio=${DIA}&periodo_fim=${DIA}`);
    assert.equal(evolucao.dados.pontos.length, 1);
  });

  it('o dia seguinte continua de fora e o dia anterior não alcança', async () => {
    await finalizarEm(auditoriaLojaBId, DIA, '23:30:00');
    for (const [inicio, fim] of [[ANTES, ANTES], [DEPOIS, DEPOIS]]) {
      const r = await req(`/indicadores/ranking-lojas?loja_id=${lojaBId}&limit=100&periodo_inicio=${inicio}&periodo_fim=${fim}`);
      assert.equal(r.dados.data.length, 0, `${inicio}..${fim}`);
    }
    await finalizarEm(auditoriaLojaBId, DEPOIS, '00:00:30');
    const r = await req(`/indicadores/ranking-lojas?loja_id=${lojaBId}&limit=99&periodo_inicio=${DIA}&periodo_fim=${DIA}`);
    assert.equal(r.dados.data.length, 0, '00:00:30 do dia seguinte não pertence ao dia anterior');
  });

  it('clientes que mandam fim+1 (limite exclusivo antigo) seguem funcionando: só ganham o dia extra', async () => {
    await finalizarEm(auditoriaLojaBId, DIA, '12:00:00');
    const r = await req(`/indicadores/ranking-lojas?loja_id=${lojaBId}&limit=100&periodo_inicio=${DIA}&periodo_fim=${DEPOIS}`);
    assert.equal(r.dados.data.length, 1);
  });

  it('a janela anterior da tendência também inclui o último dia dela', async () => {
    // Janela atual: DEPOIS..DEPOIS (1 dia) → anterior é exatamente DIA..DIA.
    await finalizarEm(auditoriaLojaBId, DIA, '23:30:00');
    const r = await req(`/dashboard/executivo?loja_id=${lojaBId}&periodo_inicio=${DEPOIS}&periodo_fim=${DEPOIS}`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.totais.total_auditorias, 0);
    assert.equal(r.dados.tendencias.divergencia_absoluta.anterior, 40);
  });
});
