import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { ACAO_LOG, PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';

/**
 * Histórico de conformidade da loja — API.
 *
 * O que os testes unitários de `conformidade.js` não alcançam: o recorte por
 * escopo (RN-35), a exportação, o registro na trilha e o comportamento da
 * rota diante de loja inexistente ou filtro inválido.
 *
 * Não destrutivo: cria a própria loja e os próprios usuários, e remove tudo
 * no fim.
 */

const SENHA = 'SenhaDeTeste123';
let servidor;
let base;
const usuariosCriados = [];
const lojasCriadas = [];
let tokenAdmin;
let tokenDiretoria;
let tokenOutraLoja;
let tokenAuditor;
let lojaId;
let lojaCodigo;

async function criarUsuario(perfil, { escopoTipo = 'GLOBAL', escopoId = null } = {}) {
  const email = `hist.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Hist ${perfil}`, email, await hashSenha(SENHA)],
  );
  usuariosCriados.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, $3, $4 FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil, escopoTipo, escopoId],
  );
  return { id: rows[0].id, email };
}

async function req(caminho, { token, metodo = 'GET' } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const resposta = await fetch(`${base}${caminho}`, { method: metodo, headers });
  const texto = await resposta.text();
  let dados = null;
  try {
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    dados = texto;
  }
  return { status: resposta.status, dados, headers: resposta.headers };
}

async function entrar(email) {
  const resposta = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  return (await resposta.json()).access_token;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  // Uma loja própria, para o teste não depender da massa de demonstração.
  lojaCodigo = `H${randomUUID().slice(0, 6).toUpperCase()}`;
  const { rows } = await query(
    `INSERT INTO lojas (codigo_loja, nome_loja, status) VALUES ($1, $2, 'ATIVA') RETURNING id`,
    [lojaCodigo, `Loja Histórico ${lojaCodigo}`],
  );
  lojaId = rows[0].id;
  lojasCriadas.push(lojaId);

  const admin = await criarUsuario(PERFIS.ADMIN);
  const diretoria = await criarUsuario(PERFIS.DIRETORIA);
  // Gestor preso a OUTRA loja: é o caso que prova o recorte da RN-35.
  const outra = await criarUsuario(PERFIS.GESTOR_LOJA, { escopoTipo: 'LOJA', escopoId: lojaId });
  // RN-37: auditor preso a ESTA loja — lê o histórico dela, nada da rede.
  const auditor = await criarUsuario(PERFIS.AUDITOR, { escopoTipo: 'LOJA', escopoId: lojaId });

  tokenAdmin = await entrar(admin.email);
  tokenDiretoria = await entrar(diretoria.email);
  tokenOutraLoja = await entrar(outra.email);
  tokenAuditor = await entrar(auditor.email);
});

after(async () => {
  await limparMassaDeTeste({ usuarios: usuariosCriados, lojas: lojasCriadas });
  servidor?.close();
  await pool.end();
});

