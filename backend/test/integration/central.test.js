import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import jornadaRepo from '../../src/repositories/jornada.repository.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * Central de Auditoria — de ponta a ponta contra o banco real, sem mock.
 *
 * Massa: duas regionais, duas lojas, três auditorias FINALIZADAS (duas na
 * Loja A com o mesmo produto divergindo, o que cruza o limiar de
 * reincidência da RN-26) e uma auditoria ABERTA e ATRASADA na Loja A — é ela
 * que faz "atrasadas" e a prioridade correspondente terem dado de verdade.
 *
 * O foco desta bateria é o que a Central acrescenta: recorte por perfil
 * (feito pelo SERVIDOR, não pela tela), tendência, índice de saúde,
 * prioridades e alertas derivados de dado real. A apuração em si já é
 * coberta pelas fases anteriores.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);
const hoje = new Date().toISOString().slice(0, 10);
const ontem = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

let servidor;
let base;
let token;            // ADMIN
let lojaAId;
let lojaBId;
let regionalAId;
let regionalBId;
let marcaId;

// Catálogo por loja: a mesma chave `codigo` existe em A e em B como produto
// FÍSICO distinto (ver migration 1700000032_produtos_por_loja.js) — a chave
// externa aqui precisa incluir a loja, senão o segundo cadastro colidiria com
// o primeiro só por coincidência de código.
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
  const email = `central.${randomUUID().slice(0, 8)}@exemplo.local`;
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
  // Sem esta guarda, um login que falha devolve `undefined` e as chamadas
  // seguintes caem no token do ADMIN (`comoToken ?? token`) — o teste de
  // permissão passaria testando o usuário errado.
  assert.ok(dados.access_token, `login falhou para ${email}: ${JSON.stringify(dados)}`);
  return dados.access_token;
}

/** Auditoria em RASCUNHO→AGENDADA, para ficar em aberto (e atrasada). */
async function criarAuditoriaAgendada({ lojaId, dataPrevista }) {
  const auditor = await criarUsuario(PERFIS.AUDITOR);
  const auditoria = await req('/auditorias', {
    metodo: 'POST', corpo: { loja_id: lojaId, data_prevista: dataPrevista, descricao: 'Central' },
  });
  assert.equal(auditoria.status, 201, JSON.stringify(auditoria.dados));
  criados.auditorias.push(auditoria.dados.id);

  await req(`/auditorias/${auditoria.dados.id}/participantes`, {
    metodo: 'POST', corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
  });
  const agendada = await req(`/auditorias/${auditoria.dados.id}/agendar`, { metodo: 'POST' });
  assert.equal(agendada.status, 200, JSON.stringify(agendada.dados));
  return auditoria.dados.id;
}

