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
 * "Meu Desempenho" — API (Fase 9, seções 2-4 e 33).
 *
 * O que os testes unitários de `jornada.js`/`agregarResumo` não alcançam:
 * que a rota de verdade lê `principal.sub` e NUNCA um parâmetro do cliente
 * (seção 33 — "nunca permitir acesso alterando ?auditor_id=123"), que a
 * jornada é calculada a partir de eventos reais gravados pelo fluxo comum de
 * contagem (não simulados neste teste), e que um auditor nunca vê o resumo
 * de outro.
 *
 * O fluxo de fixture é o mesmo de `contagem.test.js`: cadastro → auditoria →
 * saldo importado → iniciar → scans. Deliberado — se o caminho real de
 * produzir um scan mudar, este teste quebra junto, em vez de continuar
 * verde com uma jornada calculada em cima de um SQL inventado à parte.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);
const EAN = `789${Date.now().toString().slice(-10)}`;

let servidor;
let base;
let tokenAdmin;
// Regional e marca padrão para as lojas de fixture deste arquivo — loja ATIVA
// (default do repository) exige regional_id/marca_id/cnpj/cidade/estado além
// de código/nome (ver lojaValidator.js). `criarAuditoriaEmContagem` usa esta
// marca sempre, e esta regional só quando nenhuma for passada explicitamente
// (alguns testes de escopo/organização passam a própria regional de teste).
let regionalPadraoId;
let marcaPadraoId;
const criados = {
  usuarios: [], lojas: [], produtos: [], auditorias: [],
  // `regionais`/`marcas` não têm endpoint de exclusão (só listar/criar/
  // atualizar) e `limparMassaDeTeste` não conhece essas tabelas — limpa por
  // SQL direto no `after()`, depois que as lojas que apontam pra elas já
  // saíram.
  regionais: [],
  marcas: [],
};

async function req(caminho, { metodo = 'GET', corpo, token } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers,
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const texto = await resposta.text();
  let dados = null;
  try {
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    dados = texto;
  }
  return { status: resposta.status, dados };
}

async function criarUsuario(perfil, { escopoTipo = 'GLOBAL', escopoId = null } = {}) {
  const email = `desemp.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Desempenho ${perfil}`, email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, $3, $4 FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil, escopoTipo, escopoId],
  );
  return { id: rows[0].id, email };
}

/**
 * Coloca `gestorId` como GESTOR da auditoria — é o que põe os auditores dela
 * na equipe dele (a equipe do Gestor de Auditoria é quem ELE escalou).
 */
async function tornarGestorDa(auditoriaId, gestorId) {
  const r = await req(`/auditorias/${auditoriaId}/participantes`, {
    metodo: 'POST', token: tokenAdmin, corpo: { usuario_id: gestorId, papel: 'GESTOR' },
  });
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.dados));
}

async function entrar(email) {
  const resposta = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  return (await resposta.json()).access_token;
}

/**
 * Cria uma auditoria em EM_CONTAGEM com um auditor participante — mesma
 * receita de `contagem.test.js`. Devolve tudo que os scans precisam.
 */