describe('permissões', () => {
  it('exige autenticação', async () => {
    const { status } = await req(`/indicadores/historico-conformidade/${lojaId}`);
    assert.equal(status, 401);
  });

  it('permite quem tem indicador.visualizar em escopo global', async () => {
    const { status } = await req(`/indicadores/historico-conformidade/${lojaId}`, {
      token: tokenDiretoria,
    });
    assert.equal(status, 200);
  });

  it('devolve 404 — não 403 — para loja fora do escopo do usuário', async () => {
    // Cria uma segunda loja que o gestor de loja NÃO alcança.
    const codigo = `X${randomUUID().slice(0, 6).toUpperCase()}`;
    const { rows } = await query(
      `INSERT INTO lojas (codigo_loja, nome_loja, status) VALUES ($1, $2, 'ATIVA') RETURNING id`,
      [codigo, `Loja Fora ${codigo}`],
    );
    lojasCriadas.push(rows[0].id);

    const { status, dados } = await req(
      `/indicadores/historico-conformidade/${rows[0].id}`,
      { token: tokenOutraLoja },
    );
    // 404: confirmar que a loja EXISTE já seria informação indevida.
    assert.equal(status, 404);
    assert.equal(dados.error.codigo, 'NAO_ENCONTRADO');
  });

  it('alcança a própria loja quando o vínculo é por LOJA', async () => {
    const { status } = await req(`/indicadores/historico-conformidade/${lojaId}`, {
      token: tokenOutraLoja,
    });
    assert.equal(status, 200);
  });

  it('RN-37: auditor lê o histórico da loja do seu escopo', async () => {
    const { status } = await req(`/indicadores/historico-conformidade/${lojaId}`, {
      token: tokenAuditor,
    });
    assert.equal(status, 200);
  });

  it('RN-37: auditor não alcança loja fora do seu escopo', async () => {
    const codigo = `A${randomUUID().slice(0, 6).toUpperCase()}`;
    const { rows } = await query(
      `INSERT INTO lojas (codigo_loja, nome_loja, status) VALUES ($1, $2, 'ATIVA') RETURNING id`,
      [codigo, `Loja Fora Auditor ${codigo}`],
    );
    lojasCriadas.push(rows[0].id);

    const { status } = await req(
      `/indicadores/historico-conformidade/${rows[0].id}`,
      { token: tokenAuditor },
    );
    assert.equal(status, 404);
  });

  it('RN-37: o histórico não abre o painel de rede para o auditor', async () => {
    // `indicador.historico_loja` é estreita de propósito: dashboard executivo
    // e ranking de lojas continuam exigindo `indicador.visualizar`.
    const painel = await req('/dashboard/executivo', { token: tokenAuditor });
    assert.equal(painel.status, 403);

    const ranking = await req('/indicadores/ranking-lojas', { token: tokenAuditor });
    assert.equal(ranking.status, 403);
  });

  it('exportar exige relatorio.exportar, não só indicador.visualizar', async () => {
    // GESTOR_LOJA tem relatorio.visualizar mas NÃO relatorio.exportar.
    const negado = await req(
      `/indicadores/historico-conformidade/${lojaId}/export?formato=csv`,
      { token: tokenOutraLoja },
    );
    assert.equal(negado.status, 403);

    const permitido = await req(
      `/indicadores/historico-conformidade/${lojaId}/export?formato=csv`,
      { token: tokenAdmin },
    );
    assert.equal(permitido.status, 200);
  });
});

describe('loja inexistente e filtros inválidos', () => {
  it('404 para loja que não existe', async () => {
    const { status, dados } = await req('/indicadores/historico-conformidade/999999999', {
      token: tokenAdmin,
    });
    assert.equal(status, 404);
    assert.equal(dados.error.codigo, 'NAO_ENCONTRADO');
  });

  it('recusa ano inicial posterior ao final, em vez de devolver série vazia', async () => {
    const { status, dados } = await req(
      `/indicadores/historico-conformidade/${lojaId}?ano_inicio=2026&ano_fim=2020`,
      { token: tokenAdmin },
    );
    assert.equal(status, 400);
    assert.equal(dados.error.codigo, 'VALIDACAO');
  });

  it('recusa tipo de auditoria fora do enum', async () => {
    const { status } = await req(
      `/indicadores/historico-conformidade/${lojaId}?tipo=INVENTADO`,
      { token: tokenAdmin },
    );
    assert.equal(status, 400);
  });
});