/** Auditoria completa até FINALIZADA, num único round (divergência faixa BAIXA). */
async function finalizarAuditoria({ lojaId, dataPrevista, codigoProdutoDivergente, quantidadeContada }) {
  const auditoriaId = await criarAuditoriaAgendada({ lojaId, dataPrevista });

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

  const scans = Object.entries(produtos).map(([codigo, p]) => ({
    client_uuid: randomUUID(),
    codigo_lido: p.ean,
    quantidade: codigo === codigoProdutoDivergente ? quantidadeContada : 10,
    tipo_entrada: 'SCANNER',
    lido_em: new Date().toISOString(),
  }));
  await req(`/auditorias/${auditoriaId}/contagem/scans`, {
    metodo: 'POST', corpo: { dispositivo_id: `central-${sufixo}`, scans },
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

/**
 * Grava uma jornada de tempo conhecido para a auditoria. As leituras do teste
 * saem todas no mesmo instante, então o cálculo real daria tempo ativo zero —
 * e a média do "Tempo médio de auditoria" não teria o que provar. Passa pelo
 * `salvarSessoes` (o único caminho que destrava o gatilho da tabela), com
 * `calculado_em` posterior às leituras, para o `garantirCalculo` da Central
 * não sobrescrever.
 */
async function gravarJornada(auditoriaId, usuarioId, segundosAtivo) {
  const agora = new Date();
  const cx = await pool.connect();
  try {
    await cx.query('BEGIN');
    await jornadaRepo.salvarSessoes(auditoriaId, [{
      usuario_id: usuarioId,
      primeiro_evento_em: new Date(agora.getTime() - segundosAtivo * 1000),
      ultimo_evento_em: agora,
      segundos_total: segundosAtivo,
      segundos_ativo: segundosAtivo,
      segundos_inativo: 0,
      segundos_pausa: 0,
      eventos: 2,
      scans: 2,
      produtos_distintos: 2,
      areas: 0,
      eventos_descartados: 0,
      janela_inatividade_seg: 300,
      etapas: [],
    }], { client: cx });
    await cx.query('COMMIT');
  } catch (erro) {
    await cx.query('ROLLBACK');
    throw erro;
  } finally {
    cx.release();
  }
}

/**
 * A Central não devolve mais a lista de lojas — só contadores por faixa e
 * três amostras (quedas, melhorias, críticas). Para afirmar "esta loja está
 * dentro do escopo" o teste filtra por ela e olha o total.
 */
function totalDeLojas(panorama) {
  return panorama.saude_organizacao.total_lojas;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  token = await entrar(admin.email);

  const regionalA = await req('/regionais', { metodo: 'POST', corpo: { codigo: `CA${sufixo}`, nome: `Central A ${sufixo}` } });
  const regionalB = await req('/regionais', { metodo: 'POST', corpo: { codigo: `CB${sufixo}`, nome: `Central B ${sufixo}` } });
  regionalAId = regionalA.dados.id;
  regionalBId = regionalB.dados.id;

  // Marca de teste: campo obrigatório para loja ATIVA (ver lojaValidator.js).
  const marca = await req('/marcas', { metodo: 'POST', corpo: { codigo: `CM${sufixo}`, nome: `Marca Central ${sufixo}` } });
  marcaId = marca.dados.id;

  const lojaA = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `CA${sufixo}`, nome_loja: `Central Loja A ${sufixo}`, estado: 'SP',
      lider_responsavel: 'Responsável Teste',
      regional_id: regionalAId, marca_id: marcaId, cidade: 'São Paulo',
      cnpj: cnpjTeste(`${sufixo}-CA`),
    },
  });
  const lojaB = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `CB${sufixo}`, nome_loja: `Central Loja B ${sufixo}`, estado: 'RJ',
      lider_responsavel: 'Responsável Teste',
      regional_id: regionalBId, marca_id: marcaId, cidade: 'Rio de Janeiro',
      cnpj: cnpjTeste(`${sufixo}-CB`),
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
  // Antes o teste criava "C1-x" em cada loja; a segunda criação passou a ser
  // recusada (409) e, sem conferir, as leituras da Loja B viravam "código não
  // reconhecido" e travavam o encerramento.
  const semente = Date.now().toString().slice(-9);
  for (const [indice, codigo] of ['C1', 'C2'].entries()) {
    const p = await req('/produtos', {
      metodo: 'POST',
      corpo: { codigo_produto: `${codigo}-${sufixo}`, descricao: `Produto ${codigo}` },
    });
    assert.equal(p.status, 201, JSON.stringify(p.dados));
    const ean = `789${semente}${indice}`.slice(0, 13).padEnd(13, '0');
    const cb = await req(`/produtos/${p.dados.id}/codigos-barras`, {
      metodo: 'POST', corpo: { codigo_barras: ean, tipo: 'EAN13', principal: true },
    });
    assert.ok(cb.status < 300, JSON.stringify(cb.dados));
    catalogo[`${codigo}-${sufixo}`] = { id: p.dados.id, ean };
    criados.produtos.push(p.dados.id);
  }

  const codigoC1 = `C1-${sufixo}`;
  const codigoC2 = `C2-${sufixo}`;

  // Previstas para HOJE e iniciadas hoje: cumprem o prazo (SLA = a contagem
  // começou até a data prevista), então `cumprimento_percentual` é 100%.
  const auditoriaA1 = await finalizarAuditoria({
    lojaId: lojaAId, dataPrevista: hoje, codigoProdutoDivergente: codigoC1, quantidadeContada: 7,
  });
  const auditoriaA2 = await finalizarAuditoria({
    lojaId: lojaAId, dataPrevista: hoje, codigoProdutoDivergente: codigoC1, quantidadeContada: 7,
  });
  // 30 min e 1 h de trabalho: média de 45 min na Loja A, embora cada uma
  // tenha ficado aberta só alguns segundos no calendário.
  await gravarJornada(auditoriaA1, admin.id, 1800);
  await gravarJornada(auditoriaA2, admin.id, 3600);
  await finalizarAuditoria({
    lojaId: lojaBId, dataPrevista: hoje, codigoProdutoDivergente: codigoC2, quantidadeContada: 6,
  });

  // Uma auditoria aberta e vencida na Loja A. Só cabe UMA por loja (índice
  // único parcial), por isso vem depois das finalizadas.
  await criarAuditoriaAgendada({ lojaId: lojaAId, dataPrevista: ontem });
});

