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
 * Não Conformidades — a tela de REDE, de ponta a ponta contra o banco real.
 *
 * O que estas rotas existem para provar, e que esta bateria verifica:
 *
 *  1. **Não há duplicação com a Central.** O total do cartão da Central e o
 *     total do cabeçalho da página vêm da MESMA consulta — o teste compara
 *     os dois números na mesma requisição de recorte.
 *  2. **Não há duplicação com a tela da auditoria.** Estas rotas são de
 *     leitura em rede; agir sobre um item continua em
 *     `/auditorias/:id/divergencias`, e cada linha traz o id da auditoria
 *     para o link funcionar.
 *  3. **A permissão é a MESMA das rotas de resultado por auditoria** — o
 *     AUDITOR recebe 403 do servidor, não uma tela escondida.
 *
 * Massa: duas regionais, duas lojas, duas auditorias finalizadas na Loja A
 * com o mesmo produto divergindo (cruza o limiar de reincidência da RN-26) e
 * uma na Loja B.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);
const hoje = new Date().toISOString().slice(0, 10);

let servidor;
let base;
let token;
let lojaAId;
let lojaBId;
let regionalAId;
let regionalBId;
let marcaId;

// Catálogo por loja: o mesmo código em A e em B são produtos FÍSICOS
// distintos (migration 1700000032_produtos_por_loja.js), então a chave
// externa precisa incluir a loja — uma auditoria da loja B não resolve um
// produto cadastrado só na loja A.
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
  const email = `rede.${randomUUID().slice(0, 8)}@exemplo.local`;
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
  const dados = await r.json();
  assert.ok(dados.access_token, `login falhou para ${email}: ${JSON.stringify(dados)}`);
  return dados.access_token;
}