describe('loja sem auditoria finalizada', () => {
  it('devolve série vazia sem inventar período nem zerar pontuação', async () => {
    const { status, dados } = await req(`/indicadores/historico-conformidade/${lojaId}`, {
      token: tokenAdmin,
    });
    assert.equal(status, 200);
    assert.deepEqual(dados.serie, []);
    assert.equal(dados.tendencia.classificacao, 'INDETERMINADA');
    assert.equal(dados.tendencia.periodos_com_dado, 0);
    assert.equal(dados.resumo.conformidade_atual, null);
    assert.equal(dados.resumo.evolucao, null);
    assert.deepEqual(dados.comparacoes, []);
    assert.deepEqual(dados.categorias, []);
  });

  it('explica a ausência em vez de devolver um painel mudo', async () => {
    const { dados } = await req(`/indicadores/historico-conformidade/${lojaId}`, {
      token: tokenAdmin,
    });
    assert.ok(dados.insights.some((i) => i.codigo === 'HISTORICO_INSUFICIENTE'));
  });

  it('os filtros disponíveis vêm vazios — sem oferecer ano que não existe', async () => {
    const { status, dados } = await req(
      `/indicadores/historico-conformidade/${lojaId}/filtros`,
      { token: tokenAdmin },
    );
    assert.equal(status, 200);
    assert.deepEqual(dados.anos, []);
    assert.deepEqual(dados.tipos, []);
  });
});

describe('loja com histórico real', () => {
  let lojaComDados;

  before(async () => {
    const { rows } = await query(
      `SELECT a.loja_id FROM auditorias a
        WHERE a.status = 'FINALIZADA'
        GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`,
    );
    lojaComDados = rows[0]?.loja_id ?? null;
  });

  it('agrega por ano, com contadores somados e pontuação derivada', async (t) => {
    if (!lojaComDados) return t.skip('sem auditoria finalizada na base');

    const { status, dados } = await req(
      `/indicadores/historico-conformidade/${lojaComDados}`,
      { token: tokenAdmin },
    );
    assert.equal(status, 200);
    assert.ok(dados.serie.length > 0);

    for (const ponto of dados.serie) {
      if (ponto.pontuacao === null) continue;
      assert.ok(ponto.pontuacao >= 0 && ponto.pontuacao <= 100, 'pontuação fora de 0-100');
      assert.ok(ponto.total_skus > 0, 'ano com pontuação precisa ter SKU auditado');
      assert.equal(typeof ponto.total_auditorias, 'number');
    }
  });

  it('a pontuação do ano confere com as unidades do próprio ano (RN-23)', async (t) => {
    if (!lojaComDados) return t.skip('sem auditoria finalizada na base');

    const { dados } = await req(`/indicadores/historico-conformidade/${lojaComDados}`, {
      token: tokenAdmin,
    });
    const ano = dados.serie.find((p) => p.pontuacao !== null);
    if (!ano) return t.skip('nenhum ano com pontuação');

    const { rows } = await query(
      `SELECT SUM(i.acuracidade_sku * i.unidades_base) soma, SUM(i.unidades_base) peso
         FROM auditoria_indicadores i
         JOIN auditorias a ON a.id = i.auditoria_id
        WHERE a.loja_id = $1 AND a.status = 'FINALIZADA'
          AND EXTRACT(YEAR FROM a.finalizada_em) = $2`,
      [lojaComDados, ano.ano],
    );
    // RN-23: média das acuracidades (em unidades) ponderada pela base do ano.
    const esperado = Math.round((rows[0].soma / rows[0].peso) * 100) / 100;
    assert.equal(ano.pontuacao, esperado);
  });

  it('filtra por ano e devolve vazio fora do intervalo, sem erro', async (t) => {
    if (!lojaComDados) return t.skip('sem auditoria finalizada na base');
    const { status, dados } = await req(
      `/indicadores/historico-conformidade/${lojaComDados}?ano_inicio=2010&ano_fim=2011`,
      { token: tokenAdmin },
    );
    assert.equal(status, 200);
    assert.deepEqual(dados.serie, []);
  });

  it('filtra por categoria sem afetar a série geral da loja', async (t) => {
    if (!lojaComDados) return t.skip('sem auditoria finalizada na base');

    const geral = await req(`/indicadores/historico-conformidade/${lojaComDados}`, {
      token: tokenAdmin,
    });
    const categoria = geral.dados.categorias[0]?.categoria;
    if (!categoria) return t.skip('nenhuma categoria cadastrada nos itens auditados');

    const filtrado = await req(
      `/indicadores/historico-conformidade/${lojaComDados}`
      + `?categoria=${encodeURIComponent(categoria)}`,
      { token: tokenAdmin },
    );
    assert.equal(filtrado.status, 200);
    // A série geral vem de `auditoria_indicadores` (por auditoria) e não é
    // recortada por categoria — o filtro age sobre o bloco de categorias.
    assert.deepEqual(
      filtrado.dados.serie.map((p) => p.pontuacao),
      geral.dados.serie.map((p) => p.pontuacao),
    );
    assert.deepEqual(filtrado.dados.categorias.map((c) => c.categoria), [categoria]);
  });

  it('a cobertura de categoria é informada, para o recorte não enganar', async (t) => {
    if (!lojaComDados) return t.skip('sem auditoria finalizada na base');
    const { dados } = await req(`/indicadores/historico-conformidade/${lojaComDados}`, {
      token: tokenAdmin,
    });
    if (dados.cobertura_categorias === null) return t.skip('nenhum item apurado');
    assert.ok(dados.cobertura_categorias >= 0 && dados.cobertura_categorias <= 1);
  });
});