async function criarAuditoriaEmContagem({ regionalId } = {}) {
  const codigoLoja = `DP${randomUUID().slice(0, 6).toUpperCase()}`;
  const loja = await req('/lojas', {
    metodo: 'POST', token: tokenAdmin,
    corpo: {
      codigo_loja: codigoLoja, nome_loja: `Loja Desempenho ${codigoLoja}`, estado: 'SP',
      lider_responsavel: 'Responsável Teste',
      cidade: 'São Paulo', cnpj: cnpjTeste(codigoLoja), marca_id: marcaPadraoId,
      regional_id: regionalId ?? regionalPadraoId,
    },
  });
  criados.lojas.push(loja.dados.id);

  const codigoProduto = `DP-${randomUUID().slice(0, 6)}`;
  const produto = await req('/produtos', {
    metodo: 'POST', token: tokenAdmin,
    corpo: { codigo_produto: codigoProduto, descricao: 'Produto Desempenho', loja_id: loja.dados.id },
  });
  criados.produtos.push(produto.dados.id);
  await req(`/produtos/${produto.dados.id}/codigos-barras`, {
    metodo: 'POST', token: tokenAdmin,
    corpo: { codigo_barras: `${EAN}${criados.produtos.length}`, tipo: 'EAN13', principal: true, fator_conversao: 1 },
  });

  // Prevista para HOJE, não uma data fixa: o filtro de período do teste
  // (`periodo=ano`) olha do início do ano até agora, e uma data no futuro
  // ficaria fora dele mesmo com scans reais registrados hoje.
  const hojeISO = new Date().toISOString().slice(0, 10);
  const auditoria = await req('/auditorias', {
    metodo: 'POST', token: tokenAdmin,
    corpo: { loja_id: loja.dados.id, data_prevista: hojeISO, descricao: 'Desempenho' },
  });
  criados.auditorias.push(auditoria.dados.id);

  const auditor = await criarUsuario(PERFIS.AUDITOR);
  await req(`/auditorias/${auditoria.dados.id}/participantes`, {
    metodo: 'POST', token: tokenAdmin,
    corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
  });
  const tokenAuditor = await entrar(auditor.email);

  await req(`/auditorias/${auditoria.dados.id}/agendar`, { metodo: 'POST', token: tokenAdmin });

  const linhas = ['Codigo;Descricao;Estoque;Custo', `${codigoProduto};Produto Desempenho;10;5,00`];
  const form = new FormData();
  form.append('arquivo', new Blob([linhas.join('\n')], { type: 'text/csv' }), 'saldo.csv');
  const envio = await fetch(`${base}/auditorias/${auditoria.dados.id}/importacoes`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenAdmin}` },
    body: form,
  }).then((r) => r.json());

  await req(`/auditorias/${auditoria.dados.id}/importacoes/${envio.importacao.id}/validar`, {
    metodo: 'POST', token: tokenAdmin,
    corpo: {
      mapeamento: { Codigo: 'codigo_produto', Descricao: 'descricao', Estoque: 'quantidade', Custo: 'custo_unitario' },
      separador_decimal: ',',
    },
  });
  await req(`/auditorias/${auditoria.dados.id}/importacoes/${envio.importacao.id}/aplicar`, {
    metodo: 'POST', token: tokenAdmin,
  });
  await req(`/auditorias/${auditoria.dados.id}/iniciar`, { metodo: 'POST', token: tokenAdmin });

  const contagem = await req(`/auditorias/${auditoria.dados.id}/contagem`, { token: tokenAuditor });
  // A área não vive na contagem (uma auditoria pode ter várias) — vem da
  // própria auditoria, criada por padrão como a área "GERAL" (RN-12).
  const detalhe = await req(`/auditorias/${auditoria.dados.id}`, { token: tokenAdmin });
  const areaId = detalhe.dados.areas[0].id;

  return {
    auditoriaId: auditoria.dados.id,
    contagemId: contagem.dados.contagem.id,
    areaId,
    codigoProduto,
    tokenAuditor,
    auditorId: auditor.id,
    lojaId: loja.dados.id,
    regionalId: regionalId ?? null,
  };
}

/** Uma regional real de teste, para a hierarquia Gestor → Equipe (Regional). */
async function criarRegional() {
  const codigo = `REG${randomUUID().slice(0, 5).toUpperCase()}`;
  const { dados } = await req('/regionais', {
    metodo: 'POST', token: tokenAdmin,
    corpo: { codigo, nome: `Regional ${codigo}` },
  });
  criados.regionais.push(dados.id);
  return dados;
}

async function bipar({ auditoriaId, contagemId, areaId, codigoProduto, tokenAuditor }, instantes) {
  const corpo = {
    contagem_id: contagemId,
    area_id: areaId,
    dispositivo_id: `teste-desempenho-${sufixo}`,
    scans: instantes.map((iso) => ({
      client_uuid: randomUUID(),
      codigo_lido: codigoProduto,
      quantidade: 1,
      tipo_entrada: 'SCANNER',
      lido_em: iso,
    })),
  };
  const r = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
    metodo: 'POST', token: tokenAuditor, corpo,
  });
  // 207 é a resposta normal do lote (aceitos/duplicados/rejeitados/não
  // encontrados relatados item a item) — só falha o teste se algo foi
  // rejeitado ou não encontrado, não pelo código HTTP em si.
  assert.ok([200, 207].includes(r.status), JSON.stringify(r.dados));
  assert.deepEqual(r.dados.rejeitados, [], JSON.stringify(r.dados));
  assert.deepEqual(r.dados.nao_encontrados, [], JSON.stringify(r.dados));
}

/**
 * Uma auditoria "apurada" só para dar histórico de `total_skus` à mediana da
 * loja (Fase 9, complexidade — nunca um número fixo no código, sempre
 * comparado ao histórico real da própria loja). Inserção direta em
 * `auditorias`/`auditoria_indicadores`, não pelo fluxo HTTP completo: a
 * fixture principal já deixa a loja com uma auditoria aberta (índice
 * `auditorias_uma_aberta_por_loja`), então `status: 'FINALIZADA'` desde a
 * criação é o que evita o conflito, no mesmo espírito da inserção direta que
 * a suíte de "qualidade" já faz mais acima — o que se testa é a LEITURA
 * agregada, não o fluxo de encerramento em si.
 */
async function criarAuditoriaApuradaComSkus(lojaId, totalSkus) {
  const { rows } = await query(
    `INSERT INTO auditorias (numero, loja_id, status, data_prevista)
     VALUES ('REF-' || nextval('auditoria_numero_seq')::text, $1, 'FINALIZADA', CURRENT_DATE)
     RETURNING id`,
    [lojaId],
  );
  const auditoriaId = rows[0].id;
  criados.auditorias.push(auditoriaId);
  await query(
    'INSERT INTO auditoria_indicadores (auditoria_id, total_skus) VALUES ($1, $2)',
    [auditoriaId, totalSkus],
  );
  return auditoriaId;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  tokenAdmin = await entrar(admin.email);

  const regionalPadrao = await criarRegional();
  regionalPadraoId = regionalPadrao.id;

  const codigoMarca = `MDP${randomUUID().slice(0, 5).toUpperCase()}`;
  const marcaPadrao = await req('/marcas', {
    metodo: 'POST', token: tokenAdmin,
    corpo: { codigo: codigoMarca, nome: `Marca ${codigoMarca}` },
  });
  marcaPadraoId = marcaPadrao.dados.id;
  criados.marcas.push(marcaPadraoId);
});

after(async () => {
  if (criados.regionais.length) {
    // `regionais.created_by`/`updated_by` apontam pro admin de teste, que
    // está em `criados.usuarios` — sem isso, apagar o admin antes da
    // regional trava na FK. As lojas que apontam pra ela (`regional_id`)
    // já saem dentro de `limparMassaDeTeste`, então a regional em si só
    // pode ser apagada DEPOIS dela.
    await query(
      'UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])',
      [criados.regionais],
    );
  }
  if (criados.marcas.length) {
    // Mesmo motivo das regionais acima: `marcas.created_by`/`updated_by`
    // apontam pro admin de teste — precisa ser limpo ANTES de
    // `limparMassaDeTeste` apagar os usuários, senão a FK trava.
    await query(
      'UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])',
      [criados.marcas],
    );
  }
  await limparMassaDeTeste({
    usuarios: criados.usuarios, lojas: criados.lojas,
    produtos: criados.produtos, auditorias: criados.auditorias,
  });
  if (criados.regionais.length) {
    await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [criados.regionais]);
  }
  if (criados.marcas.length) {
    await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [criados.marcas]);
  }
  servidor?.close();
  await pool.end();
});

describe('segurança (seção 33)', () => {
  it('exige autenticação', async () => {
    const { status } = await req('/desempenho/meu');
    assert.equal(status, 401);
  });

  it('exige a permissão desempenho.visualizar, exclusiva do AUDITOR', async () => {
    // "Meu Desempenho" mostra a jornada de quem CONDUZ a contagem (RN-07) —
    // nenhum outro perfil conduz, então nenhum outro tem `desempenho.visualizar`,
    // nem o ADMIN (única exceção dele a `TODAS_PERMISSOES`, ver `constants.js`).
    for (const perfil of [
      PERFIS.ADMIN, PERFIS.GESTOR_AUDITORIA, PERFIS.GESTOR_LOJA, PERFIS.DIRETORIA,
    ]) {
      const usuario = await criarUsuario(perfil);
      const token = await entrar(usuario.email);
      const { status } = await req('/desempenho/meu', { token });
      assert.equal(status, 403, `perfil ${perfil} não deveria acessar /desempenho/meu`);
    }
  });

  it('ignora qualquer tentativa de informar outro auditor pela query string', async () => {
    const fixture = await criarAuditoriaEmContagem();
    await bipar(fixture, [new Date().toISOString()]);

    // O schema nem declara `auditor_id` — um valor de outro usuário aqui não
    // pode mudar QUEM é lido; o service usa exclusivamente `principal.sub`.
    const comParametroEstranho = await req(
      `/desempenho/meu?periodo=ano&auditor_id=999999`,
      { token: fixture.tokenAuditor },
    );
    const semParametro = await req('/desempenho/meu?periodo=ano', { token: fixture.tokenAuditor });

    assert.equal(comParametroEstranho.status, 200);
    assert.deepEqual(comParametroEstranho.dados.resumo, semParametro.dados.resumo);
  });
});

describe('sem atividade', () => {
  it('devolve zero em vez de erro para quem nunca participou de uma auditoria', async () => {
    const auditor = await criarUsuario(PERFIS.AUDITOR);
    const token = await entrar(auditor.email);
    const { status, dados } = await req('/desempenho/meu?periodo=ano', { token });
    assert.equal(status, 200);
    assert.equal(dados.resumo.auditorias.total, 0);
    assert.equal(dados.resumo.tempo.medio_ativo_seg, null);
  });
});

/**
 * Home do perfil AUDITOR (`/desempenho/meu/home`) — 8 KPIs sem gráfico,
 * próximas auditorias e resumo do acesso. Mesmo guard duplo de `/meu`
 * (reaproveitado literalmente na rota), então a segurança em si já está
 * coberta pelos testes acima; aqui o que se verifica é o mapeamento dos 8
 * campos e os três estados vazios honestos (seção 53 do pedido de
 * implementação do perfil Auditor: nunca "0%"/"0s" quando não há base).
 */
describe('home do Auditor (/desempenho/meu/home)', () => {
  it('exige o mesmo guard de /meu — 403 para quem não é AUDITOR', async () => {
    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    const token = await entrar(gestor.email);
    const { status } = await req('/desempenho/meu/home', { token });
    assert.equal(status, 403);
  });

  it('sem auditoria no período: KPIs de base ficam null, nunca 0% ou 0s', async () => {
    const auditor = await criarUsuario(PERFIS.AUDITOR);
    const token = await entrar(auditor.email);
    const { status, dados } = await req('/desempenho/meu/home?periodo=ano', { token });
    assert.equal(status, 200);
    assert.equal(dados.kpis.auditorias_periodo, 0);
    assert.equal(dados.kpis.conformidade_pct, null);
    assert.equal(dados.kpis.auditorias_no_prazo_pct, null);
    assert.equal(dados.kpis.tempo_medio_seg, null);
    assert.equal(dados.kpis.produtividade_diaria, null);
    assert.equal(dados.kpis.divergencias_encontradas, null);
    assert.deepEqual(dados.proximas_auditorias, []);
    assert.equal(dados.acesso.perfil, 'AUDITOR');
  });

  it('com jornada real: conta auditorias, tempo médio e produtividade diária a partir dos scans', async () => {
    const fixture = await criarAuditoriaEmContagem();
    const t0 = new Date();
    const t1 = new Date(t0.getTime() + 4 * 60 * 1000);
    await bipar(fixture, [t0.toISOString()]);
    await bipar(fixture, [t1.toISOString()]);

    const { status, dados } = await req('/desempenho/meu/home?periodo=ano', { token: fixture.tokenAuditor });
    assert.equal(status, 200);
    assert.equal(dados.kpis.auditorias_periodo, 1);
    assert.equal(dados.kpis.em_andamento, 1);
    assert.equal(dados.kpis.concluidas, 0);
    assert.equal(dados.kpis.tempo_medio_seg, 4 * 60);
    // Um único dia de atividade: produtividade diária = itens avaliados do dia.
    assert.equal(dados.kpis.produtividade_diaria, 1);
  });

  it('nunca aceita auditor_id pela query — mesma garantia anti-IDOR de /meu', async () => {
    const fixture = await criarAuditoriaEmContagem();
    await bipar(fixture, [new Date().toISOString()]);

    const comParametroEstranho = await req(
      '/desempenho/meu/home?periodo=ano&auditor_id=999999',
      { token: fixture.tokenAuditor },
    );
    const semParametro = await req('/desempenho/meu/home?periodo=ano', { token: fixture.tokenAuditor });
    assert.equal(comParametroEstranho.status, 200);
    assert.deepEqual(comParametroEstranho.dados.kpis, semParametro.dados.kpis);
  });
});

describe('jornada real, calculada a partir de scans de verdade', () => {
  it('duas leituras separadas por um vão curto viram tempo ativo', async () => {
    const fixture = await criarAuditoriaEmContagem();
    const t0 = new Date();
    const t1 = new Date(t0.getTime() + 4 * 60 * 1000); // 4 minutos depois

    await bipar(fixture, [t0.toISOString()]);
    await bipar(fixture, [t1.toISOString()]);

    const { status, dados } = await req('/desempenho/meu?periodo=ano', { token: fixture.tokenAuditor });
    assert.equal(status, 200);
    assert.equal(dados.resumo.auditorias.total, 1);
    assert.equal(dados.resumo.auditorias.em_andamento, 1);
    assert.equal(dados.resumo.produtividade.scans, 2);
    // Dentro da janela padrão de 10 minutos: os 4 minutos de vão são ativo.
    assert.equal(dados.resumo.tempo.medio_ativo_seg, 4 * 60);
    assert.equal(dados.resumo.tempo.medio_inativo_seg, 0);
  });

  // Um vão de 45 minutos virando inatividade é o cenário mais importante do
  // módulo, mas simulá-lo aqui exigiria ou um `lido_em` no futuro (o que
  // `instanteConfiavel` corrige de propósito — seção 37 — colapsando o vão)
  // ou um `lido_em` bem no passado (rejeitado porque a auditoria acabou de
  // iniciar, ficando antes de `iniciada_em` menos a tolerância). Os dois
  // caminhos testariam o clamp de relógio, não a janela de inatividade.
  // `calcularJornada` já cobre exatamente este caso, isolado, em
  // test/unit/calculo/jornada.test.js — sem depender de relógio de verdade.

  it('um auditor nunca vê a jornada de outro', async () => {
    const a = await criarAuditoriaEmContagem();
    const b = await criarAuditoriaEmContagem();

    await bipar(a, [new Date().toISOString(), new Date(Date.now() + 60_000).toISOString()]);
    await bipar(b, [
      new Date().toISOString(),
      new Date(Date.now() + 90 * 60 * 1000).toISOString(),
      new Date(Date.now() + 91 * 60 * 1000).toISOString(),
    ]);

    const respA = await req('/desempenho/meu?periodo=ano', { token: a.tokenAuditor });
    const respB = await req('/desempenho/meu?periodo=ano', { token: b.tokenAuditor });

    assert.equal(respA.dados.resumo.auditorias.total, 1);
    assert.equal(respB.dados.resumo.auditorias.total, 1);
    assert.equal(respA.dados.resumo.produtividade.scans, 2);
    assert.equal(respB.dados.resumo.produtividade.scans, 3);
  });

  it('nada fica pendente hoje — Fase 9 fechou o último gap (seção 53)', async () => {
    const fixture = await criarAuditoriaEmContagem();
    await bipar(fixture, [new Date().toISOString()]);
    const { dados } = await req('/desempenho/meu?periodo=ano', { token: fixture.tokenAuditor });
    // `pendente` continua existindo na resposta (honestidade, seção 53) —
    // hoje vazio porque complexidade (Fase 9) e replay (Fase 8) já são reais.
    assert.deepEqual(dados.pendente, []);
    // Sem meta definida e sem feedback registrado, as duas seções vêm vazias
    // — não `null`, não erro.
    assert.deepEqual(dados.metas, []);
    assert.deepEqual(dados.feedbacks, []);
  });

  it('um AUDITOR sem evidencia.enviar mostra zero evidências, não erro (RN-07)', async () => {
    const fixture = await criarAuditoriaEmContagem();
    await bipar(fixture, [new Date().toISOString()]);
    const { status, dados } = await req('/desempenho/meu?periodo=ano', { token: fixture.tokenAuditor });
    assert.equal(status, 200);
    assert.equal(dados.resumo.evidencias.enviadas, 0);
    assert.equal(dados.resumo.evidencias.taxa_aprovacao, null);
    assert.equal(dados.resumo.revisoes.reaberturas, 0);
  });
});

describe('qualidade, evidências e revisões (seções 16-19) — dados reais de quem TEM a permissão', () => {
  // Construir isto pelo fluxo HTTP completo (divergência → justificativa →
  // evidência → aprovação → reabertura) exigiria fechar a auditoria inteira
  // várias vezes. As linhas abaixo são inserção direta, do mesmo jeito que
  // `contagem.test.js` insere scans avulsos para testar casos de borda — o
  // que se está verificando aqui é a LEITURA agregada, não o fluxo de
  // tratativa em si (que já tem sua própria suíte em `tratativa.test.js`).
  it('agrega evidência aprovada, revisão e reabertura reais de um gestor', async () => {
    const fixture = await criarAuditoriaEmContagem();

    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    // "Meu Desempenho" agora é exclusivo de quem TEM o perfil AUDITOR (não
    // mais qualquer um com `desempenho.visualizar`) — este gestor também
    // conta (bipa) na própria auditoria, então o vínculo duplo reflete o que
    // ele de fato faz aqui, não é só para destravar o teste.
    await query(
      `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
       SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
      [gestor.id, PERFIS.AUDITOR],
    );
    await req(`/auditorias/${fixture.auditoriaId}/participantes`, {
      metodo: 'POST', token: tokenAdmin,
      corpo: { usuario_id: gestor.id, papel: 'GESTOR' },
    });
    const tokenGestor = await entrar(gestor.email);
    // O próprio gestor bipa também, para a auditoria contar como
    // participação dele no período (a jornada e a qualidade são lidas juntas).
    await bipar({ ...fixture, tokenAuditor: tokenGestor }, [new Date().toISOString()]);

    const produto = await query(
      'SELECT id FROM produtos WHERE codigo_produto = $1', [fixture.codigoProduto],
    );
    const produtoId = produto.rows[0].id;
    const motivo = await query('SELECT id FROM motivos_divergencia LIMIT 1');
    const motivoId = motivo.rows[0].id;

    const item = await query(
      `INSERT INTO auditoria_itens_resultado (auditoria_id, produto_id, classificacao)
       VALUES ($1, $2, 'FALTA') RETURNING id`,
      [fixture.auditoriaId, produtoId],
    );
    const justificativa = await query(
      `INSERT INTO auditoria_justificativas
         (item_resultado_id, motivo_id, observacao, usuario_id, status, avaliada_por, avaliada_em, parecer)
       VALUES ($1, $2, 'Observação de teste com tamanho suficiente', $3, 'APROVADA', $3, now(), 'Conforme')
       RETURNING id`,
      [item.rows[0].id, motivoId, gestor.id],
    );
    await query(
      `INSERT INTO auditoria_evidencias
         (auditoria_id, escopo, item_resultado_id, justificativa_id, arquivo_nome, arquivo_path,
          mime_type, tamanho_bytes, hash_sha256, enviado_por)
       VALUES ($1, 'JUSTIFICATIVA', $2, $3, 'foto.jpg', '/tmp/foto.jpg', 'image/jpeg', 1024,
               repeat('a', 64), $4)`,
      [fixture.auditoriaId, item.rows[0].id, justificativa.rows[0].id, gestor.id],
    );
    await query(
      `INSERT INTO auditoria_aprovacoes (auditoria_id, etapa, ordem, usuario_id, decisao, observacao)
       VALUES ($1, 'ANALISE', 1, $2, 'DEVOLVIDA', 'Faltou evidência na primeira rodada')`,
      [fixture.auditoriaId, gestor.id],
    );
    await query(
      `INSERT INTO auditoria_reaberturas
         (auditoria_id, motivo, autorizado_por, status_anterior, resultado_congelado)
       VALUES ($1, 'Reabertura de teste com motivo detalhado o suficiente', $2, 'FINALIZADA', '{}'::jsonb)`,
      [fixture.auditoriaId, gestor.id],
    );

    const { status, dados } = await req('/desempenho/meu?periodo=ano', { token: tokenGestor });
    assert.equal(status, 200);

    assert.equal(dados.resumo.evidencias.enviadas, 1);
    assert.equal(dados.resumo.evidencias.avaliadas, 1);
    assert.equal(dados.resumo.evidencias.aprovadas, 1);
    assert.equal(dados.resumo.evidencias.taxa_aprovacao, 1);

    assert.equal(dados.resumo.revisoes.auditorias_avaliadas, 1);
    assert.equal(dados.resumo.revisoes.com_revisao, 1);
    assert.equal(dados.resumo.revisoes.devolvidas, 1);
    assert.equal(dados.resumo.revisoes.reaberturas, 1);
    assert.equal(dados.resumo.revisoes.taxa_aprovacao_inicial, 0);

    // Qualidade combina acuracidade de SKU (ainda sem indicador, auditoria não
    // finalizada) com a taxa de aprovação inicial (0, por causa da devolução).
    assert.equal(dados.resumo.qualidade, 0);

    const insightRevisao = dados.insights.some((i) => i.texto.includes('devolvidas ou reprovadas'));
    assert.ok(insightRevisao, JSON.stringify(dados.insights));
  });
});