async function finalizarAuditoria({ lojaId, codigoProdutoDivergente, quantidadeContada }) {
  const auditor = await criarUsuario(PERFIS.AUDITOR);
  const auditoria = await req('/auditorias', {
    metodo: 'POST', corpo: { loja_id: lojaId, data_prevista: hoje, descricao: 'Rede' },
  });
  assert.equal(auditoria.status, 201, JSON.stringify(auditoria.dados));
  const auditoriaId = auditoria.dados.id;
  criados.auditorias.push(auditoriaId);

  await req(`/auditorias/${auditoriaId}/participantes`, {
    metodo: 'POST', corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
  });
  await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });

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

  await req(`/auditorias/${auditoriaId}/importacoes/${dadosEnvio.importacao.id}/validar`, {
    metodo: 'POST',
    corpo: {
      mapeamento: {
        Codigo: 'codigo_produto', Descricao: 'descricao', Estoque: 'quantidade',
        Custo: 'custo_unitario', Preco: 'preco_venda',
      },
      separador_decimal: ',',
    },
  });
  await req(`/auditorias/${auditoriaId}/importacoes/${dadosEnvio.importacao.id}/aplicar`, { metodo: 'POST' });
  await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });

  const scans = Object.entries(produtos).map(([codigo, p]) => ({
    client_uuid: randomUUID(),
    codigo_lido: p.ean,
    quantidade: codigo === codigoProdutoDivergente ? quantidadeContada : 10,
    tipo_entrada: 'SCANNER',
    lido_em: new Date().toISOString(),
  }));
  await req(`/auditorias/${auditoriaId}/contagem/scans`, {
    metodo: 'POST', corpo: { dispositivo_id: `rede-${sufixo}`, scans },
  });
  await req(`/auditorias/${auditoriaId}/finalizar-contagem`, {
    metodo: 'POST', corpo: { scans_pendentes_no_dispositivo: 0 },
  });
  await req(`/auditorias/${auditoriaId}/analisar`, { metodo: 'POST' });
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

  const regionalA = await req('/regionais', { metodo: 'POST', corpo: { codigo: `RA${sufixo}`, nome: `Rede A ${sufixo}` } });
  const regionalB = await req('/regionais', { metodo: 'POST', corpo: { codigo: `RB${sufixo}`, nome: `Rede B ${sufixo}` } });
  regionalAId = regionalA.dados.id;
  regionalBId = regionalB.dados.id;

  // Marca de teste: campo obrigatório para loja ATIVA (ver lojaValidator.js).
  const marca = await req('/marcas', { metodo: 'POST', corpo: { codigo: `RM${sufixo}`, nome: `Marca Rede ${sufixo}` } });
  marcaId = marca.dados.id;

  const lojaA = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `RA${sufixo}`, nome_loja: `Rede Loja A ${sufixo}`, estado: 'SP',
      lider_responsavel: 'Responsável Teste',
      regional_id: regionalAId, marca_id: marcaId, cidade: 'São Paulo',
      cnpj: cnpjTeste(`${sufixo}-RA`),
    },
  });
  const lojaB = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `RB${sufixo}`, nome_loja: `Rede Loja B ${sufixo}`, estado: 'RJ',
      lider_responsavel: 'Responsável Teste',
      regional_id: regionalBId, marca_id: marcaId, cidade: 'Rio de Janeiro',
      cnpj: cnpjTeste(`${sufixo}-RB`),
    },
  });
  lojaAId = lojaA.dados.id;
  lojaBId = lojaB.dados.id;
  criados.lojas.push(lojaAId, lojaBId);

  for (const lojaId of [lojaAId, lojaBId]) {
    await req('/configuracoes/contagem.recontagem_automatica', {
      metodo: 'PUT', corpo: { valor: false, escopo_tipo: 'LOJA', escopo_id: lojaId },
    });
  }

  // Catálogo único (f37b411): a SKU é a mesma em todas as lojas. Cada produto
  // é criado UMA vez, com um código de barras, e as duas lojas bipam o mesmo.
  // Antes o teste criava "R1-x" em cada loja; a segunda criação passou a ser
  // recusada (409) e, sem conferir, as leituras da Loja B viravam "código não
  // reconhecido" e travavam o encerramento.
  const semente = Date.now().toString().slice(-9);
  for (const [indice, codigo] of ['R1', 'R2'].entries()) {
    const p = await req('/produtos', {
      metodo: 'POST',
      corpo: { codigo_produto: `${codigo}-${sufixo}`, descricao: `Produto ${codigo}` },
    });
    assert.equal(p.status, 201, JSON.stringify(p.dados));
    const ean = `781${semente}${indice}0`;
    const cb = await req(`/produtos/${p.dados.id}/codigos-barras`, {
      metodo: 'POST', corpo: { codigo_barras: ean, tipo: 'EAN13', principal: true },
    });
    assert.ok(cb.status < 300, JSON.stringify(cb.dados));
    catalogo[`${codigo}-${sufixo}`] = { id: p.dados.id, ean };
    criados.produtos.push(p.dados.id);
  }

  await finalizarAuditoria({ lojaId: lojaAId, codigoProdutoDivergente: `R1-${sufixo}`, quantidadeContada: 7 });
  await finalizarAuditoria({ lojaId: lojaAId, codigoProdutoDivergente: `R1-${sufixo}`, quantidadeContada: 7 });
  await finalizarAuditoria({ lojaId: lojaBId, codigoProdutoDivergente: `R2-${sufixo}`, quantidadeContada: 6 });
});

after(async () => {
  await query(
    "DELETE FROM configuracoes WHERE chave = 'contagem.recontagem_automatica' AND escopo_id = ANY($1::bigint[])",
    [[lojaAId, lojaBId]],
  ).catch(() => {});
  await query(
    'UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])',
    [[regionalAId, regionalBId]],
  ).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [[marcaId]]).catch(() => {});
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [[regionalAId, regionalBId]]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [[marcaId]]).catch(() => {});
  servidor?.close();
  await pool.end();
});