describe('exportação', () => {
  it('exporta CSV com cabeçalho legível', async () => {
    const resposta = await fetch(
      `${base}/indicadores/historico-conformidade/${lojaId}/export?formato=csv`,
      { headers: { Authorization: `Bearer ${tokenAdmin}` } },
    );
    assert.equal(resposta.status, 200);
    assert.match(resposta.headers.get('content-type'), /text\/csv/);
    const csv = await resposta.text();
    assert.match(csv.split('\r\n')[0], /Ano;Conformidade/);
  });

  it('exporta XLSX', async () => {
    const resposta = await fetch(
      `${base}/indicadores/historico-conformidade/${lojaId}/export?formato=xlsx`,
      { headers: { Authorization: `Bearer ${tokenAdmin}` } },
    );
    assert.equal(resposta.status, 200);
    assert.match(resposta.headers.get('content-type'), /spreadsheetml/);
  });

  it('exporta PDF', async () => {
    const resposta = await fetch(
      `${base}/indicadores/historico-conformidade/${lojaId}/export?formato=pdf`,
      { headers: { Authorization: `Bearer ${tokenAdmin}` } },
    );
    assert.equal(resposta.status, 200);
    assert.equal(resposta.headers.get('content-type'), 'application/pdf');
    assert.match(resposta.headers.get('content-disposition'), /attachment.*\.pdf/);
  });

  it('a exportação entra na trilha de auditoria', async () => {
    await fetch(
      `${base}/indicadores/historico-conformidade/${lojaId}/export?formato=csv`,
      { headers: { Authorization: `Bearer ${tokenAdmin}` } },
    );
    const { dados } = await req(`/logs?acao=${ACAO_LOG.EXPORTAR}&limit=10`, {
      token: tokenAdmin,
    });
    assert.ok(
      dados.data.some((l) => l.resumo.includes(`histórico de conformidade da loja ${lojaCodigo}`)),
      'a exportação do histórico deveria estar na trilha',
    );
  });
});

describe('trilha da própria consulta', () => {
  it('registra quem consultou o histórico de qual loja, com os filtros', async () => {
    await req(`/indicadores/historico-conformidade/${lojaId}?tipo=GERAL`, { token: tokenAdmin });

    const { dados } = await req(`/logs?acao=${ACAO_LOG.CONSULTAR}&limit=10`, {
      token: tokenAdmin,
    });
    const evento = dados.data.find((l) => l.entidade_id === String(lojaId));
    assert.ok(evento, 'a consulta deveria estar na trilha');
    assert.equal(evento.modulo, 'lojas');
    assert.match(evento.resumo, /histórico de conformidade/);

    const { dados: detalhe } = await req(`/logs/${evento.id}`, { token: tokenAdmin });
    assert.equal(detalhe.contexto.filtros.tipo, 'GERAL');
  });
});