describe('metas e feedback (seções 24 e 26)', () => {
  it('só quem tem desempenho.meta_gerenciar define meta — o auditor não define a própria', async () => {
    const auditor = await criarUsuario(PERFIS.AUDITOR);
    const tokenAuditor = await entrar(auditor.email);

    const negado = await req('/desempenho/metas', {
      metodo: 'POST', token: tokenAuditor,
      corpo: { usuario_id: auditor.id, metrica: 'AUDITORIAS_CONCLUIDAS', alvo: 20 },
    });
    assert.equal(negado.status, 403);
  });

  it('gestor define meta, e ela aparece com progresso no resumo do auditor', async () => {
    const fixture = await criarAuditoriaEmContagem();
    await bipar(fixture, [new Date().toISOString()]);

    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    const tokenGestor = await entrar(gestor.email);

    const criada = await req('/desempenho/metas', {
      metodo: 'POST', token: tokenGestor,
      corpo: {
        usuario_id: fixture.auditorId, metrica: 'AUDITORIAS_CONCLUIDAS',
        alvo: 1, periodo: 'MENSAL',
      },
    });
    assert.equal(criada.status, 201, JSON.stringify(criada.dados));

    const { dados } = await req('/desempenho/meu?periodo=ano', { token: fixture.tokenAuditor });
    assert.equal(dados.metas.length, 1);
    assert.equal(dados.metas[0].metrica, 'AUDITORIAS_CONCLUIDAS');
    assert.equal(dados.metas[0].valor_real, 0); // a auditoria da fixture está EM_CONTAGEM, não concluída
    assert.equal(dados.metas[0].atingida, false);
  });

  it('definir a mesma métrica de novo encerra a meta anterior, não duplica', async () => {
    const auditor = await criarUsuario(PERFIS.AUDITOR);
    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    const tokenGestor = await entrar(gestor.email);

    await req('/desempenho/metas', {
      metodo: 'POST', token: tokenGestor,
      corpo: { usuario_id: auditor.id, metrica: 'QUALIDADE', alvo: 80 },
    });
    await req('/desempenho/metas', {
      metodo: 'POST', token: tokenGestor,
      corpo: { usuario_id: auditor.id, metrica: 'QUALIDADE', alvo: 90 },
    });

    const { rows } = await query(
      `SELECT alvo, vigencia_fim FROM auditor_metas
        WHERE usuario_id = $1 AND metrica = 'QUALIDADE' ORDER BY created_at`,
      [auditor.id],
    );
    assert.equal(rows.length, 2);
    assert.ok(rows[0].vigencia_fim !== null, 'a meta antiga deveria estar encerrada');
    assert.equal(rows[1].vigencia_fim, null);
    assert.equal(Number(rows[1].alvo), 90);
  });

  it('só quem tem desempenho.feedback_registrar registra feedback', async () => {
    const auditorA = await criarUsuario(PERFIS.AUDITOR);
    const auditorB = await criarUsuario(PERFIS.AUDITOR);
    const tokenA = await entrar(auditorA.email);

    const negado = await req('/desempenho/feedback', {
      metodo: 'POST', token: tokenA,
      corpo: { auditor_id: auditorB.id, tipo: 'GERAL', conteudo: 'Bom trabalho na última auditoria.' },
    });
    assert.equal(negado.status, 403);
  });

  it('gestor não registra feedback para si mesmo', async () => {
    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    const tokenGestor = await entrar(gestor.email);

    const { status, dados } = await req('/desempenho/feedback', {
      metodo: 'POST', token: tokenGestor,
      corpo: { auditor_id: gestor.id, tipo: 'GERAL', conteudo: 'Não deveria funcionar.' },
    });
    assert.equal(status, 422);
    assert.equal(dados.error.codigo, 'FEEDBACK_AUTOR_INVALIDO');
  });

  it('feedback registrado pelo gestor aparece na leitura do próprio auditor, e só na dele', async () => {
    const auditorAlvo = await criarUsuario(PERFIS.AUDITOR);
    const outroAuditor = await criarUsuario(PERFIS.AUDITOR);
    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    const tokenGestor = await entrar(gestor.email);
    const tokenAlvo = await entrar(auditorAlvo.email);
    const tokenOutro = await entrar(outroAuditor.email);

    const criado = await req('/desempenho/feedback', {
      metodo: 'POST', token: tokenGestor,
      corpo: {
        auditor_id: auditorAlvo.id, tipo: 'RECONHECIMENTO',
        conteudo: 'Excelente atenção às evidências fotográficas.',
      },
    });
    assert.equal(criado.status, 201);

    const doAlvo = await req('/desempenho/meu?periodo=ano', { token: tokenAlvo });
    assert.equal(doAlvo.dados.feedbacks.length, 1);
    assert.equal(doAlvo.dados.feedbacks[0].tipo, 'RECONHECIMENTO');
    assert.equal(doAlvo.dados.feedbacks[0].gestor_nome, 'Desempenho GESTOR_AUDITORIA');

    const doOutro = await req('/desempenho/meu?periodo=ano', { token: tokenOutro });
    assert.deepEqual(doOutro.dados.feedbacks, []);
  });
});