after(async () => {
  await query(
    "DELETE FROM configuracoes WHERE chave = 'contagem.recontagem_automatica' AND escopo_id = ANY($1::bigint[])",
    [[lojaAId, lojaBId]],
  ).catch(() => {});
  // Regional E MARCA soltam o autor ANTES de `limparMassaDeTeste`, que é quem
  // apaga os usuários: `marcas.created_by` não tem cascata, então zerá-la
  // depois (como estava) faz a FK travar o DELETE do usuário e derrubar o
  // teardown inteiro — mesmo padrão já usado em `rede.test.js`.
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

describe('Central executiva — blocos do redesign (29/10/2026)', () => {
  it('o donut de execução soma exatamente as planejadas do KPI de cumprimento', async () => {
    const r = await req(`/central?periodo=hoje&loja_id=${lojaAId}`);
    const p = r.dados.plano;
    const soma = p.concluidas + p.em_andamento + p.atrasadas + p.a_iniciar + p.canceladas;

    assert.equal(p.planejadas, r.dados.auditorias.planejadas, 'mesmo universo do KPI');
    assert.equal(soma, p.planejadas, 'os cinco grupos são mutuamente exclusivos');
    assert.equal(p.concluidas, 2, 'as duas finalizadas da Loja A estavam previstas para hoje');
  });

  it('impacto financeiro é o valor absoluto das não conformidades, separado em faltas e sobras', async () => {
    const r = await req(`/central?loja_id=${lojaAId}`);
    const f = r.dados.impacto_financeiro;

    // Duas auditorias, cada uma contou 7 de 10 do C1 a R$ 10,00: R$ 30 de falta cada.
    assert.equal(f.faltas, 60);
    assert.equal(f.sobras, 0);
    assert.equal(f.total, f.faltas + f.sobras, 'o total fecha com a soma das partes');
    assert.equal(f.total, Number(r.dados.nao_conformidades.valor_absoluto_custo), 'mesma base do cartão de NC');
    assert.ok('tendencia' in f);
  });

  it('impacto é null (não R$ 0) quando nada foi finalizado no período', async () => {
    const amanha = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const r = await req(`/central?periodo=personalizado&de=${amanha}&ate=${amanha}`);
    assert.equal(r.dados.impacto_financeiro.total, null);
  });

  it('a série de não conformidades e de custo fecha com os cartões', async () => {
    const r = await req(`/central?periodo=7d&loja_id=${lojaAId}`);
    const pontos = r.dados.evolucao.pontos;
    const somaNc = pontos.reduce((s, p) => s + p.nao_conformidades, 0);
    const somaCusto = pontos.reduce((s, p) => s + p.faltas_custo + p.sobras_custo, 0);

    assert.equal(somaNc, r.dados.nao_conformidades.total);
    assert.equal(somaCusto, r.dados.impacto_financeiro.total);
    for (const p of pontos) assert.ok(p.criticas <= p.nao_conformidades);
  });

  it('reincidência do período conta as NCs de produto reincidente na mesma loja', async () => {
    const r = await req(`/central?loja_id=${lojaAId}`);
    const re = r.dados.nao_conformidades.reincidencia;

    // O C1 divergiu nas duas auditorias da Loja A: as duas NCs são reincidentes.
    assert.equal(re.ocorrencias, 2);
    assert.equal(re.percentual, 100);
    assert.ok(!('reincidencias' in r.dados), 'a lista de reincidências continua fora da Central');
  });

  it('expõe o período anterior de críticas e de duração média', async () => {
    const r = await req(`/central?loja_id=${lojaAId}`);
    assert.equal(typeof r.dados.nao_conformidades.criticas_anterior, 'number');
    assert.ok('tendencia_criticas' in r.dados.nao_conformidades);
    assert.ok('tempo_ativo_medio_anterior_seg' in r.dados.auditorias);
    assert.equal(r.dados.auditorias.concluidas_com_inicio, 2);
    assert.equal(r.dados.auditorias.concluidas_no_prazo, 2);
  });

  it('não devolve mais o bloco de tratativas (justificativa saiu em 18/11/2026)', async () => {
    const r = await req(`/central?loja_id=${lojaAId}`);
    assert.ok(!('tratativas' in r.dados));
  });

  it('período personalizado curto vira série diária, não um ponto mensal', async () => {
    const de = new Date(Date.now() - 9 * 86_400_000).toISOString().slice(0, 10);
    const r = await req(`/central?periodo=personalizado&de=${de}&ate=${hoje}`);

    assert.equal(r.dados.evolucao.granularidade, 'day');
    assert.equal(r.dados.evolucao.pontos.length, 10);
  });
});

describe('Central de Auditoria — panorama', () => {
  it('devolve a estrutura completa para o ADMIN', async () => {
    const r = await req('/central');
    assert.equal(r.status, 200, JSON.stringify(r.dados));

    for (const bloco of [
      'periodo', 'parametros', 'atencao', 'auditorias', 'operacao', 'evolucao',
      'conformidade', 'nao_conformidades', 'saude_organizacao', 'equipe',
    ]) {
      assert.ok(bloco in r.dados, `faltou o bloco "${bloco}"`);
    }
    assert.equal(r.dados.periodo.tipo, '30d', 'período padrão');

    // A LISTA de prioridades e os alertas mudaram para `/central/prioridades`.
    // O Dashboard guarda só o contador — se voltarem para cá, a aba de ação
    // vira uma segunda cópia da mesma tela.
    assert.ok(!('prioridades' in r.dados), 'a lista de prioridades é da aba de ação');
    assert.ok(!('alertas' in r.dados), 'os alertas são da aba de ação');
    assert.equal(typeof r.dados.atencao.total, 'number');
  });

  it('devolve a série do gráfico com um ponto por dia da janela, buracos incluídos', async () => {
    const r = await req('/central?periodo=7d');
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.evolucao.granularidade, 'day');
    assert.equal(r.dados.evolucao.pontos.length, 7, 'a grade vem do generate_series, não das linhas');

    for (const ponto of r.dados.evolucao.pontos) {
      assert.equal(typeof ponto.concluidas, 'number');
      assert.equal(typeof ponto.criadas, 'number');
      // Dia sem auditoria finalizada é BURACO na linha de conformidade, não
      // zero — desenhar zero faria a conformidade despencar todo fim de semana.
      assert.ok(ponto.conformidade === null || typeof ponto.conformidade === 'number');
    }

    const mensal = await req('/central?periodo=30d');
    assert.equal(mensal.dados.evolucao.granularidade, 'week', '30 dias agrupa por semana');

    const longo = await req('/central?periodo=365d');
    assert.equal(longo.dados.evolucao.granularidade, 'month');
  });

  it('mede o alcance da operação: lojas, produtos e auditores', async () => {
    const r = await req(`/central?loja_id=${lojaAId}`);
    const op = r.dados.operacao;

    assert.equal(op.lojas_auditadas, 1);
    // O denominador sai da tabela LOJAS, não das auditorias: é o que faz a
    // loja nunca auditada aparecer na cobertura, em vez de sumir dela.
    assert.equal(op.lojas_no_escopo, 1);
    assert.equal(op.cobertura_percentual, 100);
    // Duas auditorias finalizadas de dois produtos cada — a soma é por SKU
    // auditado, e o JOIN com participantes NÃO pode multiplicá-la.
    assert.equal(op.produtos_auditados, 4, 'dois produtos × duas auditorias');
    assert.equal(op.produtos_divergentes, 2, 'uma divergência por auditoria');
    assert.ok(op.auditores_ativos >= 1);
  });

  it('produtividade é concluídas ÷ auditores do período, e bate com o cálculo feito a partir da própria resposta', async () => {
    const r = await req(`/central?loja_id=${lojaAId}`);
    const op = r.dados.operacao;

    // A Loja A tem duas auditorias finalizadas, cada uma com um auditor
    // diferente (`criarAuditoriaAgendada` cria um novo a cada chamada) — dois
    // concluídas, dois auditores, produtividade 1.
    assert.equal(op.auditores_no_periodo, 2);
    assert.equal(op.produtividade, 1);
    assert.ok('tendencia_produtividade' in op, 'a tendência compara com o período anterior');
  });

  it('produtividade é null (não zero) quando não há auditor no recorte', async () => {
    // "Amanhã" não tem auditoria finalizada, logo nenhum auditor no
    // denominador. Zero afirmaria que a equipe existiu e não entregou nada;
    // null diz que não havia com o que dividir.
    const amanha = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const r = await req(`/central?periodo=personalizado&de=${amanha}&ate=${amanha}`);

    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.operacao.auditores_no_periodo, 0);
    assert.equal(r.dados.operacao.produtividade, null);
    assert.equal(
      r.dados.operacao.tendencia_produtividade.direcao,
      null,
      'sem valor atual não há tendência para calcular',
    );
  });

  it('a cobertura conta lojas do escopo, não lojas que já foram auditadas', async () => {
    // A Loja B existe e está no escopo do ADMIN, mas o filtro é a regional A:
    // as duas lojas da massa entram no denominador só quando o recorte as
    // alcança. Sem a consulta sobre `lojas`, uma loja recém-cadastrada (sem
    // auditoria nenhuma) simplesmente não existiria para a cobertura.
    const r = await req(`/central?regional_id=${regionalAId}`);
    assert.equal(r.dados.operacao.lojas_no_escopo, 1, 'só a Loja A é da regional A');
    assert.ok(r.dados.operacao.lojas_auditadas <= r.dados.operacao.lojas_no_escopo);
  });

  it('compara planejado com realizado', async () => {
    const r = await req(`/central?periodo=hoje&loja_id=${lojaAId}`);
    const a = r.dados.auditorias;

    assert.equal(a.planejadas, 2, 'as duas finalizadas estavam previstas para hoje');
    assert.equal(a.realizadas, 2, 'as duas começaram');
    assert.equal(a.aderencia_plano_percentual, 100);
    assert.ok('tendencia_total' in a, 'o total do período compara com o anterior');
    assert.ok(a.total_escopo >= a.total_periodo, 'o acumulado nunca é menor que a janela');
  });

  it('conta a auditoria aberta e atrasada na fila de agora', async () => {
    const r = await req('/central', { metodo: 'GET' });
    assert.ok(r.dados.auditorias.em_andamento >= 1);
    assert.ok(r.dados.auditorias.atrasadas >= 1, 'a auditoria prevista para ontem está atrasada');
  });

  it('a fila de atraso NÃO é recortada pelo período (senão "hoje" zeraria o número)', async () => {
    const r = await req('/central?periodo=hoje');
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.ok(
      r.dados.auditorias.atrasadas >= 1,
      'atraso é a verdade de agora, não do recorte escolhido',
    );
  });

  it('calcula conformidade com tendência em relação ao período anterior', async () => {
    const r = await req(`/central?loja_id=${lojaAId}`);
    const c = r.dados.conformidade;
    assert.ok(typeof c.atual === 'number', 'conformidade deveria ter valor');
    assert.ok(c.atual > 0 && c.atual <= 100);
    assert.equal(c.auditorias, 2, 'duas auditorias finalizadas na Loja A');
    assert.ok('direcao' in c && 'variacao' in c);
  });

  it('cumprimento de prazo é 100% quando a contagem começou na data prevista', async () => {
    const r = await req(`/central?loja_id=${lojaAId}`);
    // O detalhamento de SLA por auditoria é da tela de Auditorias; a
    // Central guarda só o percentual.
    assert.equal(r.dados.auditorias.cumprimento_prazo_percentual, 100);
  });

  it('tempo médio de auditoria é o tempo ATIVO da jornada, não o calendário', async () => {
    const r = await req(`/central?loja_id=${lojaAId}`);
    const aud = r.dados.auditorias;

    // As duas auditorias da Loja A ficaram abertas segundos; o trabalho
    // registrado foi 30 min e 1 h. A média é 45 min — se a métrica voltasse
    // a ser finalizada_em − iniciada_em, daria segundos.
    assert.equal(aud.tempo_ativo_medio_seg, 2700);
    assert.equal(aud.concluidas_com_tempo, 2);
    assert.ok(!('tempo_medio_conclusao_seg' in aud), 'a métrica de calendário saiu da Central');
  });

  it('tempo médio é null (não zero) quando nada foi finalizado no período', async () => {
    // "Amanhã" não tem auditoria finalizada nenhuma. Zero afirmaria que a
    // auditoria foi instantânea; `null` diz que não houve o que medir.
    const amanha = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const r = await req(`/central?periodo=personalizado&de=${amanha}&ate=${amanha}`);

    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.auditorias.tempo_ativo_medio_seg, null);
    assert.equal(r.dados.auditorias.concluidas_com_tempo, 0);
  });

  it('resume a saúde da organização por faixa, sem devolver a lista de lojas', async () => {
    const r = await req(`/central?loja_id=${lojaAId}`);
    const saude = r.dados.saude_organizacao;

    assert.equal(totalDeLojas(r.dados), 1, 'só a Loja A entra com este filtro');
    assert.equal(
      saude.conformes + saude.atencao + saude.criticas + saude.sem_dados,
      saude.total_lojas,
      'toda loja cai em exatamente uma faixa',
    );
    // A gestão de lojas é de /lojas: a Central só devolve amostras curtas.
    assert.ok(!('lojas' in saude), 'a lista completa de lojas não pertence mais à Central');
    for (const amostra of [saude.quedas, saude.melhorias, saude.criticas_lista]) {
      assert.ok(Array.isArray(amostra) && amostra.length <= 3);
    }
  });

  it('ranqueia as lojas com mais divergências, da maior para a menor', async () => {
    const r = await req('/central');
    const lojas = r.dados.saude_organizacao.mais_divergencias;

    assert.ok(Array.isArray(lojas), 'a amostra existe mesmo sem divergência nenhuma');
    assert.ok(lojas.length <= 5, 'é uma amostra, não a listagem de lojas');

    for (const loja of lojas) {
      assert.ok(loja.nao_conformidades > 0, 'loja sem divergência não entra no ranking');
      assert.ok('loja_id' in loja && 'nome_loja' in loja, 'a linha precisa saber para onde levar');
    }

    const valores = lojas.map((l) => l.nao_conformidades);
    assert.deepEqual(valores, [...valores].sort((a, b) => b - a), 'ordem decrescente');
  });

  it('o ranking de divergências respeita o filtro de loja', async () => {
    // Mesma garantia dos outros blocos: o campo novo sai da consulta que já
    // aplica escopo e filtros, não de uma segunda varredura sem recorte.
    const r = await req(`/central?loja_id=${lojaAId}`);
    const lojas = r.dados.saude_organizacao.mais_divergencias;

    for (const loja of lojas) {
      assert.equal(String(loja.loja_id), String(lojaAId), 'nenhuma loja fora do filtro');
    }
  });

  it('conta a auditoria atrasada em "atenção", com o link para a aba de ação', async () => {
    const r = await req('/central');
    assert.ok(r.dados.atencao.total >= 1, 'existe auditoria atrasada');
    assert.ok(r.dados.atencao.principal, 'o Dashboard mostra o item de topo');
    assert.ok(['critico', 'alto', 'medio'].includes(r.dados.atencao.principal.severidade));
  });

  it('resume não conformidades como contadores e risco, sem a lista', async () => {
    const r = await req(`/central?loja_id=${lojaAId}`);
    const nc = r.dados.nao_conformidades;

    assert.ok(nc.total >= 2, 'uma divergência por auditoria finalizada');
    // "Risco" é a leitura de gravidade das MESMAS não conformidades — não um
    // módulo próprio. A soma tem de fechar com o total.
    assert.equal(nc.risco.alto + nc.risco.medio + nc.risco.baixo, nc.total);
    assert.ok(!('causas' in nc), 'as causas são da tela de Não Conformidades');
    assert.ok(!('por_classificacao' in nc), 'o detalhamento é da tela de Não Conformidades');
  });

  it('não devolve mais lista nenhuma — é o que a separa das outras telas', async () => {
    const r = await req(`/central?loja_id=${lojaAId}`);
    assert.ok(!('atividade_recente' in r.dados), 'trilha de eventos é de /logs');
    assert.ok(!('reincidencias' in r.dados), 'reincidência é de /nao-conformidades');
    assert.ok(!('planos_acao' in r.dados), 'Planos de Ação foi removido');
    assert.ok(!('lojas' in r.dados.saude_organizacao), 'a lista de lojas é de /lojas');
  });

  it('aceita período personalizado e recusa quando faltam as datas', async () => {
    const ok = await req(`/central?periodo=personalizado&de=${ontem}&ate=${hoje}`);
    assert.equal(ok.status, 200, JSON.stringify(ok.dados));

    const falta = await req('/central?periodo=personalizado');
    assert.equal(falta.status, 400, JSON.stringify(falta.dados));
  });

  it('recusa status inválido no filtro', async () => {
    const r = await req('/central?status=INVENTADO');
    assert.equal(r.status, 400, JSON.stringify(r.dados));
  });
});