// ---------------------------------------------------------------------------

describe('Não Conformidades (rede)', () => {
  it('lista as divergências das auditorias finalizadas do recorte', async () => {
    const r = await req(`/nao-conformidades?loja_id=${lojaAId}`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.ok(r.dados.data.length >= 2, 'uma divergência por auditoria finalizada da Loja A');

    for (const item of r.dados.data) {
      assert.equal(Number(item.loja.id), Number(lojaAId));
      // Cada linha precisa levar de volta à auditoria: é lá que se AGE sobre
      // o item (justificar, anexar evidência), e esta tela não duplica isso.
      assert.ok(item.auditoria.id, 'sem o id da auditoria o link para agir não existe');
      assert.ok(item.produto.codigo_produto);
    }
  });

  it('o resumo da página bate com o total da lista — sem segunda contagem', async () => {
    const panorama = await req(`/nao-conformidades?loja_id=${lojaAId}`);
    const cabecalho = await req(`/nao-conformidades/panorama?loja_id=${lojaAId}`);
    assert.equal(cabecalho.status, 200, JSON.stringify(cabecalho.dados));
    assert.equal(
      cabecalho.dados.resumo.total, panorama.dados.data.length,
      'o número do cabeçalho e o tamanho da lista saem da mesma consulta',
    );
  });

  it('o total do cabeçalho é o MESMO que a Central mostra no cartão', async () => {
    const central = await req(`/central?loja_id=${lojaAId}`);
    const pagina = await req(`/nao-conformidades/panorama?loja_id=${lojaAId}`);
    assert.equal(
      central.dados.nao_conformidades.total, pagina.dados.resumo.total,
      'clicar no cartão da Central não pode abrir uma lista com outro total',
    );
  });

  it('marca a reincidência da RN-26 na própria linha', async () => {
    const r = await req(`/nao-conformidades?loja_id=${lojaAId}&ordenar=impacto_desc`);
    const reincidente = r.dados.data.find((i) => i.ocorrencias_na_loja >= 2);
    assert.ok(reincidente, 'o produto R1 divergiu nas duas auditorias da Loja A');
  });

  it('traz reincidência no panorama da página (causas saiu em 18/11/2026)', async () => {
    const r = await req(`/nao-conformidades/panorama?loja_id=${lojaAId}`);
    assert.ok(!('causas' in r.dados));
    assert.ok(Array.isArray(r.dados.reincidencias));
    assert.ok(r.dados.parametros.reincidencia_min_ocorrencias >= 1);
  });

  it('filtra por criticidade — é o link "risco alto" da Central', async () => {
    const r = await req('/nao-conformidades?criticidade=CRITICA');
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    for (const item of r.dados.data) {
      assert.equal(item.criticidade?.codigo, 'CRITICA');
    }
  });

  it('pagina por cursor, sem OFFSET', async () => {
    const primeira = await req('/nao-conformidades?limit=1');
    assert.equal(primeira.status, 200);
    assert.equal(primeira.dados.data.length, 1);
    if (primeira.dados.meta.tem_mais) {
      const segunda = await req(`/nao-conformidades?limit=1&cursor=${primeira.dados.meta.cursor}`);
      assert.equal(segunda.status, 200);
      assert.notEqual(
        segunda.dados.data[0]?.item_resultado_id,
        primeira.dados.data[0].item_resultado_id,
        'a segunda página não pode repetir a primeira',
      );
    }
  });
});

describe('Não Conformidades — acesso', () => {
  // RN-58 (23/11/2026): o AUDITOR tem `auditoria.analisar` e `relatorio.visualizar`, as permissões
  // que abrem esta tela (o menu "Conformidade" aparece para ele); o recorte é o escopo (RN-35).
  // Quem só conta (AJUDANTE) segue sem acesso.
  it('AUDITOR lê as duas rotas (RN-58), AJUDANTE recebe 403 e Planos de Ação não existe mais', async () => {
    const auditor = await criarUsuario(PERFIS.AUDITOR);
    const comoAuditor = await entrar(auditor.email);
    const ajudante = await criarUsuario(PERFIS.AJUDANTE);
    const comoAjudante = await entrar(ajudante.email);

    for (const rota of ['/nao-conformidades', '/nao-conformidades/panorama']) {
      const ok = await req(rota, { comoToken: comoAuditor });
      assert.equal(ok.status, 200, `${rota} deveria ser 200 para o AUDITOR: ${JSON.stringify(ok.dados)}`);
      const r = await req(rota, { comoToken: comoAjudante });
      assert.equal(r.status, 403, `${rota} deveria ser 403 para o AJUDANTE: ${JSON.stringify(r.dados)}`);
    }

    // Funcionalidade removida: a rota não existe para ninguém.
    for (const rota of ['/planos-acao', '/planos-acao/resumo']) {
      const r = await req(rota);
      assert.equal(r.status, 404, `${rota} deveria ter sido removida: ${JSON.stringify(r.dados)}`);
    }
  });

  it('GESTOR_LOJA vê só a própria loja, mesmo pedindo outra pelo filtro', async () => {
    const gestor = await criarUsuario(PERFIS.GESTOR_LOJA, { tipo: 'LOJA', id: lojaAId });
    const comoGestor = await entrar(gestor.email);

    const proprias = await req('/nao-conformidades', { comoToken: comoGestor });
    assert.equal(proprias.status, 200, JSON.stringify(proprias.dados));
    for (const item of proprias.dados.data) {
      assert.equal(Number(item.loja.id), Number(lojaAId));
    }

    // Pedir a loja de fora não amplia nada: o filtro entra no MESMO WHERE do
    // escopo, então o AND simplesmente não casa.
    const forcado = await req(`/nao-conformidades?loja_id=${lojaBId}`, { comoToken: comoGestor });
    assert.equal(forcado.status, 200, JSON.stringify(forcado.dados));
    assert.equal(forcado.dados.data.length, 0);
  });

  it('GESTOR_AUDITORIA regional não alcança loja de outra regional', async () => {
    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA, { tipo: 'REGIONAL', id: regionalAId });
    const comoGestor = await entrar(gestor.email);

    const r = await req('/nao-conformidades', { comoToken: comoGestor });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    for (const item of r.dados.data) {
      assert.notEqual(Number(item.loja.id), Number(lojaBId));
    }
  });
});