describe('dashboard do gestor — equipe e perfil individual (seções 29, 31, 32)', () => {
  it('exige desempenho.equipe_visualizar', async () => {
    const auditor = await criarUsuario(PERFIS.AUDITOR);
    const token = await entrar(auditor.email);
    const equipe = await req('/desempenho/equipe?periodo=ano', { token });
    assert.equal(equipe.status, 403);
  });

  it('gestor da auditoria vê o auditor que escalou, com ranking calculado', async () => {
    const fixture = await criarAuditoriaEmContagem();
    await bipar(fixture, [new Date().toISOString()]);

    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA); // GLOBAL por padrão
    await tornarGestorDa(fixture.auditoriaId, gestor.id);
    const tokenGestor = await entrar(gestor.email);

    const { status, dados } = await req('/desempenho/equipe?periodo=ano', { token: tokenGestor });
    assert.equal(status, 200);

    const linha = dados.auditores.find((a) => a.usuario_id === Number(fixture.auditorId));
    assert.ok(linha, 'o auditor da fixture deveria aparecer na equipe');
    assert.equal(linha.resumo.produtividade.scans, 1);
    assert.ok(dados.agregados.total_auditores >= 1);
  });

  it('gestor que NÃO é o gestor da auditoria não tem o auditor na equipe, mesmo com alcance global', async () => {
    const fixture = await criarAuditoriaEmContagem();
    await bipar(fixture, [new Date().toISOString()]);

    const outroGestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA); // GLOBAL, mas não escalou ninguém
    const token = await entrar(outroGestor.email);

    const { status, dados } = await req('/desempenho/equipe?periodo=ano', { token });
    assert.equal(status, 200);
    assert.equal(dados.auditores.find((a) => a.usuario_id === Number(fixture.auditorId)), undefined);

    const perfil = await req(`/desempenho/equipe/${fixture.auditorId}?periodo=ano`, { token });
    assert.equal(perfil.status, 404);
  });

  it('RN-35: gestor preso a OUTRA loja não vê este auditor na equipe', async () => {
    const fixture = await criarAuditoriaEmContagem();
    await bipar(fixture, [new Date().toISOString()]);

    // Uma segunda loja, sem relação nenhuma com a da fixture.
    const codigo = `DPX${randomUUID().slice(0, 5).toUpperCase()}`;
    const outraLoja = await req('/lojas', {
      metodo: 'POST', token: tokenAdmin,
      corpo: {
        codigo_loja: codigo, nome_loja: `Loja Fora ${codigo}`, estado: 'SP',
        lider_responsavel: 'Responsável Teste',
        cidade: 'São Paulo', cnpj: cnpjTeste(codigo), marca_id: marcaPadraoId, regional_id: regionalPadraoId,
      },
    });
    criados.lojas.push(outraLoja.dados.id);

    const gestorDeFora = await criarUsuario(PERFIS.GESTOR_AUDITORIA, {
      escopoTipo: 'LOJA', escopoId: outraLoja.dados.id,
    });
    const tokenGestorFora = await entrar(gestorDeFora.email);

    const { dados } = await req('/desempenho/equipe?periodo=ano', { token: tokenGestorFora });
    const linha = dados.auditores.find((a) => a.usuario_id === Number(fixture.auditorId));
    assert.equal(linha, undefined);
  });

  it('perfil individual: 404 (não 403) para auditor fora do escopo do gestor', async () => {
    const fixture = await criarAuditoriaEmContagem();

    const codigo = `DPY${randomUUID().slice(0, 5).toUpperCase()}`;
    const outraLoja = await req('/lojas', {
      metodo: 'POST', token: tokenAdmin,
      corpo: {
        codigo_loja: codigo, nome_loja: `Loja Fora ${codigo}`, estado: 'SP',
        lider_responsavel: 'Responsável Teste',
        cidade: 'São Paulo', cnpj: cnpjTeste(codigo), marca_id: marcaPadraoId, regional_id: regionalPadraoId,
      },
    });
    criados.lojas.push(outraLoja.dados.id);

    const gestorDeFora = await criarUsuario(PERFIS.GESTOR_AUDITORIA, {
      escopoTipo: 'LOJA', escopoId: outraLoja.dados.id,
    });
    const tokenGestorFora = await entrar(gestorDeFora.email);

    const { status, dados } = await req(
      `/desempenho/equipe/${fixture.auditorId}?periodo=ano`,
      { token: tokenGestorFora },
    );
    assert.equal(status, 404);
    assert.equal(dados.error.codigo, 'NAO_ENCONTRADO');
  });

  it('perfil individual: gestor da loja certa vê exatamente o resumo do auditor', async () => {
    const fixture = await criarAuditoriaEmContagem();
    await bipar(fixture, [new Date().toISOString()]);

    const gestorDaLoja = await criarUsuario(PERFIS.GESTOR_AUDITORIA, {
      escopoTipo: 'LOJA', escopoId: fixture.lojaId,
    });
    await tornarGestorDa(fixture.auditoriaId, gestorDaLoja.id);
    const tokenGestorDaLoja = await entrar(gestorDaLoja.email);

    const doGestor = await req(
      `/desempenho/equipe/${fixture.auditorId}?periodo=ano`,
      { token: tokenGestorDaLoja },
    );
    assert.equal(doGestor.status, 200);

    const doProprio = await req('/desempenho/meu?periodo=ano', { token: fixture.tokenAuditor });

    // Mesmo núcleo de cálculo — o gestor vê exatamente o que o auditor veria
    // de si mesmo, nunca uma segunda fórmula.
    assert.deepEqual(doGestor.dados.resumo, doProprio.dados.resumo);
  });

  it('ADMIN (escopo global) alcança qualquer auditor, mesmo sem vínculo de loja', async () => {
    const fixture = await criarAuditoriaEmContagem();
    const { status } = await req(
      `/desempenho/equipe/${fixture.auditorId}?periodo=ano`,
      { token: tokenAdmin },
    );
    assert.equal(status, 200);
  });
});