// ---------------------------------------------------------------------------
// Prioridades de hoje — a aba de ação
// ---------------------------------------------------------------------------

describe('Prioridades de hoje', () => {
  it('devolve as três listas, com propósitos distintos', async () => {
    const r = await req('/central/prioridades');
    assert.equal(r.status, 200, JSON.stringify(r.dados));

    for (const bloco of ['periodo', 'parametros', 'resumo', 'prioridades', 'fila', 'alertas']) {
      assert.ok(bloco in r.dados, `faltou o bloco "${bloco}"`);
    }
    assert.ok(Array.isArray(r.dados.fila));
  });

  it('nomeia a auditoria atrasada, com a loja e há quantos dias', async () => {
    // Filtrado pela Loja A: o banco de desenvolvimento é compartilhado, e a
    // fila global traz também a massa de outras suítes.
    const r = await req(`/central/prioridades?loja_id=${lojaAId}`);
    const item = r.dados.fila.find((i) => i.codigo === 'AUDITORIA_ATRASADA');

    assert.ok(item, 'a auditoria prevista para ontem está na fila');
    assert.equal(item.loja.id, Number(lojaAId));
    assert.match(item.metrica, /em atraso$/);
    assert.ok(item.auditoria.id > 0);
    // A fila diz QUAL auditoria; a lista de auditorias continua em /auditorias.
    assert.ok(item.acoes.some((a) => a.href === `/auditorias/${item.auditoria.id}`));
  });

  it('o contador do Dashboard e a lista da aba são o MESMO cálculo', async () => {
    const [dashboard, fila] = await Promise.all([
      req('/central'), req('/central/prioridades'),
    ]);
    assert.deepEqual(dashboard.dados.atencao, fila.dados.resumo);
    assert.equal(fila.dados.resumo.total, fila.dados.prioridades.length);
  });

  it('as ações vêm filtradas por permissão pelo SERVIDOR', async () => {
    // O Gestor de Loja não tem `auditoria.iniciar` — nenhum item pode
    // oferecer o atalho de iniciar, mesmo para uma auditoria não iniciada.
    const gestor = await criarUsuario(PERFIS.GESTOR_LOJA, { tipo: 'LOJA', id: lojaAId });
    const r = await req('/central/prioridades', { comoToken: await entrar(gestor.email) });

    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const acoes = r.dados.fila.flatMap((i) => i.acoes.map((a) => a.rotulo));
    assert.ok(!acoes.includes('Abrir para iniciar'), 'o botão que daria 403 não chega à tela');
  });

  it('AUDITOR recebe 403 aqui também — é o mesmo recorte do Dashboard', async () => {
    const auditor = await criarUsuario(PERFIS.AUDITOR);
    const r = await req('/central/prioridades', { comoToken: await entrar(auditor.email) });
    assert.equal(r.status, 403, JSON.stringify(r.dados));
  });

  it('respeita o escopo: o gestor de outra loja não vê a fila da Loja A', async () => {
    const gestor = await criarUsuario(PERFIS.GESTOR_LOJA, { tipo: 'LOJA', id: lojaBId });
    const r = await req('/central/prioridades', { comoToken: await entrar(gestor.email) });

    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.ok(
      r.dados.fila.every((i) => i.loja.id === Number(lojaBId)),
      'o recorte sai do escopo do token, não de um parâmetro',
    );
  });
});