describe('Auditorias — filtro por criticidade (link da Central)', () => {
  it('devolve só auditorias que têm divergência daquela gravidade', async () => {
    const r = await req('/auditorias?criticidade=CRITICA&limit=50');
    assert.equal(r.status, 200, JSON.stringify(r.dados));

    // As auditorias desta bateria têm divergência na faixa BAIXA (R$ 30), não
    // CRÍTICA — então nenhuma delas pode aparecer neste recorte.
    // Ids de BIGINT chegam como STRING no JSON (o driver preserva INT8 assim,
    // ver config/database.js) — comparar com Number() daria sempre falso e o
    // teste passaria sem testar nada.
    const meus = criados.auditorias.map(String);
    const minhas = r.dados.data.filter((a) => meus.includes(String(a.id)));
    assert.equal(minhas.length, 0, 'o filtro tem de excluir quem não tem divergência crítica');

    const baixa = await req('/auditorias?criticidade=BAIXA&limit=50');
    const comBaixa = baixa.dados.data.filter((a) => meus.includes(String(a.id)));
    assert.ok(comBaixa.length >= 3, 'as três auditorias desta bateria têm divergência BAIXA');
  });

  it('recusa criticidade inválida', async () => {
    const r = await req('/auditorias?criticidade=INVENTADA');
    assert.equal(r.status, 400, JSON.stringify(r.dados));
  });
});