describe('timeline da auditoria (seções 11 e 12)', () => {
  it('RN-07: o auditor não vê a própria timeline durante a contagem cega', async () => {
    const fixture = await criarAuditoriaEmContagem();
    const { status } = await req(
      `/auditorias/${fixture.auditoriaId}/jornada/timeline`,
      { token: fixture.tokenAuditor },
    );
    assert.equal(status, 403);
  });

  it('quem pode ler o resultado vê os eventos reais, em ordem cronológica', async () => {
    const fixture = await criarAuditoriaEmContagem();
    const t0 = new Date();
    const t1 = new Date(t0.getTime() + 60_000);
    await bipar(fixture, [t0.toISOString()]);
    await bipar(fixture, [t1.toISOString()]);

    const { status, dados } = await req(
      `/auditorias/${fixture.auditoriaId}/jornada/timeline`,
      { token: tokenAdmin },
    );
    assert.equal(status, 200);
    assert.ok(dados.eventos.length >= 2, 'deveria ter ao menos os 2 scans');

    const instantes = dados.eventos.map((e) => new Date(e.instante).getTime());
    const ordenado = [...instantes].sort((a, b) => a - b);
    assert.deepEqual(instantes, ordenado, 'a timeline precisa vir em ordem cronológica');

    const scans = dados.eventos.filter((e) => e.tipo === 'SCAN');
    assert.equal(scans.length, 2);
    assert.equal(scans[0].rotulo, 'Leu um produto');
    assert.equal(scans[0].usuario_id, Number(fixture.auditorId));
    assert.ok(scans[0].usuario_nome, 'deveria vir com o nome do auditor, não só o id');
  });

  it('inclui a transição inicial de status, traduzida para português', async () => {
    const fixture = await criarAuditoriaEmContagem();
    await bipar(fixture, [new Date().toISOString()]);

    const { dados } = await req(
      `/auditorias/${fixture.auditoriaId}/jornada/timeline`,
      { token: tokenAdmin },
    );
    const transicoes = dados.eventos.filter((e) => e.tipo === 'STATUS_ALTERADO');
    const transicao = transicoes.find((e) => e.rotulo.includes('Em contagem'));
    assert.ok(transicao, `deveria ter a transição para "Em contagem" entre: ${transicoes.map((t) => t.rotulo)}`);
    assert.match(transicao.rotulo, /"Em contagem"/);
  });

  it('404 (não 403) para auditoria fora do escopo', async () => {
    const fixture = await criarAuditoriaEmContagem();

    const codigo = `DPZ${randomUUID().slice(0, 5).toUpperCase()}`;
    const outraLoja = await req('/lojas', {
      metodo: 'POST', token: tokenAdmin,
      corpo: {
        codigo_loja: codigo, nome_loja: `Loja Fora ${codigo}`, estado: 'SP',
        lider_responsavel: 'Responsável Teste',
        cidade: 'São Paulo', cnpj: cnpjTeste(codigo), marca_id: marcaPadraoId, regional_id: regionalPadraoId,
      },
    });
    criados.lojas.push(outraLoja.dados.id);

    const gestorDeFora = await criarUsuario(PERFIS.GESTOR_AUDITORIA, {
      escopoTipo: 'LOJA', escopoId: outraLoja.dados.id,
    });
    const tokenGestorDeFora = await entrar(gestorDeFora.email);

    const { status } = await req(
      `/auditorias/${fixture.auditoriaId}/jornada/timeline`,
      { token: tokenGestorDeFora },
    );
    assert.equal(status, 404);
  });
});

