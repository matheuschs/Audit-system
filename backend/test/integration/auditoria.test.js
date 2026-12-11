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
 * Ciclo de vida da auditoria e importação do saldo.
 *
 * Exige PostgreSQL com migrations e seeds aplicados. Não destrutivo: cria os
 * próprios registros com sufixo único e os remove no final.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let token;
let lojaId;
let auditoriaId;
let areaGeralId;
let areaExtraId;
let regionalId;
let marcaId;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

// Loja ATIVA (default do repository) exige código/nome/CNPJ/regional/marca/
// cidade/UF — ver lojaValidator.js. Helper central reaproveitado por todos os
// pontos deste arquivo que criam loja via API, para nunca esquecer um campo.
function dadosLoja(codigo, nome, sobrescritas = {}) {
  return {
    codigo_loja: codigo,
    lider_responsavel: 'Responsável Teste',
    nome_loja: nome,
    cnpj: cnpjTeste(`${sufixo}-${codigo}`),
    regional_id: regionalId,
    marca_id: marcaId,
    cidade: 'Fortaleza',
    estado: 'CE',
    ...sobrescritas,
  };
}

async function req(caminho, { metodo = 'GET', corpo, form } = {}) {
  const headers = { Accept: 'application/json', Authorization: `Bearer ${token}` };
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers,
    body: form ?? (corpo ? JSON.stringify(corpo) : undefined),
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

function planilha(linhas, nome = 'saldo.csv') {
  const form = new FormData();
  form.append('arquivo', new Blob([linhas.join('\n')], { type: 'text/csv' }), nome);
  return form;
}

async function criarUsuario(perfil, escopo) {
  const email = `teste.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Usuário ${perfil}`, email, await hashSenha(SENHA)],
  );
  const id = rows[0].id;
  criados.usuarios.push(id);

  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, $3, $4 FROM perfis WHERE codigo = $2`,
    [id, perfil, escopo?.tipo ?? 'GLOBAL', escopo?.id ?? null],
  );
  return { id, email };
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: admin.email, senha: SENHA }),
  });
  token = (await login.json()).access_token;

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`AU${sufixo}`, `Regional Auditoria ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`AUM${sufixo}`, `Marca Auditoria ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: dadosLoja(`IT${sufixo}`, `Loja Integração ${sufixo}`),
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  for (const codigo of [`IP1-${sufixo}`, `IP2-${sufixo}`]) {
    const p = await req('/produtos', {
      metodo: 'POST',
      corpo: { codigo_produto: codigo, descricao: `Produto ${codigo}`, loja_id: lojaId },
    });
    criados.produtos.push(p.dados.id);
  }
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

describe('criação da auditoria', () => {
  it('nasce em RASCUNHO, com área GERAL e criador como gestor', async () => {
    const r = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: lojaId, data_prevista: '2026-09-15', descricao: 'Integração' },
    });

    assert.equal(r.status, 201);
    assert.equal(r.dados.status, 'RASCUNHO');
    assert.match(r.dados.numero, /^AUD-\d{4}-\d{6}$/);
    auditoriaId = r.dados.id;
    criados.auditorias.push(auditoriaId);

    const detalhe = await req(`/auditorias/${auditoriaId}`);
    assert.equal(detalhe.dados.areas.length, 1);
    assert.equal(detalhe.dados.areas[0].codigo, 'GERAL');
    assert.equal(detalhe.dados.participantes[0].papel, 'GESTOR');
  });

  it('impede uma segunda auditoria aberta na mesma loja', async () => {
    const r = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: lojaId, data_prevista: '2026-09-20' },
    });
    assert.equal(r.status, 409);
    assert.equal(r.dados.error.codigo, 'AUDITORIA_ABERTA_NA_LOJA');
  });
});

describe('áreas — organizar setores (S02)', () => {
  it('cria uma segunda área para ter o que reordenar/renomear', async () => {
    const antes = await req(`/auditorias/${auditoriaId}`);
    areaGeralId = antes.dados.areas[0].id;

    const r = await req(`/auditorias/${auditoriaId}/areas`, {
      metodo: 'POST',
      corpo: { codigo: `EXTRA-${sufixo}`, nome: 'Depósito' },
    });
    assert.equal(r.status, 201);
    assert.equal(r.dados.data.length, 2);
    areaExtraId = r.dados.data.find((a) => a.id !== areaGeralId).id;
  });

  it('renomeia uma área', async () => {
    const r = await req(`/auditorias/${auditoriaId}/areas/${areaExtraId}`, {
      metodo: 'PUT',
      corpo: { nome: 'Estoque' },
    });
    assert.equal(r.status, 200);
    assert.equal(r.dados.data.find((a) => a.id === areaExtraId).nome, 'Estoque');
  });

  it('reordena as áreas pela lista de IDs recebida', async () => {
    const r = await req(`/auditorias/${auditoriaId}/areas/reordenar`, {
      metodo: 'PUT',
      corpo: { area_ids: [areaExtraId, areaGeralId] },
    });
    assert.equal(r.status, 200);
    assert.equal(r.dados.data[0].id, areaExtraId);
    assert.equal(r.dados.data[0].ordem, 0);
    assert.equal(r.dados.data[1].id, areaGeralId);
    assert.equal(r.dados.data[1].ordem, 1);
  });

  it('recusa reordenar com uma lista que não é exatamente o conjunto de áreas', async () => {
    const r = await req(`/auditorias/${auditoriaId}/areas/reordenar`, {
      metodo: 'PUT',
      corpo: { area_ids: [areaGeralId] },
    });
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'ORDEM_INCOMPLETA');
  });
});

describe('guardas de transição', () => {
  it('não agenda sem auditor e devolve a pendência identificada', async () => {
    const r = await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.detalhes.pendencias[0].codigo, 'SEM_AUDITOR');
  });

  it('não inicia sem saldo nem equipe', async () => {
    const r = await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });
    assert.ok(r.status === 409 || r.status === 422, `esperado 409/422, veio ${r.status}`);
    const codigos = (r.dados.error.detalhes?.pendencias ?? []).map((x) => x.codigo);
    assert.ok(codigos.includes('SEM_SNAPSHOT'), `faltou SEM_SNAPSHOT em ${codigos}`);
  });

  it('cancelamento exige motivo com pelo menos 20 caracteres', async () => {
    const r = await req(`/auditorias/${auditoriaId}/cancelar`, {
      metodo: 'POST',
      corpo: { motivo: 'curto' },
    });
    assert.equal(r.status, 400);
  });
});

describe('equipe — RN-36 autoauditoria', () => {
  it('bloqueia o responsável pela loja como auditor dela', async () => {
    const gerente = await criarUsuario(PERFIS.GESTOR_LOJA, { tipo: 'LOJA', id: lojaId });

    for (const papel of ['AUDITOR', 'GESTOR', 'OBSERVADOR']) {
      const r = await req(`/auditorias/${auditoriaId}/participantes`, {
        metodo: 'POST',
        corpo: { usuario_id: gerente.id, papel },
      });
      assert.equal(r.status, 422, papel);
      assert.equal(r.dados.error.codigo, 'PAPEL_INVALIDO_GESTOR_LOJA', papel);
    }

    // O mesmo usuário pode acompanhar como responsável da loja.
    const comoResponsavel = await req(`/auditorias/${auditoriaId}/participantes`, {
      metodo: 'POST',
      corpo: { usuario_id: gerente.id, papel: 'RESPONSAVEL_LOJA' },
    });
    assert.equal(comoResponsavel.status, 201);
  });

  it('agenda depois de incluir um auditor', async () => {
    const auditor = await criarUsuario(PERFIS.AUDITOR);
    await req(`/auditorias/${auditoriaId}/participantes`, {
      metodo: 'POST',
      corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
    });

    const r = await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });
    assert.equal(r.dados.status, 'AGENDADA');
  });
});

describe('importação do saldo', () => {
  let importacaoId;

  it('detecta as colunas e sugere o mapeamento sem confundir "Total a Custo"', async () => {
    const r = await req(`/auditorias/${auditoriaId}/importacoes`, {
      metodo: 'POST',
      form: planilha([
        'CODIGO;DESCRICAO;ESTOQUE;CUSTO;PRECO DE VENDA;TOTAL A CUSTO',
        `IP1-${sufixo};Produto IP1;10;R$ 45,50;89,90;455,00`,
        `IP2-${sufixo};Produto IP2;100;3,20;7,50;320,00`,
        `IP3-${sufixo};Produto novo;5;12,00;29,90;60,00`,
      ]),
    });

    assert.equal(r.status, 201);
    assert.equal(r.dados.mapeamento_sugerido.CODIGO, 'codigo_produto');
    assert.equal(r.dados.mapeamento_sugerido.ESTOQUE, 'quantidade');
    assert.equal(r.dados.mapeamento_sugerido.CUSTO, 'custo_unitario');
    assert.ok(
      r.dados.colunas_nao_mapeadas.includes('TOTAL A CUSTO'),
      'coluna de valor total não pode ser confundida com quantidade ou custo',
    );
    assert.equal(r.dados.separador_decimal_sugerido, ',');
    importacaoId = r.dados.importacao.id;
  });

  it('recusa aplicar antes de validar', async () => {
    const r = await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/aplicar`, {
      metodo: 'POST',
    });
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'IMPORTACAO_NAO_VALIDADA');
  });

  it('recusa mapeamento sem campo obrigatório', async () => {
    const r = await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/validar`, {
      metodo: 'POST',
      corpo: { mapeamento: { DESCRICAO: 'descricao' } },
    });
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'MAPEAMENTO_INVALIDO');
  });

  it('valida e avisa sobre produto não cadastrado sem bloquear (RN-04)', async () => {
    const r = await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/validar`, {
      metodo: 'POST',
      corpo: {
        mapeamento: {
          CODIGO: 'codigo_produto', DESCRICAO: 'descricao', ESTOQUE: 'quantidade',
          CUSTO: 'custo_unitario', 'PRECO DE VENDA': 'preco_venda',
        },
        separador_decimal: ',',
      },
    });

    assert.equal(r.dados.pode_aplicar, true);
    assert.equal(r.dados.linhas_validas, 3);
    assert.equal(r.dados.resumo.total_erros, 0);
    assert.equal(r.dados.produtos_nao_cadastrados, 1);
  });

  it('prévia de linhas mostra as 3 linhas, com o produto não cadastrado como aviso', async () => {
    const r = await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/linhas`);

    assert.equal(r.status, 200);
    assert.equal(r.dados.data.length, 3);
    assert.equal(r.dados.meta.tem_mais, false);

    const ip3 = r.dados.data.find((l) => l.codigo_produto === `IP3-${sufixo}`);
    assert.equal(ip3.situacao, 'AVISO');
    assert.ok(ip3.mensagens.some((m) => m.codigo === 'PRODUTO_NAO_CADASTRADO'));

    // IP1/IP2 já estão cadastrados (criados no `before()`), mas com a
    // descrição "Produto IP1-<sufixo>"; a planilha usa "Produto IP1" sem o
    // sufixo — diverge do cadastro, então também viram AVISO
    // (DESCRICAO_DIVERGENTE), não bloqueiam. O campo mapeado continua
    // preenchido mesmo com aviso.
    const ip1 = r.dados.data.find((l) => l.codigo_produto === `IP1-${sufixo}`);
    assert.equal(ip1.situacao, 'AVISO');
    assert.ok(ip1.mensagens.some((m) => m.codigo === 'DESCRICAO_DIVERGENTE'));
    assert.equal(Number(ip1.quantidade), 10);

    // busca filtra por código/descrição
    const busca = await req(
      `/auditorias/${auditoriaId}/importacoes/${importacaoId}/linhas?busca=${encodeURIComponent(`IP3-${sufixo}`)}`,
    );
    assert.equal(busca.dados.data.length, 1);

    // filtro de situação — as 3 linhas têm algum aviso, nenhuma erro
    const soAvisos = await req(
      `/auditorias/${auditoriaId}/importacoes/${importacaoId}/linhas?situacao=AVISO`,
    );
    assert.equal(soAvisos.dados.data.length, 3);
    const soErros = await req(
      `/auditorias/${auditoriaId}/importacoes/${importacaoId}/linhas?situacao=ERRO`,
    );
    assert.equal(soErros.dados.data.length, 0);
  });

  it('aplica, cria o produto ausente e calcula os totais', async () => {
    const r = await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/aplicar`, {
      metodo: 'POST',
    });

    assert.equal(r.status, 200);
    assert.equal(r.dados.snapshot.versao, 1);
    assert.equal(r.dados.snapshot.total_skus, 3);
    assert.equal(r.dados.produtos_criados, 1);
    assert.equal(r.dados.itens_ignorados, 0);

    // 10×45,50 + 100×3,20 + 5×12,00 = 455 + 320 + 60
    assert.equal(Number(r.dados.snapshot.total_valor_custo), 835);
    assert.equal(r.dados.snapshot.hash.length, 64);

    const auditoria = await req(`/auditorias/${auditoriaId}`);
    assert.equal(auditoria.dados.status, 'PREPARANDO');
    assert.equal(auditoria.dados.snapshot.congelado_em, null);
  });

  it('rejeita arquivo com erros e identifica cada linha', async () => {
    const loja2 = await req('/lojas', {
      metodo: 'POST',
      corpo: dadosLoja(`IE${sufixo}`, `Loja Erros ${sufixo}`),
    });
    criados.lojas.push(loja2.dados.id);

    const aud2 = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: loja2.dados.id, data_prevista: '2026-09-16' },
    });
    criados.auditorias.push(aud2.dados.id);

    const auditor = await criarUsuario(PERFIS.AUDITOR);
    await req(`/auditorias/${aud2.dados.id}/participantes`, {
      metodo: 'POST',
      corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
    });
    await req(`/auditorias/${aud2.dados.id}/agendar`, { metodo: 'POST' });

    const envio = await req(`/auditorias/${aud2.dados.id}/importacoes`, {
      metodo: 'POST',
      form: planilha([
        'CODIGO;SALDO;CUSTO',
        `E1-${sufixo};abc;10,00`,
        `E2-${sufixo};-5;10,00`,
        `E1-${sufixo};10;10,00`,
        ';10;10,00',
        `E3-${sufixo};10;-3,00`,
      ], 'ruim.csv'),
    });

    const validacao = await req(
      `/auditorias/${aud2.dados.id}/importacoes/${envio.dados.importacao.id}/validar`,
      {
        metodo: 'POST',
        corpo: {
          mapeamento: { CODIGO: 'codigo_produto', SALDO: 'quantidade', CUSTO: 'custo_unitario' },
        },
      },
    );

    assert.equal(validacao.dados.pode_aplicar, false);
    const porCodigo = validacao.dados.resumo.por_codigo;
    assert.equal(porCodigo.QTD_INVALIDA, 1);
    assert.equal(porCodigo.QTD_NEGATIVA, undefined, 'saldo negativo é ignorado, não erro');
    assert.equal(validacao.dados.linhas_ignoradas_sem_saldo, 1);
    assert.equal(porCodigo.CODIGO_DUPLICADO, 1);
    assert.equal(porCodigo.CODIGO_VAZIO, 1);
    assert.equal(porCodigo.CUSTO_NEGATIVO, 1);

    const ocorrencias = await req(
      `/auditorias/${aud2.dados.id}/importacoes/${envio.dados.importacao.id}/ocorrencias?severidade=ERRO`,
    );
    assert.equal(ocorrencias.dados.data.length, 4);
    assert.ok(ocorrencias.dados.data.every((o) => o.linha_numero > 0));

    // As 4 linhas com problema viraram ERRO na prévia também — nenhuma delas
    // produziu item válido; a de saldo negativo é ignorada e nem aparece.
    const linhas = await req(
      `/auditorias/${aud2.dados.id}/importacoes/${envio.dados.importacao.id}/linhas`,
    );
    assert.equal(linhas.dados.data.length, 4);
    assert.ok(linhas.dados.data.every((l) => l.situacao === 'ERRO'));
    assert.ok(linhas.dados.data.every((l) => l.codigo_produto === null),
      'linha que nunca virou item não deve ter campo mapeado preenchido');

    // ordenar=situacao_problemas com filtro por página pequena — confere que o
    // cursor keyset (expressão + id) não perde nem repete linha.
    const primeira = await req(
      `/auditorias/${aud2.dados.id}/importacoes/${envio.dados.importacao.id}/linhas`
      + '?ordenar=situacao_problemas&limit=2',
    );
    assert.equal(primeira.dados.data.length, 2);
    assert.ok(primeira.dados.meta.cursor);
    const segunda = await req(
      `/auditorias/${aud2.dados.id}/importacoes/${envio.dados.importacao.id}/linhas`
      + `?ordenar=situacao_problemas&limit=2&cursor=${encodeURIComponent(primeira.dados.meta.cursor)}`,
    );
    const vistos = new Set([...primeira.dados.data, ...segunda.dados.data].map((l) => l.linha_numero));
    assert.equal(vistos.size, 4, 'as duas páginas juntas não podem repetir nem pular linha');

    await req(`/auditorias/${aud2.dados.id}/cancelar`, {
      metodo: 'POST',
      corpo: { motivo: 'Auditoria criada apenas para o teste automatizado de validacao' },
    });
  });

  it('quem não tem auditoria.importar (Gestor de Loja) não acessa a prévia de linhas', async () => {
    const auditor = await criarUsuario(PERFIS.GESTOR_LOJA);
    const loginAuditor = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: auditor.email, senha: SENHA }),
    });
    const tokenAuditor = (await loginAuditor.json()).access_token;

    const r = await fetch(`${base}/auditorias/${auditoriaId}/importacoes/${importacaoId}/linhas`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${tokenAuditor}` },
    });
    assert.equal(r.status, 403);
  });

  it('recusa importacaoId de outra auditoria (IDOR)', async () => {
    const loja3 = await req('/lojas', {
      metodo: 'POST',
      corpo: dadosLoja(`IO${sufixo}`, `Loja IDOR ${sufixo}`),
    });
    criados.lojas.push(loja3.dados.id);

    const aud3 = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: loja3.dados.id, data_prevista: '2026-09-17', descricao: 'Outra auditoria' },
    });
    criados.auditorias.push(aud3.dados.id);

    // importacaoId pertence a `auditoriaId`, não a `aud3` — o service tem que
    // recusar mesmo com um importacaoId válido em outra auditoria.
    const r = await req(`/auditorias/${aud3.dados.id}/importacoes/${importacaoId}/linhas`);
    assert.equal(r.status, 404);
  });
});

describe('auditoria cíclica por categoria (Fase 8+, Q2)', () => {
  let lojaCicloId;
  let auditoriaCicloId;

  before(async () => {
    const loja = await req('/lojas', {
      metodo: 'POST',
      corpo: dadosLoja(`IC${sufixo}`, `Loja Ciclo ${sufixo}`),
    });
    lojaCicloId = loja.dados.id;
    criados.lojas.push(lojaCicloId);

    for (const [codigo, categoria] of [
      [`CB-${sufixo}`, 'BEBIDAS'],
      [`CL-${sufixo}`, 'LIMPEZA'],
    ]) {
      const p = await req('/produtos', {
        metodo: 'POST',
        corpo: { codigo_produto: codigo, descricao: `Produto ${codigo}`, categoria, loja_id: lojaCicloId },
      });
      criados.produtos.push(p.dados.id);
    }
  });

  it('recusa criar CICLICA sem categoria', async () => {
    const r = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: lojaCicloId, tipo: 'CICLICA', data_prevista: '2026-09-15' },
    });
    assert.equal(r.status, 400);
  });

  it('recusa GERAL com categorias preenchidas', async () => {
    const r = await req('/auditorias', {
      metodo: 'POST',
      corpo: {
        loja_id: lojaCicloId, tipo: 'GERAL', categorias: ['BEBIDAS'], data_prevista: '2026-09-15',
      },
    });
    assert.equal(r.status, 400);
  });

  it('recusa categoria sem produto ativo cadastrado', async () => {
    const r = await req('/auditorias', {
      metodo: 'POST',
      corpo: {
        loja_id: lojaCicloId, tipo: 'CICLICA', categorias: ['CATEGORIA_INEXISTENTE'],
        data_prevista: '2026-09-15',
      },
    });
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'CATEGORIA_SEM_PRODUTOS');
  });

  it('cria a auditoria cíclica com o recorte de categorias', async () => {
    const r = await req('/auditorias', {
      metodo: 'POST',
      corpo: {
        loja_id: lojaCicloId, tipo: 'CICLICA', categorias: ['BEBIDAS'], data_prevista: '2026-09-15',
      },
    });
    assert.equal(r.status, 201);
    assert.equal(r.dados.tipo, 'CICLICA');
    assert.deepEqual(r.dados.categorias, ['BEBIDAS']);
    auditoriaCicloId = r.dados.id;
    criados.auditorias.push(auditoriaCicloId);

    const auditor = await criarUsuario(PERFIS.AUDITOR);
    await req(`/auditorias/${auditoriaCicloId}/participantes`, {
      metodo: 'POST',
      corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
    });
    await req(`/auditorias/${auditoriaCicloId}/agendar`, { metodo: 'POST' });
  });

  it('a importação só traz para o snapshot os itens da categoria selecionada', async () => {
    const envio = await req(`/auditorias/${auditoriaCicloId}/importacoes`, {
      metodo: 'POST',
      form: planilha([
        'CODIGO;ESTOQUE;CUSTO',
        `CB-${sufixo};10;5,00`, // BEBIDAS — entra
        `CL-${sufixo};20;3,00`, // LIMPEZA — fica de fora do recorte
        `CN-${sufixo};7;9,00`, // desconhecido — criado sem categoria, também fica de fora
      ]),
    });

    await req(`/auditorias/${auditoriaCicloId}/importacoes/${envio.dados.importacao.id}/validar`, {
      metodo: 'POST',
      corpo: {
        mapeamento: { CODIGO: 'codigo_produto', ESTOQUE: 'quantidade', CUSTO: 'custo_unitario' },
        separador_decimal: ',',
      },
    });

    const aplicado = await req(
      `/auditorias/${auditoriaCicloId}/importacoes/${envio.dados.importacao.id}/aplicar`,
      { metodo: 'POST' },
    );

    assert.equal(aplicado.status, 200);
    assert.equal(aplicado.dados.snapshot.total_skus, 1);
    assert.equal(aplicado.dados.itens_fora_categoria, 2);

    const produto = await req(`/produtos/resolver/CN-${sufixo}?loja_id=${lojaCicloId}`);
    criados.produtos.push(produto.dados.produto_id);
  });
});

describe('início da auditoria — congelamento (RN-05, RN-06)', () => {
  it('congela snapshot e parâmetros na mesma transação', async () => {
    const r = await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });

    assert.equal(r.status, 200);
    assert.equal(r.dados.status, 'EM_CONTAGEM');
    assert.notEqual(r.dados.snapshot.congelado_em, null);
    assert.equal(r.dados.parametros_congelados.parametros['contagem.maximo_contagens'], 3);
    assert.equal(
      r.dados.parametros_congelados.criticidades.length,
      4,
      'as faixas de criticidade precisam ir junto: alterá-las depois não pode reclassificar esta auditoria',
    );
  });

  it('o banco recusa alterar item de snapshot congelado', async () => {
    const { rows } = await query(
      `SELECT i.id FROM auditoria_snapshot_itens i
         JOIN auditoria_snapshots s ON s.id = i.snapshot_id
        WHERE s.auditoria_id = $1 LIMIT 1`,
      [auditoriaId],
    );

    await assert.rejects(
      () => query('UPDATE auditoria_snapshot_itens SET quantidade = 999 WHERE id = $1', [rows[0].id]),
      /SNAPSHOT_CONGELADO/,
      'o trigger precisa barrar até um UPDATE direto no banco',
    );
  });

  it('o banco recusa descongelar o snapshot', async () => {
    await assert.rejects(
      () =>
        query('UPDATE auditoria_snapshots SET congelado_em = NULL WHERE auditoria_id = $1', [
          auditoriaId,
        ]),
      /SNAPSHOT_CONGELADO/,
    );
  });

  it('recusa reimportação depois do início', async () => {
    const r = await req(`/auditorias/${auditoriaId}/importacoes`, {
      metodo: 'POST',
      form: planilha(['CODIGO;ESTOQUE', 'X;1'], 'tarde.csv'),
    });
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'IMPORTACAO_FORA_DE_JANELA');
  });

  it('recusa editar o cabeçalho depois do início', async () => {
    const r = await req(`/auditorias/${auditoriaId}`, {
      metodo: 'PUT',
      corpo: { descricao: 'tentativa tardia' },
    });
    assert.equal(r.status, 422);
  });

  it('registra o histórico completo com o hash do snapshot', async () => {
    const r = await req(`/auditorias/${auditoriaId}/historico-status`);
    const transicoes = r.dados.data.map((h) => `${h.status_anterior}->${h.status_novo}`);

    assert.deepEqual(transicoes, [
      'RASCUNHO->AGENDADA',
      'AGENDADA->PREPARANDO',
      'PREPARANDO->EM_CONTAGEM',
    ]);
    assert.equal(typeof r.dados.data[2].metadados.snapshot_hash, 'string');
  });

  it('o histórico de status é imutável', async () => {
    await assert.rejects(
      () =>
        query('UPDATE auditoria_status_historico SET status_novo = $1 WHERE auditoria_id = $2', [
          'FINALIZADA',
          auditoriaId,
        ]),
      /REGISTRO_IMUTAVEL/,
    );
  });
});

describe('iniciar setor (S03)', () => {
  // Depois de "reordena as áreas" (S02), a ordem é [areaExtraId, areaGeralId]
  // — é exatamente essa ordem que a regra de sequência usa aqui.
  it('recusa iniciar o segundo setor antes do primeiro estar concluído', async () => {
    const r = await req(`/auditorias/${auditoriaId}/areas/${areaGeralId}/iniciar`, {
      metodo: 'POST',
    });
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'SETOR_FORA_DE_ORDEM');
  });

  it('inicia o primeiro setor da ordem (PENDENTE -> EM_CONTAGEM)', async () => {
    const r = await req(`/auditorias/${auditoriaId}/areas/${areaExtraId}/iniciar`, {
      metodo: 'POST',
    });
    assert.equal(r.status, 200);
    assert.equal(r.dados.data.find((a) => a.id === areaExtraId).status, 'EM_CONTAGEM');
  });

  it('recusa iniciar de novo um setor que já está EM_CONTAGEM', async () => {
    const r = await req(`/auditorias/${auditoriaId}/areas/${areaExtraId}/iniciar`, {
      metodo: 'POST',
    });
    assert.equal(r.status, 404);
  });

  it('ainda recusa o segundo setor: o primeiro está EM_CONTAGEM, não CONCLUIDA', async () => {
    const r = await req(`/auditorias/${auditoriaId}/areas/${areaGeralId}/iniciar`, {
      metodo: 'POST',
    });
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'SETOR_FORA_DE_ORDEM');
  });

  it('libera o segundo setor depois que o primeiro é concluído', async () => {
    const concluir = await req(`/auditorias/${auditoriaId}/areas/${areaExtraId}/concluir`, {
      metodo: 'POST',
    });
    assert.equal(concluir.status, 200);

    const r = await req(`/auditorias/${auditoriaId}/areas/${areaGeralId}/iniciar`, {
      metodo: 'POST',
    });
    assert.equal(r.status, 200);
    assert.equal(r.dados.data.find((a) => a.id === areaGeralId).status, 'EM_CONTAGEM');
  });
});

describe('listagem — conformidade e auditor (Central de Auditoria)', () => {
  it('devolve conformidade null e o auditor da equipe para uma auditoria ainda em contagem', async () => {
    const r = await req('/auditorias', { metodo: 'GET' });
    assert.equal(r.status, 200);

    const linha = r.dados.data.find((a) => a.id === String(auditoriaId));
    assert.ok(linha, 'a auditoria criada no início do arquivo precisa aparecer na listagem');

    // Ainda EM_CONTAGEM: `auditoria_indicadores` só é preenchida no
    // encerramento (RN-31) — o campo precisa existir e valer `null`, nunca 0
    // ou ausente, para a tela não confundir "não apurado" com "zero por cento".
    assert.equal(linha.conformidade, null);

    // O auditor incluído em "agenda depois de incluir um auditor" precisa
    // aparecer aqui — mesmo critério de papel que `centralRepo.operacao` usa
    // (ativo AND papel = 'AUDITOR').
    assert.ok(linha.auditor, 'esperava um auditor resolvido pelo LEFT JOIN LATERAL');
    assert.equal(typeof linha.auditor.id, 'string');
    assert.equal(typeof linha.auditor.nome, 'string');
  });

  it('uma auditoria com dois auditores aparece UMA única vez na listagem (não multiplica linha)', async () => {
    const loja = await req('/lojas', {
      metodo: 'POST',
      corpo: dadosLoja(`IT2${sufixo}`, `Loja Dois Auditores ${sufixo}`),
    });
    const lojaDoisId = loja.dados.id;
    criados.lojas.push(lojaDoisId);

    const nova = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: lojaDoisId, data_prevista: '2026-09-21', descricao: 'Dois auditores' },
    });
    const id = nova.dados.id;
    criados.auditorias.push(id);

    const auditor1 = await criarUsuario(PERFIS.AUDITOR);
    const auditor2 = await criarUsuario(PERFIS.AUDITOR);
    await req(`/auditorias/${id}/participantes`, {
      metodo: 'POST',
      corpo: { usuario_id: auditor1.id, papel: 'AUDITOR' },
    });
    await req(`/auditorias/${id}/participantes`, {
      metodo: 'POST',
      corpo: { usuario_id: auditor2.id, papel: 'AUDITOR' },
    });

    const r = await req('/auditorias', { metodo: 'GET' });
    const linhas = r.dados.data.filter((a) => a.id === String(id));

    assert.equal(linhas.length, 1, 'o LEFT JOIN LATERAL sem LIMIT 1 duplicaria esta linha');
    // Determinístico: o primeiro auditor incluído (ORDER BY ap.id), sempre o
    // mesmo entre chamadas — não "qualquer um dos dois".
    assert.equal(linhas[0].auditor.id, String(auditor1.id));
  });

  it('o detalhe da auditoria NÃO traz conformidade nem auditor (o serializer é compartilhado)', async () => {
    const r = await req(`/auditorias/${auditoriaId}`);
    assert.equal(r.status, 200);

    // `buscarPorId` não seleciona `acuracidade_sku` nem o auditor — a guarda
    // `!== undefined` no serializer precisa manter os dois campos FORA da
    // resposta aqui, e não devolver `null` como se tivessem sido apurados.
    assert.equal('conformidade' in r.dados, false);
    assert.equal('auditor' in r.dados, false);
  });
});

describe('criação com equipe e importação antes de agendar', () => {
  it('nasce AGENDADA quando o cadastro já traz ao menos um auditor', async () => {
    const loja = await req('/lojas', {
      metodo: 'POST',
      corpo: dadosLoja(`IQ${sufixo}`, `Loja Equipe ${sufixo}`),
    });
    criados.lojas.push(loja.dados.id);
    const auditor = await criarUsuario(PERFIS.AUDITOR);

    const r = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: loja.dados.id, data_prevista: '2026-09-20', auditores: [auditor.id] },
    });
    assert.equal(r.status, 201);
    assert.equal(r.dados.status, 'AGENDADA');
    criados.auditorias.push(r.dados.id);

    const detalhe = await req(`/auditorias/${r.dados.id}`);
    const papeis = detalhe.dados.participantes.map((p) => `${p.papel}:${p.usuario.id}`);
    assert.ok(papeis.includes(`AUDITOR:${auditor.id}`), 'auditor informado entra na equipe');

    const historico = await req(`/auditorias/${r.dados.id}/historico-status`);
    assert.deepEqual(
      historico.dados.data.map((h) => `${h.status_anterior}->${h.status_novo}`),
      ['RASCUNHO->AGENDADA'],
    );
  });

  it('recusa a criação inteira se um auditor informado é o responsável pela loja (RN-36)', async () => {
    const loja = await req('/lojas', {
      metodo: 'POST',
      corpo: dadosLoja(`IR${sufixo}`, `Loja Recusa ${sufixo}`),
    });
    criados.lojas.push(loja.dados.id);
    const gerente = await criarUsuario(PERFIS.GESTOR_LOJA, { tipo: 'LOJA', id: loja.dados.id });

    const r = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: loja.dados.id, data_prevista: '2026-09-20', auditores: [gerente.id] },
    });
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'PAPEL_INVALIDO_GESTOR_LOJA');

    const lista = await req(`/auditorias?loja_id=${loja.dados.id}`);
    assert.equal(lista.dados.data.length, 0, 'nenhuma auditoria pode ter sido criada');
  });

  it('importa o saldo em RASCUNHO e vai direto para PREPARANDO; iniciar ainda exige auditor', async () => {
    const loja = await req('/lojas', {
      metodo: 'POST',
      corpo: dadosLoja(`IS${sufixo}`, `Loja Saldo ${sufixo}`),
    });
    criados.lojas.push(loja.dados.id);

    const aud = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: loja.dados.id, data_prevista: '2026-09-21' },
    });
    assert.equal(aud.dados.status, 'RASCUNHO');
    criados.auditorias.push(aud.dados.id);

    const envio = await req(`/auditorias/${aud.dados.id}/importacoes`, {
      metodo: 'POST',
      form: planilha(['CODIGO;ESTOQUE;CUSTO', `IS1-${sufixo};4;2,50`], 'rascunho.csv'),
    });
    assert.equal(envio.status, 201);
    const importacaoId = envio.dados.importacao.id;

    const validacao = await req(`/auditorias/${aud.dados.id}/importacoes/${importacaoId}/validar`, {
      metodo: 'POST',
      corpo: {
        mapeamento: { CODIGO: 'codigo_produto', ESTOQUE: 'quantidade', CUSTO: 'custo_unitario' },
        separador_decimal: ',',
      },
    });
    assert.equal(validacao.dados.pode_aplicar, true);

    const aplicada = await req(`/auditorias/${aud.dados.id}/importacoes/${importacaoId}/aplicar`, {
      metodo: 'POST',
    });
    assert.equal(aplicada.status, 200);

    const depois = await req(`/auditorias/${aud.dados.id}`);
    assert.equal(depois.dados.status, 'PREPARANDO');

    const historico = await req(`/auditorias/${aud.dados.id}/historico-status`);
    assert.deepEqual(
      historico.dados.data.map((h) => `${h.status_anterior}->${h.status_novo}`),
      ['RASCUNHO->PREPARANDO'],
    );

    const inicio = await req(`/auditorias/${aud.dados.id}/iniciar`, { metodo: 'POST' });
    assert.equal(inicio.status, 422);
    assert.ok(
      inicio.dados.error.detalhes.pendencias.some((p) => p.codigo === 'SEM_AUDITOR'),
      'sem auditor na equipe a contagem não começa',
    );
  });
});