/**
 * A série histórica saiu da Central e virou um indicador: a Central mostra o
 * número e a variação, a ANÁLISE é da tela de Indicadores.
 */
describe('Indicadores — evolução da conformidade (veio da Central)', () => {
  it('devolve a série com granularidade coerente com a janela', async () => {
    const curto = await req(`/indicadores/evolucao-conformidade?periodo=30d&loja_id=${lojaAId}`);
    assert.equal(curto.status, 200, JSON.stringify(curto.dados));
    assert.equal(curto.dados.granularidade, 'week', '30 dias agrupa por semana (mesma tabela da Central)');
    assert.ok(curto.dados.pontos.length >= 1);

    const longo = await req(`/indicadores/evolucao-conformidade?periodo=365d&loja_id=${lojaAId}`);
    assert.equal(longo.dados.granularidade, 'month');
  });

  it('a rota antiga da Central não existe mais', async () => {
    const r = await req('/central/evolucao');
    assert.equal(r.status, 404, 'a série mudou de módulo, não ficou duplicada nos dois');
  });
});

// ---------------------------------------------------------------------------
// Permissão e escopo — decididos pelo SERVIDOR
// ---------------------------------------------------------------------------

describe('Central de Auditoria — acesso por perfil', () => {
  it('AUDITOR recebe 403 do backend, não uma tela escondida', async () => {
    const auditor = await criarUsuario(PERFIS.AUDITOR);
    const comoAuditor = await entrar(auditor.email);

    const panorama = await req('/central', { comoToken: comoAuditor });
    assert.equal(panorama.status, 403, JSON.stringify(panorama.dados));

    const evolucao = await req('/indicadores/evolucao-conformidade', { comoToken: comoAuditor });
    assert.equal(evolucao.status, 403, JSON.stringify(evolucao.dados));
  });

  it('GESTOR_LOJA vê apenas a própria loja, mesmo pedindo outra pelo filtro', async () => {
    const gestor = await criarUsuario(PERFIS.GESTOR_LOJA, { tipo: 'LOJA', id: lojaAId });
    const comoGestor = await entrar(gestor.email);

    const r = await req('/central', { comoToken: comoGestor });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(totalDeLojas(r.dados), 1, 'só a loja do próprio vínculo entra no escopo');

    // Pedir explicitamente a loja de fora não amplia nada: o filtro entra no
    // MESMO WHERE do escopo, então o AND simplesmente não casa.
    const forcado = await req(`/central?loja_id=${lojaBId}`, { comoToken: comoGestor });
    assert.equal(forcado.status, 200, JSON.stringify(forcado.dados));
    assert.equal(totalDeLojas(forcado.dados), 0);
    assert.equal(forcado.dados.conformidade.atual, null);
    assert.equal(forcado.dados.nao_conformidades.total, 0);
    // O ranking de divergências sai da MESMA consulta escopada — um campo novo
    // não pode virar a porta dos fundos para o nome de uma loja de fora.
    assert.deepEqual(forcado.dados.saude_organizacao.mais_divergencias, []);
    assert.equal(forcado.dados.auditorias.tempo_ativo_medio_seg, null);
  });

  it('GESTOR_AUDITORIA regional não alcança loja de outra regional', async () => {
    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA, { tipo: 'REGIONAL', id: regionalAId });
    const comoGestor = await entrar(gestor.email);

    const r = await req('/central', { comoToken: comoGestor });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(totalDeLojas(r.dados), 1, 'a Loja B, de outra regional, fica fora');
  });

  /**
   * Também é o teste de regressão do cache: ADMIN e DIRETORIA têm o MESMO
   * escopo (global), então a assinatura de escopo sozinha os fazia
   * compartilhar entrada — e a Diretoria recebia a lista plana de auditores
   * cacheada pelo ADMIN. Os testes acima já chamaram `/central` como ADMIN
   * com estes mesmos filtros, então a colisão acontece de verdade aqui se a
   * chave de cache voltar a ignorar a permissão.
   */
  it('GESTOR_AUDITORIA recebe o bloco da equipe; DIRETORIA recebe null', async () => {
    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA, { tipo: 'REGIONAL', id: regionalAId });
    const diretoria = await criarUsuario(PERFIS.DIRETORIA);

    const comoGestor = await req('/central', { comoToken: await entrar(gestor.email) });
    assert.ok(comoGestor.dados.equipe, 'o gestor tem desempenho.equipe_visualizar');
    assert.ok('no_prazo_percentual' in comoGestor.dados.equipe);
    // Uma AMOSTRA para o gráfico comparativo, nunca a tabela: o ranking
    // completo, o perfil e o feedback continuam em /desempenho/equipe.
    assert.ok(!('auditores' in comoGestor.dados.equipe), 'a lista plana não sai daqui');
    assert.ok(Array.isArray(comoGestor.dados.equipe.top));
    assert.ok(comoGestor.dados.equipe.top.length <= 5, 'a amostra é curta por decisão, não por acaso');

    assert.equal(comoGestor.dados.gestores, null, 'o gestor não vê os outros gestores');

    const comoDiretoria = await req('/central', { comoToken: await entrar(diretoria.email) });
    assert.equal(comoDiretoria.status, 200, JSON.stringify(comoDiretoria.dados));
    assert.equal(
      comoDiretoria.dados.equipe, null,
      'a Diretoria navega Gestor → Equipe → Auditor; nunca a lista plana',
    );
    assert.ok(Array.isArray(comoDiretoria.dados.gestores), 'a Diretoria vê os gestores');
  });

  /**
   * `equipeService.escopoDoGestor` restringe o Gestor de Auditoria às auditorias
   * em que ELE é o gestor — o recorte depende do usuário, não só do escopo de
   * lojas. Dois gestores da mesma regional compartilhavam a chave de cache e o
   * segundo recebia a equipe do primeiro dentro da janela de TTL.
   */
  it('dois GESTOR_AUDITORIA da mesma regional não compartilham o bloco da equipe', async () => {
    const escopo = { tipo: 'REGIONAL', id: regionalAId };
    const gestor1 = await criarUsuario(PERFIS.GESTOR_AUDITORIA, escopo);
    const gestor2 = await criarUsuario(PERFIS.GESTOR_AUDITORIA, escopo);
    const token1 = await entrar(gestor1.email);
    const token2 = await entrar(gestor2.email);

    // Loja própria: a Loja A já tem auditoria aberta (uma por loja).
    const lojaC = await req('/lojas', {
      metodo: 'POST',
      corpo: {
        codigo_loja: `CC${sufixo}`, nome_loja: `Central Loja C ${sufixo}`, estado: 'SP',
        lider_responsavel: 'Responsável Teste',
        regional_id: regionalAId, marca_id: marcaId, cidade: 'São Paulo',
        cnpj: cnpjTeste(`${sufixo}-CC`),
      },
    });
    assert.equal(lojaC.status, 201, JSON.stringify(lojaC.dados));
    criados.lojas.push(lojaC.dados.id);

    const auditor = await criarUsuario(PERFIS.AUDITOR);
    const criada = await req('/auditorias', {
      metodo: 'POST', comoToken: token1,
      corpo: { loja_id: lojaC.dados.id, data_prevista: hoje, descricao: 'Central equipe' },
    });
    assert.equal(criada.status, 201, JSON.stringify(criada.dados));
    criados.auditorias.push(criada.dados.id);
    const part = await req(`/auditorias/${criada.dados.id}/participantes`, {
      metodo: 'POST', comoToken: token1, corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
    });
    assert.equal(part.status, 201, JSON.stringify(part.dados));

    const consulta = '/central?periodo=180d&regional_id=' + regionalAId;
    const doGestor1 = await req(consulta, { comoToken: token1 });
    const doGestor2 = await req(consulta, { comoToken: token2 });
    assert.equal(doGestor1.status, 200, JSON.stringify(doGestor1.dados));
    assert.equal(doGestor2.status, 200, JSON.stringify(doGestor2.dados));

    assert.ok(doGestor1.dados.equipe.total_auditores >= 1, 'o gestor 1 escalou um auditor');
    assert.equal(doGestor2.dados.equipe.total_auditores, 0, 'o gestor 2 não escalou ninguém');
    assert.ok(
      !doGestor2.dados.equipe.top.some((a) => a.usuario_id === auditor.id),
      'a equipe do gestor 1 não vaza para o gestor 2',
    );
  });

  it('o card de gestores usa os mesmos números da tela da equipe de cada gestor', async () => {
    const r = await req('/central?periodo=30d');
    assert.ok(Array.isArray(r.dados.gestores), 'o ADMIN vê os gestores');
    for (const g of r.dados.gestores.slice(0, 3)) {
      const equipe = await req(`/desempenho/organizacao/gestores/${g.id}/equipes/GESTOR/${g.id}?periodo=30d`);
      assert.equal(equipe.status, 200, JSON.stringify(equipe.dados));
      assert.equal(g.total_auditores, equipe.dados.agregados.total_auditores, `auditores de ${g.nome}`);
      assert.equal(g.total_atrasadas, equipe.dados.agregados.total_atrasadas, `atrasadas de ${g.nome}`);
    }
  });

  it('usuário sem vínculo de escopo não enxerga nada, em vez de enxergar tudo', async () => {
    const { rows } = await query(
      `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
       VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
      ['Sem escopo', `central.semescopo.${randomUUID().slice(0, 8)}@exemplo.local`, await hashSenha(SENHA)],
    );
    criados.usuarios.push(rows[0].id);
    // Perfil de leitura, mas amarrado a uma LOJA que não existe na massa —
    // o escopo resolve para "alcança lojas [x]" e nenhuma consulta casa.
    await query(
      `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
       SELECT $1, id, 'LOJA', $2 FROM perfis WHERE codigo = $3`,
      [rows[0].id, lojaBId, PERFIS.GESTOR_LOJA],
    );

    const { rows: [usuario] } = await query('SELECT email FROM usuarios WHERE id = $1', [rows[0].id]);
    const r = await req(`/central?loja_id=${lojaAId}`, { comoToken: await entrar(usuario.email) });
    assert.equal(r.status, 200);
    assert.equal(totalDeLojas(r.dados), 0);
  });
});