describe('complexidade da auditoria (Fase 9)', () => {
  it('classifica pela mediana histórica da MESMA loja — nunca por um número fixo', async () => {
    const fixture = await criarAuditoriaEmContagem();
    // Dois scans com vão entre eles — um só daria `segundos_ativo: 0` (sem
    // intervalo pra medir) e a linha ficaria fora de `produtividade_por_nivel`
    // mesmo classificada, o mesmo caso já coberto no teste unitário.
    const t0 = new Date();
    const t1 = new Date(t0.getTime() + 60_000);
    await bipar(fixture, [t0.toISOString(), t1.toISOString()]);

    await criarAuditoriaApuradaComSkus(fixture.lojaId, 50);
    await criarAuditoriaApuradaComSkus(fixture.lojaId, 100);
    await query(
      'INSERT INTO auditoria_indicadores (auditoria_id, total_skus) VALUES ($1, 500)',
      [fixture.auditoriaId],
    );

    const { status, dados } = await req('/desempenho/meu?periodo=ano', { token: fixture.tokenAuditor });
    assert.equal(status, 200);
    assert.equal(dados.resumo.complexidade.classificadas, 1);
    // Mediana das três auditorias da loja é 100; 500 é 5x a mediana — ALTA.
    assert.equal(dados.resumo.complexidade.nivel_medio, 'ALTA');
    assert.deepEqual(dados.resumo.complexidade.produtividade_por_nivel, [{
      nivel: 'ALTA',
      auditorias: 1,
      itens_por_hora: dados.resumo.produtividade.itens_por_hora,
    }]);

    // Só um nível classificado nesta suíte — o insight de "varia por
    // complexidade" exige pelo menos dois, então não deveria aparecer aqui.
    assert.ok(!dados.insights.some((i) => i.texto.includes('varia conforme a complexidade')));
  });

  it('sem histórico suficiente na loja (menos de 3 auditorias apuradas), não classifica', async () => {
    const fixture = await criarAuditoriaEmContagem();
    await bipar(fixture, [new Date().toISOString()]);

    await criarAuditoriaApuradaComSkus(fixture.lojaId, 50); // só 1 de referência + a própria = 2, abaixo do mínimo
    await query(
      'INSERT INTO auditoria_indicadores (auditoria_id, total_skus) VALUES ($1, 500)',
      [fixture.auditoriaId],
    );

    const { dados } = await req('/desempenho/meu?periodo=ano', { token: fixture.tokenAuditor });
    assert.equal(dados.resumo.complexidade.classificadas, 0);
    assert.equal(dados.resumo.complexidade.nivel_medio, null);
  });

  it('gestor da loja certa vê exatamente a mesma leitura de complexidade que o auditor', async () => {
    const fixture = await criarAuditoriaEmContagem();
    await bipar(fixture, [new Date().toISOString()]);

    await criarAuditoriaApuradaComSkus(fixture.lojaId, 400);
    await criarAuditoriaApuradaComSkus(fixture.lojaId, 420);
    await query(
      'INSERT INTO auditoria_indicadores (auditoria_id, total_skus) VALUES ($1, 410)',
      [fixture.auditoriaId],
    );

    const gestorDaLoja = await criarUsuario(PERFIS.GESTOR_AUDITORIA, {
      escopoTipo: 'LOJA', escopoId: fixture.lojaId,
    });
    await tornarGestorDa(fixture.auditoriaId, gestorDaLoja.id);
    const tokenGestorDaLoja = await entrar(gestorDaLoja.email);

    const doGestor = await req(
      `/desempenho/equipe/${fixture.auditorId}?periodo=ano`,
      { token: tokenGestorDaLoja },
    );
    const doProprio = await req('/desempenho/meu?periodo=ano', { token: fixture.tokenAuditor });

    assert.equal(doGestor.status, 200);
    assert.equal(doProprio.dados.resumo.complexidade.nivel_medio, 'MEDIA');
    // Mesmo núcleo de cálculo — o gestor vê exatamente a mesma leitura de
    // complexidade que o auditor veria de si mesmo, nunca uma segunda fórmula.
    assert.deepEqual(doGestor.dados.resumo.complexidade, doProprio.dados.resumo.complexidade);
  });
});

describe('correção de hierarquia de acesso por perfil', () => {
  describe('AUDITOR — só "Meu Desempenho", nunca a equipe nem a organização', () => {
    it('bloqueado em /desempenho/equipe (a própria e a de outro id) e em /desempenho/organizacao', async () => {
      // Não precisa de uma auditoria de verdade — só de dois AUDITORes reais
      // (perfil/permissão é o que está sob teste aqui, não a jornada).
      const auditor = await criarUsuario(PERFIS.AUDITOR);
      const outroAuditor = await criarUsuario(PERFIS.AUDITOR);
      const token = await entrar(auditor.email);

      const equipe = await req('/desempenho/equipe?periodo=ano', { token });
      assert.equal(equipe.status, 403);

      // Mesmo trocando ?auditor_id ou o :id da URL por outra pessoa real.
      const outro = await req(`/desempenho/equipe/${outroAuditor.id}?periodo=ano`, { token });
      assert.equal(outro.status, 403);

      const organizacao = await req('/desempenho/organizacao/gestores', { token });
      assert.equal(organizacao.status, 403);
    });
  });

  describe('GESTOR_LOJA — só a equipe (Meu Desempenho é exclusivo do AUDITOR), escopo restrito à própria loja', () => {
    it('não vê "Meu Desempenho", mas vê a equipe, e só os auditores da própria loja', async () => {
      const daLoja = await criarAuditoriaEmContagem();
      await bipar(daLoja, [new Date().toISOString()]);
      const deOutraLoja = await criarAuditoriaEmContagem();

      const gestorLoja = await criarUsuario(PERFIS.GESTOR_LOJA, {
        escopoTipo: 'LOJA', escopoId: daLoja.lojaId,
      });
      const tokenGestorLoja = await entrar(gestorLoja.email);

      // Correção de hierarquia de acesso: "Meu Desempenho" mostra a jornada
      // de quem CONDUZ a contagem — o Gestor de Loja acompanha, não conta.
      const meu = await req('/desempenho/meu?periodo=ano', { token: tokenGestorLoja });
      assert.equal(meu.status, 403);

      const equipe = await req('/desempenho/equipe?periodo=ano', { token: tokenGestorLoja });
      assert.equal(equipe.status, 200);
      const idsNaEquipe = equipe.dados.auditores.map((a) => Number(a.usuario_id));
      assert.ok(idsNaEquipe.includes(Number(daLoja.auditorId)), 'auditor da própria loja deveria aparecer');
      assert.ok(!idsNaEquipe.includes(Number(deOutraLoja.auditorId)), 'auditor de outra loja não deveria aparecer');

      // Não liberar acesso global "automaticamente": mesmo sabendo o id
      // certo, um auditor de fora da loja continua fora do alcance — 404,
      // não 403 (mesmo critério de RN-35 já usado no resto do módulo).
      const foraDoEscopo = await req(
        `/desempenho/equipe/${deOutraLoja.auditorId}?periodo=ano`,
        { token: tokenGestorLoja },
      );
      assert.equal(foraDoEscopo.status, 404);
    });
  });

  describe('GESTOR_AUDITORIA e GESTOR_LOJA — sem acesso à navegação organizacional', () => {
    it('desempenho.organizacao_visualizar é exclusivo de DIRETORIA/ADMIN', async () => {
      const gestorAuditoria = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
      const gestorLoja = await criarUsuario(PERFIS.GESTOR_LOJA);

      const r1 = await req('/desempenho/organizacao/gestores', { token: await entrar(gestorAuditoria.email) });
      assert.equal(r1.status, 403);

      const r2 = await req('/desempenho/organizacao/gestores', { token: await entrar(gestorLoja.email) });
      assert.equal(r2.status, 403);
    });
  });

  describe('DIRETORIA — navegação Gestor → Equipe → Auditor', () => {
    it('lista o gestor real, a equipe dele (quem ele escalou) e o ranking bate com o do próprio gestor', async () => {
      const regional = await criarRegional();
      const fixture = await criarAuditoriaEmContagem({ regionalId: regional.id });
      await bipar(fixture, [new Date().toISOString()]);

      const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA, {
        escopoTipo: 'REGIONAL', escopoId: regional.id,
      });
      await tornarGestorDa(fixture.auditoriaId, gestor.id);
      const tokenGestor = await entrar(gestor.email);

      const diretor = await criarUsuario(PERFIS.DIRETORIA);
      const tokenDiretor = await entrar(diretor.email);

      const gestores = await req('/desempenho/organizacao/gestores', { token: tokenDiretor });
      assert.equal(gestores.status, 200);
      assert.ok(
        gestores.dados.gestores.some((g) => Number(g.id) === Number(gestor.id)),
        'o gestor de teste deveria aparecer na lista',
      );

      const equipes = await req(`/desempenho/organizacao/gestores/${gestor.id}/equipes`, { token: tokenDiretor });
      assert.equal(equipes.status, 200);
      assert.deepEqual(
        equipes.dados.equipes.map((e) => ({ tipo: e.tipo, id: Number(e.id), nome: e.nome })),
        [{ tipo: 'GESTOR', id: Number(gestor.id), nome: 'Equipe de Desempenho GESTOR_AUDITORIA' }],
      );

      // Mesma fórmula que o próprio gestor usaria para ver a própria
      // equipe — a Diretoria nunca calcula por uma segunda fórmula.
      const daDiretoria = await req(
        `/desempenho/organizacao/gestores/${gestor.id}/equipes/GESTOR/${gestor.id}?periodo=ano`,
        { token: tokenDiretor },
      );
      const doProprioGestor = await req('/desempenho/equipe?periodo=ano', { token: tokenGestor });
      assert.equal(daDiretoria.status, 200);
      assert.deepEqual(daDiretoria.dados, doProprioGestor.dados);

      // Último nível: clicar no auditor reaproveita a MESMA rota/página de
      // sempre (/desempenho/equipe/:auditorId) e o MESMO resumo que o
      // próprio auditor veria de si mesmo.
      const auditorPelaDiretoria = await req(
        `/desempenho/equipe/${fixture.auditorId}?periodo=ano`,
        { token: tokenDiretor },
      );
      const doProprioAuditor = await req('/desempenho/meu?periodo=ano', { token: fixture.tokenAuditor });
      assert.equal(auditorPelaDiretoria.status, 200);
      assert.deepEqual(auditorPelaDiretoria.dados.resumo, doProprioAuditor.dados.resumo);

      // A Diretoria chega a UMA pessoa só depois de navegar gestor →
      // equipe — a lista plana "Desempenho da Equipe" (todos os auditores
      // do escopo de uma vez, sem hierarquia) continua fora do alcance dela,
      // exatamente por não ter `desempenho.equipe_visualizar`.
      const listaPlana = await req('/desempenho/equipe?periodo=ano', { token: tokenDiretor });
      assert.equal(listaPlana.status, 403);
    });

    it('cada gestor tem a SUA equipe: dois gestores com o mesmo alcance não compartilham auditores', async () => {
      const fixture = await criarAuditoriaEmContagem();
      await bipar(fixture, [new Date().toISOString()]);
      const quemEscalou = await criarUsuario(PERFIS.GESTOR_AUDITORIA); // GLOBAL
      const outro = await criarUsuario(PERFIS.GESTOR_AUDITORIA); // GLOBAL também
      await tornarGestorDa(fixture.auditoriaId, quemEscalou.id);
      const tokenDiretor = await entrar((await criarUsuario(PERFIS.DIRETORIA)).email);

      const daEquipe = async (g) => (await req(
        `/desempenho/organizacao/gestores/${g.id}/equipes/GESTOR/${g.id}?periodo=ano`, { token: tokenDiretor },
      )).dados.auditores.map((a) => Number(a.usuario_id));
      assert.ok((await daEquipe(quemEscalou)).includes(Number(fixture.auditorId)));
      assert.ok(!(await daEquipe(outro)).includes(Number(fixture.auditorId)));

      // Os cartões também: a fila e os auditores contam só as auditorias do gestor.
      const { dados } = await req('/desempenho/organizacao/gestores?periodo=30d', { token: tokenDiretor });
      const cartao = (g) => dados.gestores.find((x) => Number(x.id) === Number(g.id)).metricas;
      assert.ok(cartao(quemEscalou).auditores >= 1);
      assert.ok(cartao(quemEscalou).em_andamento >= 1);
      assert.equal(cartao(outro).auditores, 0);
      assert.equal(cartao(outro).em_andamento, 0);
    });

    it('gestorId que não é GESTOR_AUDITORIA nenhum devolve 404, não 403 nem 200 vazio', async () => {
      const naoGestor = await criarUsuario(PERFIS.AUDITOR);
      const diretor = await criarUsuario(PERFIS.DIRETORIA);
      const tokenDiretor = await entrar(diretor.email);

      const { status } = await req(`/desempenho/organizacao/gestores/${naoGestor.id}/equipes`, { token: tokenDiretor });
      assert.equal(status, 404);
    });

    it('Diretoria com escopo REGIONAL não alcança gestor nem equipe de outra regional (404)', async () => {
      const regionalA = await criarRegional();
      const regionalB = await criarRegional();
      // Só o vínculo REGIONAL do gestor importa aqui (visibilidade), não uma
      // auditoria de verdade na regional B.
      const gestorB = await criarUsuario(PERFIS.GESTOR_AUDITORIA, {
        escopoTipo: 'REGIONAL', escopoId: regionalB.id,
      });

      const diretorDaRegionalA = await criarUsuario(PERFIS.DIRETORIA, {
        escopoTipo: 'REGIONAL', escopoId: regionalA.id,
      });
      const tokenDiretorA = await entrar(diretorDaRegionalA.email);

      const gestores = await req('/desempenho/organizacao/gestores', { token: tokenDiretorA });
      assert.ok(
        !gestores.dados.gestores.some((g) => Number(g.id) === Number(gestorB.id)),
        'gestor de outra regional não deveria aparecer',
      );

      const equipes = await req(`/desempenho/organizacao/gestores/${gestorB.id}/equipes`, { token: tokenDiretorA });
      assert.equal(equipes.status, 404);
    });
  });

  describe('ADMIN — alcança tudo, mesmo sem vínculo de escopo específico', () => {
    it('lista o gestor, abre a equipe e o auditor individual de qualquer regional', async () => {
      const regional = await criarRegional();
      const fixture = await criarAuditoriaEmContagem({ regionalId: regional.id });
      await bipar(fixture, [new Date().toISOString()]);
      const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA, {
        escopoTipo: 'REGIONAL', escopoId: regional.id,
      });
      await tornarGestorDa(fixture.auditoriaId, gestor.id);

      const gestores = await req('/desempenho/organizacao/gestores', { token: tokenAdmin });
      assert.ok(gestores.dados.gestores.some((g) => Number(g.id) === Number(gestor.id)));

      const equipe = await req(
        `/desempenho/organizacao/gestores/${gestor.id}/equipes/GESTOR/${gestor.id}?periodo=ano`,
        { token: tokenAdmin },
      );
      assert.equal(equipe.status, 200);

      const auditorView = await req(`/desempenho/equipe/${fixture.auditorId}?periodo=ano`, { token: tokenAdmin });
      assert.equal(auditorView.status, 200);
    });
  });
});

describe('aba Equipes — avaliação de pessoas (/desempenho/organizacao/pessoas)', () => {
  it('só Admin/Diretoria: Auditor e Gestor de Auditoria recebem 403', async () => {
    const auditor = await criarUsuario(PERFIS.AUDITOR);
    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA);

    assert.equal((await req('/desempenho/organizacao/pessoas', { token: await entrar(auditor.email) })).status, 403);
    assert.equal((await req('/desempenho/organizacao/pessoas', { token: await entrar(gestor.email) })).status, 403);
  });

  it('lista o auditor e o gestor; sem auditoria finalizada ficam em avaliação, sem nota', async () => {
    const regional = await criarRegional();
    const fixture = await criarAuditoriaEmContagem({ regionalId: regional.id });
    await bipar(fixture, [new Date().toISOString()]);
    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA, { escopoTipo: 'REGIONAL', escopoId: regional.id });
    await tornarGestorDa(fixture.auditoriaId, gestor.id);

    const diretor = await criarUsuario(PERFIS.DIRETORIA);
    const r = await req('/desempenho/organizacao/pessoas?periodo=ano', { token: await entrar(diretor.email) });
    assert.equal(r.status, 200);
    assert.equal(r.dados.minimo_auditorias, 1);
    assert.deepEqual(r.dados.selos.map((x) => x.chave), ['otimo', 'bom', 'regular', 'ruim']);

    const auditor = r.dados.pessoas.find((p) => p.perfil === 'AUDITOR' && Number(p.id) === Number(fixture.auditorId));
    assert.ok(auditor, 'o auditor da fixture deveria aparecer');
    const gestorLinha = r.dados.pessoas.find((p) => p.perfil === 'GESTOR_AUDITORIA' && Number(p.id) === Number(gestor.id));
    assert.ok(gestorLinha, 'o gestor da fixture deveria aparecer');

    for (const pessoa of [auditor, gestorLinha]) {
      assert.equal(pessoa.nota, null);
      assert.equal(pessoa.selo, null);
      assert.match(pessoa.motivo, /Nenhuma auditoria finalizada/);
      assert.equal(pessoa.criterios.length, 4);
      assert.equal(pessoa.historico.length, 6);
    }
    assert.equal(auditor.criterios.reduce((s, c) => s + c.peso, 0), 100);
    assert.equal(gestorLinha.criterios.reduce((s, c) => s + c.peso, 0), 100);
  });

  it('com 3+ auditorias há nota, selo, critérios com valor e evolução; a nota do gestor usa a da equipe', async () => {
    const regional = await criarRegional();
    const fixture = await criarAuditoriaEmContagem({ regionalId: regional.id });
    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA, { escopoTipo: 'REGIONAL', escopoId: regional.id });
    await tornarGestorDa(fixture.auditoriaId, gestor.id);

    // Duas auditorias já finalizadas, no prazo e com bom resultado, com o mesmo auditor e gestor.
    for (let i = 0; i < 2; i += 1) {
      // Já nasce FINALIZADA (o trigger de imutabilidade recusa UPDATE depois disso).
      const { rows } = await query(
        `INSERT INTO auditorias (numero, loja_id, status, data_prevista, iniciada_em, finalizada_em)
         VALUES ('REF-' || nextval('auditoria_numero_seq')::text, $1, 'FINALIZADA', CURRENT_DATE, now(), now())
         RETURNING id`,
        [fixture.lojaId],
      );
      const id = rows[0].id;
      criados.auditorias.push(id);
      await query(
        `INSERT INTO auditoria_indicadores (auditoria_id, total_skus, skus_conformes, skus_divergentes, acuracidade_sku, unidades_corretas, unidades_base)
         VALUES ($1, 100, 98, 2, 98, 980, 1000)`,
        [id],
      );
      await query(
        `INSERT INTO auditoria_participantes (auditoria_id, usuario_id, papel) VALUES ($1, $2, 'AUDITOR'), ($1, $3, 'GESTOR')`,
        [id, fixture.auditorId, gestor.id],
      );
    }

    const diretor = await criarUsuario(PERFIS.DIRETORIA);
    const r = await req('/desempenho/organizacao/pessoas?periodo=ano', { token: await entrar(diretor.email) });
    assert.equal(r.status, 200);

    const auditor = r.dados.pessoas.find((p) => p.perfil === 'AUDITOR' && Number(p.id) === Number(fixture.auditorId));
    assert.ok(auditor.auditorias >= 3, `auditorias: ${auditor.auditorias}`);
    assert.equal(typeof auditor.nota, 'number');
    assert.ok(['otimo', 'bom', 'regular', 'ruim'].includes(auditor.selo));
    assert.equal(auditor.regional, regional.nome);
    const acuracidade = auditor.criterios.find((c) => c.chave === 'acuracidade');
    assert.equal(acuracidade.valor_texto, '98,0%');
    assert.equal(acuracidade.nota, 93);
    assert.equal(auditor.historico.length, 6);
    assert.equal(auditor.historico[5], auditor.nota);

    const gestorLinha = r.dados.pessoas.find((p) => p.perfil === 'GESTOR_AUDITORIA' && Number(p.id) === Number(gestor.id));
    assert.equal(typeof gestorLinha.nota, 'number');
    const resultado = gestorLinha.criterios.find((c) => c.chave === 'resultado');
    assert.equal(resultado.valor_texto, '98,0%');
    const equipe = gestorLinha.criterios.find((c) => c.chave === 'equipe');
    assert.equal(equipe.valor_texto, `nota ${auditor.nota}`);
  });
});

describe('aba Equipes — página da pessoa (/desempenho/organizacao/pessoas/:id)', () => {
  it('traz os erros de contagem da pessoa (estorno, código não encontrado, ajuste) e só Admin/Diretoria enxergam', async () => {
    const regional = await criarRegional();
    const fixture = await criarAuditoriaEmContagem({ regionalId: regional.id });
    await bipar(fixture, [new Date().toISOString(), new Date().toISOString(), new Date().toISOString()]);

    // Um estorno, uma leitura sem produto e um ajuste de quantidade, todos do auditor da fixture.
    const { rows: [original] } = await query(
      `SELECT id, auditoria_id, contagem_id, area_id, produto_id, codigo_lido FROM auditoria_scans
        WHERE auditoria_id = $1 AND usuario_id = $2 ORDER BY id LIMIT 1`,
      [fixture.auditoriaId, fixture.auditorId],
    );
    await query(
      `INSERT INTO auditoria_scans (client_uuid, auditoria_id, contagem_id, area_id, produto_id, codigo_lido,
                                    tipo_entrada, quantidade, usuario_id, lido_em, status, estorna_scan_id, resolucao_motivo)
       VALUES ($1, $2, $3, $4, $5, $6, 'AJUSTE', -1, $7, now(), 'APLICADO', $8, 'bipou duas vezes')`,
      [randomUUID(), original.auditoria_id, original.contagem_id, original.area_id, original.produto_id,
        original.codigo_lido, fixture.auditorId, original.id],
    );
    await query(
      `INSERT INTO auditoria_scans (client_uuid, auditoria_id, contagem_id, area_id, produto_id, codigo_lido,
                                    tipo_entrada, quantidade, usuario_id, lido_em, status)
       VALUES ($1, $2, $3, $4, NULL, '0000000000000', 'SCANNER', 1, $5, now(), 'PRODUTO_NAO_ENCONTRADO')`,
      [randomUUID(), original.auditoria_id, original.contagem_id, original.area_id, fixture.auditorId],
    );
    await query(
      `INSERT INTO auditoria_ajustes_quantidade (auditoria_id, produto_id, quantidade_anterior, quantidade_nova, motivo, usuario_id)
       VALUES ($1, $2, 3, 5, 'recontagem', $3)`,
      [original.auditoria_id, original.produto_id, fixture.auditorId],
    );

    const diretor = await criarUsuario(PERFIS.DIRETORIA);
    const token = await entrar(diretor.email);
    const r = await req(`/desempenho/organizacao/pessoas/${fixture.auditorId}?periodo=ano`, { token });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.gestor, null);
    const { erros } = r.dados.auditor;
    assert.equal(erros.estornos.total, 1);
    assert.equal(erros.estornos.bips, 5);
    assert.equal(erros.nao_encontrados.total, 1);
    assert.equal(erros.nao_encontrados.pendentes, 1);
    assert.equal(erros.ajustes.total, 1);
    assert.equal(erros.ajustes.a_mais, 2);
    assert.equal(erros.ajustes.a_menos, 0);
    assert.equal(erros.lista.length, 3);
    assert.ok(erros.lista.every((l) => l.auditoria));
    assert.ok(erros.por_auditoria.some((a) => a.estornos === 1 && a.ajustes === 1));
    assert.ok(r.dados.auditor.desempenho.length >= 6);

    const soEstornos = await req(`/desempenho/organizacao/pessoas/${fixture.auditorId}/erros?periodo=ano&tipo=estorno`, { token });
    assert.equal(soEstornos.status, 200);
    assert.equal(soEstornos.dados.itens.length, 1);
    assert.match(soEstornos.dados.itens[0].detalhe, /bipou duas vezes/);

    const auditor = await criarUsuario(PERFIS.AUDITOR);
    assert.equal((await req(`/desempenho/organizacao/pessoas/${fixture.auditorId}`, { token: await entrar(auditor.email) })).status, 403);
    assert.equal((await req('/desempenho/organizacao/pessoas/999999999', { token })).status, 404);
  });
});

describe('aba Equipes — atividade de uma pessoa (/desempenho/organizacao/pessoas/:id/atividade)', () => {
  it('lista o que a pessoa criou, editou, excluiu e estornou, e só Admin/Diretoria enxergam', async () => {
    const auditor = await criarUsuario(PERFIS.AUDITOR);
    await query(
      `INSERT INTO audit_logs (usuario_id, usuario_nome, acao, entidade, entidade_id, valores_anteriores, valores_novos)
       VALUES ($1, 'Auditor Teste', 'EXCLUIR', 'auditoria_participantes', 1, '{"usuario":"Fulano","papel":"AUDITOR"}', NULL),
              ($1, 'Auditor Teste', 'ATUALIZAR', 'auditoria_areas', 2, '{"nome":"A"}', '{"nome":"B"}'),
              ($1, 'Auditor Teste', 'ESTORNAR', 'auditoria_scans', 3, NULL, NULL),
              ($1, 'Auditor Teste', 'LOGIN', 'usuarios', $1, NULL, NULL)`,
      [auditor.id],
    );

    const diretor = await criarUsuario(PERFIS.DIRETORIA);
    const r = await req(`/desempenho/organizacao/pessoas/${auditor.id}/atividade?periodo=30d`, { token: await entrar(diretor.email) });
    assert.equal(r.status, 200);
    assert.equal(r.dados.usuario.nome.length > 0, true);
    assert.equal(r.dados.resumo.excluiu, 1);
    assert.equal(r.dados.resumo.editou, 1);
    assert.equal(r.dados.resumo.estornou, 1);
    assert.equal(r.dados.resumo.bipadas, 0);
    // LOGIN não é alteração: fica fora da lista e dos totais.
    assert.equal(r.dados.itens.length, 3);
    assert.ok(r.dados.itens.every((i) => i.acao !== 'LOGIN'));
    const exclusao = r.dados.itens.find((i) => i.acao === 'EXCLUIR');
    assert.equal(exclusao.acao_rotulo, 'Excluiu');
    assert.equal(exclusao.entidade, 'Equipe');
    assert.deepEqual(exclusao.antes, { usuario: 'Fulano', papel: 'AUDITOR' });

    // Sem permissão da organização: 403. Usuário inexistente: 404.
    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    assert.equal((await req(`/desempenho/organizacao/pessoas/${auditor.id}/atividade`, { token: await entrar(gestor.email) })).status, 403);
    assert.equal((await req('/desempenho/organizacao/pessoas/999999999/atividade', { token: await entrar(diretor.email) })).status, 404);
  });
});
