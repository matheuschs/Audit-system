import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';
import produtoRepo from '../../src/repositories/produto.repository.js';
import { CAMPOS } from '../../src/services/cadastro/colunasProduto.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * Importação em massa de SKUs (aba Produtos).
 *
 * Os testes exercitam o fluxo pela API de verdade — upload multipart incluído —
 * porque o que precisa ser provado aqui não é a função de validação isolada, e
 * sim que permissão, transação e índice único do Postgres se comportam juntos.
 *
 * Os EANs usados são calculados no próprio arquivo (`comDigito`) em vez de
 * escritos à mão: um dígito verificador digitado errado num fixture faria o
 * teste falhar por motivo diferente do que ele investiga.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8).toUpperCase();

let servidor;
let base;
let token;
let tokenAuditor;
let lojaId;
let regionalId;
let marcaId;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

// EANs fixos colidiam com os produtos que uma execução anterior deixou no banco de desenvolvimento
// (o EAN ativo aponta para um único produto): cada execução usa os seus.
const PREFIXO_EAN = String(Date.now()).slice(-8);

/** Completa um GTIN com o dígito verificador correto (mod-10 GS1). */
function comDigito(prefixo) {
  let acumulado = 0;
  let peso = 3;
  for (let i = prefixo.length - 1; i >= 0; i -= 1) {
    acumulado += Number(prefixo[i]) * peso;
    peso = peso === 3 ? 1 : 3;
  }
  return `${prefixo}${(10 - (acumulado % 10)) % 10}`;
}

const CABECALHO = 'SKU;Nome do produto;EAN/GTIN;Categoria;Unidade';

function csv(linhas, cabecalho = CABECALHO) {
  return [cabecalho, ...linhas].join('\n');
}

async function enviar(conteudo, { nome = 'produtos.csv', comoAuditor = false, somenteComEstoque } = {}) {
  const form = new FormData();
  form.append('arquivo', new File([conteudo], nome, { type: 'text/csv' }));
  if (somenteComEstoque !== undefined) form.append('somente_com_estoque', String(somenteComEstoque));

  const resposta = await fetch(`${base}/produtos/importacoes`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${comoAuditor ? tokenAuditor : token}` },
    body: form,
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function confirmar(importacaoId, { comoAuditor = false } = {}) {
  const resposta = await fetch(`${base}/produtos/importacoes/${importacaoId}/confirmar`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${comoAuditor ? tokenAuditor : token}` },
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil) {
  const email = `imp.${randomUUID().slice(0, 8)}@exemplo.local`;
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

// Loja ATIVA (default do repository) exige código/nome/CNPJ/regional/marca/
// cidade/UF — ver lojaValidator.js.
async function criarLoja() {
  const r = await fetch(`${base}/lojas`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      codigo_loja: `IMP${sufixo}`,
      nome_loja: `Loja Importação ${sufixo}`,
      cnpj: cnpjTeste(`imp-${sufixo}`),
      regional_id: regionalId,
      marca_id: marcaId,
      cidade: 'São Paulo',
      estado: 'SP',
      lider_responsavel: 'Responsável Teste',
    }),
  });
  return (await r.json()).id;
}

function buscarProduto(codigo) {
  return produtoRepo.buscarPorCodigo(codigo);
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  token = await entrar(admin.email);

  const auditor = await criarUsuario(PERFIS.AUDITOR);
  tokenAuditor = await entrar(auditor.email);

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`IMP${sufixo}`, `Regional Importação ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`IMPM${sufixo}`, `Marca Importação ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  lojaId = await criarLoja();
  criados.lojas.push(lojaId);
});

after(async () => {
  // Os 1.200 SKUs de massa saem numa só instrução (sem EAN nem vínculo): pela limpeza geral, que
  // apaga por `created_by`, o teardown passava de 5 minutos e deixava os produtos no banco.
  await query('DELETE FROM produtos WHERE codigo_produto LIKE $1', [`MASSA%-${sufixo}`]).catch(() => {});
  await limparMassaDeTeste(criados);
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('Importação de SKUs — permissão', () => {
  it('Auditor não importa: tem produto.listar, não tem produto.importar', async () => {
    const r = await enviar(csv([`AUD-${sufixo};Produto do auditor;;;UN`]), { comoAuditor: true });
    assert.equal(r.status, 403);
    assert.equal(r.dados.error.codigo, 'NAO_AUTORIZADO');
  });

  it('Auditor não confirma importação alheia', async () => {
    const envio = await enviar(csv([`PERM-${sufixo};Produto de permissão;;;UN`]));
    assert.equal(envio.status, 201);

    const r = await confirmar(envio.dados.importacao.id, { comoAuditor: true });
    assert.equal(r.status, 403);

    // E o produto continua não existindo: negar na API não pode ter gravado nada.
    assert.equal(await buscarProduto(`PERM-${sufixo}`), null);
  });

  it('Auditor não baixa o modelo de importação', async () => {
    const r = await fetch(`${base}/produtos/importacoes/modelo`, {
      headers: { Authorization: `Bearer ${tokenAuditor}` },
    });
    assert.equal(r.status, 403);
  });
});

describe('Importação de SKUs — sessão tem dono e expira (L5-02)', () => {
  it('outro usuário que também importa não confirma a sessão alheia: 404 e nada gravado', async () => {
    const outro = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    const tokenOutro = await entrar(outro.email);

    // Dono é o Gestor de Auditoria; o Admin (que administra) também confirma, o outro Gestor não.
    const envio = await fetch(`${base}/produtos/importacoes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenOutro}` },
      body: (() => {
        const f = new FormData();
        f.append('arquivo', new File([csv([`DONO-${sufixo};Produto do dono;;;UN`])], 'dono.csv', { type: 'text/csv' }));
        return f;
      })(),
    });
    assert.equal(envio.status, 201);
    const id = (await envio.json()).importacao.id;

    const intruso = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    const tokenIntruso = await entrar(intruso.email);
    const r = await fetch(`${base}/produtos/importacoes/${id}/confirmar`, {
      method: 'POST', headers: { Authorization: `Bearer ${tokenIntruso}` },
    });
    assert.equal(r.status, 404);
    assert.equal(await buscarProduto(`DONO-${sufixo}`), null);

    const dono = await fetch(`${base}/produtos/importacoes/${id}/confirmar`, {
      method: 'POST', headers: { Authorization: `Bearer ${tokenOutro}` },
    });
    assert.equal(dono.status, 200);
    assert.ok(await buscarProduto(`DONO-${sufixo}`));
    criados.produtos.push((await buscarProduto(`DONO-${sufixo}`)).id);
  });

  it('quem administra confirma a sessão de outro, desde que ela tenha dono', async () => {
    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    const tokenGestor = await entrar(gestor.email);
    const f = new FormData();
    f.append('arquivo', new File([csv([`ADM-${sufixo};Produto do admin;;;UN`])], 'adm.csv', { type: 'text/csv' }));
    const envio = await fetch(`${base}/produtos/importacoes`, {
      method: 'POST', headers: { Authorization: `Bearer ${tokenGestor}` }, body: f,
    });
    const id = (await envio.json()).importacao.id;

    const r = await confirmar(id);
    assert.equal(r.status, 200);
    criados.produtos.push((await buscarProduto(`ADM-${sufixo}`)).id);
  });

  it('sessão com mais de 24 h é recusada como expirada e não grava nada', async () => {
    const envio = await enviar(csv([`VELHA-${sufixo};Produto de sessão velha;;;UN`]));
    const id = envio.dados.importacao.id;
    await query(`UPDATE produto_importacoes SET created_at = now() - interval '25 hours' WHERE id = $1`, [id]);

    const r = await confirmar(id);
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'IMPORTACAO_EXPIRADA');
    assert.equal(await buscarProduto(`VELHA-${sufixo}`), null);
  });

  it('sessão sem dono (anterior a esta regra) é recusada, mesmo para o Admin', async () => {
    const envio = await enviar(csv([`ORFA-${sufixo};Produto de sessão sem dono;;;UN`]));
    const id = envio.dados.importacao.id;
    await query('UPDATE produto_importacoes SET created_by = NULL WHERE id = $1', [id]);

    const r = await confirmar(id);
    assert.equal(r.status, 404);
    assert.equal(await buscarProduto(`ORFA-${sufixo}`), null);
    // Sem dono, o teardown por created_by não a alcança.
    await query('DELETE FROM produto_importacoes WHERE id = $1', [id]);
  });
});

describe('Importação de SKUs — somente o que tem estoque', () => {
  const cab = 'SKU;Nome do produto;Estoque';
  const linhas = [
    `EST1-${sufixo};Com estoque;12,00`,
    `EST2-${sufixo};Estoque zero;0,00`,
    `EST3-${sufixo};Saldo negativo;-3,00`,
    `EST4-${sufixo};Estoque vazio;`,
    `EST5-${sufixo};Estoque com milhar;1.234,50`,
  ];

  it('com a opção ligada, só entra produto com saldo diferente de zero (negativo conta)', async () => {
    const r = await enviar(csv(linhas, cab), { somenteComEstoque: true });
    assert.equal(r.status, 201);
    assert.equal(r.dados.total_linhas, 3, 'sobram 12,00, -3,00 e 1.234,50');
    assert.equal(r.dados.resumo.linhas_sem_estoque, 2, 'zero e vazio ficam de fora');
    assert.equal(r.dados.resumo.somente_com_estoque, true);

    const conf = await confirmar(r.dados.importacao.id);
    assert.equal(conf.status, 200);
    assert.equal(conf.dados.produtos_criados, 3, 'a confirmação relê o arquivo com o MESMO filtro');
    assert.ok(await buscarProduto(`EST1-${sufixo}`));
    assert.ok(await buscarProduto(`EST3-${sufixo}`));
    assert.equal(await buscarProduto(`EST2-${sufixo}`), null, 'estoque zero não vira produto');
    assert.equal(await buscarProduto(`EST4-${sufixo}`), null);
  });

  it('sem a opção, o comportamento de sempre: todas as linhas válidas', async () => {
    const outras = linhas.map((l) => l.replace('EST', 'TDS'));
    const r = await enviar(csv(outras, cab));
    assert.equal(r.status, 201);
    assert.equal(r.dados.total_linhas, 5);
    assert.equal(r.dados.resumo.somente_com_estoque, false);
  });

  it('com a opção ligada e sem a coluna Estoque, recusa em vez de adivinhar', async () => {
    const r = await enviar(csv([`SEM-${sufixo};Sem coluna de estoque`], 'SKU;Nome do produto'), { somenteComEstoque: true });
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'COLUNA_ESTOQUE_AUSENTE');
  });

  it('arquivo em que nada tem estoque diz isso claramente', async () => {
    const r = await enviar(csv([`ZER-${sufixo};Zero;0,00`, `ZER2-${sufixo};Zero 2;0`], cab), { somenteComEstoque: true });
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'ARQUIVO_SEM_LINHAS');
    assert.match(r.dados.error.mensagem, /estoque diferente de zero/);
  });
});

describe('Importação de SKUs — arquivo grande', () => {
  it('aceita mais de 50 mil linhas (o catálogo de uma loja pode passar de 90 mil)', async () => {
    const linhas = Array.from({ length: 60_000 }, (_, i) => `GRD${i}-${sufixo};Produto grande ${i};;;UN`);
    const r = await enviar(csv(linhas));
    assert.equal(r.status, 201);
    assert.equal(r.dados.importacao.total_linhas, 60_000);
  });
});

describe('Importação de SKUs — formato do arquivo', () => {
  it('Arquivo vazio é recusado', async () => {
    const r = await enviar('');
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'ARQUIVO_SEM_CABECALHO');
  });

  it('Só cabeçalho, sem produto, é recusado', async () => {
    const r = await enviar(csv([]));
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'ARQUIVO_SEM_LINHAS');
  });

  it('Coluna obrigatória ausente é recusada e diz qual falta', async () => {
    const r = await enviar(csv([`X-${sufixo};Perfumaria`], 'SKU;Categoria'));
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'COLUNAS_OBRIGATORIAS_AUSENTES');
    assert.deepEqual(r.dados.error.detalhes.faltando, ['Nome do produto']);
  });

  it('.xls (Excel 97-2003) é recusado com instrução de como converter', async () => {
    const r = await enviar(csv([`XLS-${sufixo};Produto antigo;;;UN`]), { nome: 'antigo.xls' });
    assert.equal(r.status, 400);
    assert.match(r.dados.error.detalhes[0].mensagem, /Salvar como/i);
  });

  it('Cabeçalho com sinônimos ("Código", "Descrição", "EAN") é reconhecido', async () => {
    const ean = comDigito(`789${PREFIXO_EAN}1`);
    const r = await enviar(csv(
      [`SIN-${sufixo};Produto por sinônimo;${ean};Perfumaria;UN`],
      'Código;Descrição;EAN;Departamento;Unidade de Medida',
    ));
    assert.equal(r.status, 201);
    assert.equal(r.dados.linhas_novas, 1);
    assert.equal(r.dados.previa[0].codigo_barras, ean);
  });

  it('Coluna de saldo é reconhecida como tal, não silenciosamente descartada', async () => {
    const r = await enviar(csv(
      [`SLD-${sufixo};Produto com saldo;;;UN;42`],
      `${CABECALHO};Quantidade`,
    ));
    assert.equal(r.status, 201);
    assert.deepEqual(r.dados.resumo.colunas_de_saldo, ['Quantidade']);
  });
});

describe('Importação de SKUs — validação linha a linha', () => {
  it('SKU vazio e nome vazio recusam a linha, sem derrubar as boas', async () => {
    const r = await enviar(csv([
      `OK1-${sufixo};Produto válido;;Perfumaria;UN`,
      ';Produto sem SKU;;Perfumaria;UN',
      `SEMNOME-${sufixo};;;Perfumaria;UN`,
    ]));

    assert.equal(r.status, 201);
    assert.equal(r.dados.total_linhas, 3);
    assert.equal(r.dados.linhas_novas, 1);
    assert.equal(r.dados.linhas_erro, 2);
    assert.equal(r.dados.resumo.problemas.SKU_VAZIO, 1);
    assert.equal(r.dados.resumo.problemas.DESCRICAO_VAZIA, 1);
    assert.equal(r.dados.pode_confirmar, true);
  });

  it('SKU duplicado dentro do arquivo recusa a segunda ocorrência e cita a linha', async () => {
    const r = await enviar(csv([
      `DUP-${sufixo};Primeira ocorrência;;;UN`,
      `DUP-${sufixo};Segunda ocorrência;;;UN`,
    ]));

    assert.equal(r.dados.linhas_novas, 1);
    assert.equal(r.dados.linhas_erro, 1);
    const linhaRuim = r.dados.previa.find((l) => l.situacao === 'ERRO');
    assert.match(linhaRuim.mensagens[0].mensagem, /aparece mais de uma vez/);
    assert.match(linhaRuim.mensagens[0].mensagem, /linha 2/);
  });

  it('EAN com dígito verificador errado é importado mesmo assim, com aviso', async () => {
    const r = await enviar(csv([
      // 13 dígitos, formato plausível, último dígito trocado de propósito —
      // é exatamente o erro de digitação que passa despercebido numa planilha.
      `EANRUIM-${sufixo};Produto com EAN torto;7891234567890;;UN`,
    ]));

    assert.equal(r.dados.linhas_erro, 0);
    assert.equal(r.dados.resumo.problemas.EAN_INVALIDO, 1);
    assert.match(r.dados.previa[0].mensagens[0].mensagem, /verificador/i);
  });

  it('EAN com número de dígitos impossível é importado mesmo assim, com aviso', async () => {
    const r = await enviar(csv([`EANCURTO-${sufixo};EAN curto;12345;;UN`]));
    assert.equal(r.dados.linhas_erro, 0);
    assert.match(r.dados.previa[0].mensagens[0].mensagem, /8, 12, 13 ou 14 d/);
  });

  it('EAN repetido no arquivo recusa a segunda linha', async () => {
    const ean = comDigito(`789${PREFIXO_EAN}2`);
    const r = await enviar(csv([
      `EANA-${sufixo};Produto A;${ean};;UN`,
      `EANB-${sufixo};Produto B;${ean};;UN`,
    ]));

    assert.equal(r.dados.linhas_novas, 1);
    assert.equal(r.dados.resumo.problemas.EAN_DUPLICADO_ARQUIVO, 1);
  });

  it('"Crítico" com valor que não é SIM/NÃO recusa a linha', async () => {
    const r = await enviar(csv(
      [`BOOL-${sufixo};Produto crítico?;;;UN;talvez`],
      `${CABECALHO};Crítico`,
    ));
    assert.equal(r.dados.linhas_erro, 1);
    assert.equal(r.dados.resumo.problemas.BOOLEANO_INVALIDO, 1);
  });

  it('Linha com menos colunas que o cabeçalho vira aviso, não erro', async () => {
    const r = await enviar(csv([`CURTA-${sufixo};Produto de linha curta`]));
    assert.equal(r.dados.linhas_novas, 1);
    assert.equal(r.dados.linhas_erro, 0);
    assert.equal(r.dados.previa[0].mensagens[0].severidade, 'AVISO');
  });

  it('Arquivo só com linhas ruins não pode ser confirmado', async () => {
    const envio = await enviar(csv([';Sem SKU;;;UN', ';Também sem SKU;;;UN']));
    assert.equal(envio.dados.pode_confirmar, false);
    assert.equal(envio.dados.importacao.status, 'REJEITADA');

    const r = await confirmar(envio.dados.importacao.id);
    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'IMPORTACAO_NAO_VALIDADA');
  });
});

describe('Importação de SKUs — gravação', () => {
  it('Fluxo completo: valida, pré-visualiza, confirma e grava produto com EAN', async () => {
    const ean = comDigito(`789${PREFIXO_EAN}3`);
    const envio = await enviar(csv([
      `FLUXO1-${sufixo};Perfume Amadeirado 100ml;${ean};Perfumaria;UN`,
      `FLUXO2-${sufixo};Hidratante 400ml;;Dermocosméticos;CX`,
    ]));

    assert.equal(envio.status, 201);
    assert.equal(envio.dados.linhas_novas, 2);
    assert.equal(envio.dados.previa.length, 2);
    assert.equal(envio.dados.previa[0].situacao, 'NOVO');
    assert.equal(envio.dados.importacao.status, 'VALIDADA');
    // O arquivo é guardado com hash: é a prova de origem do cadastro.
    assert.match(envio.dados.importacao.arquivo_hash, /^[0-9a-f]{64}$/);

    // Nada foi gravado ainda — validar não é importar.
    assert.equal(await buscarProduto(`FLUXO1-${sufixo}`), null);

    const r = await confirmar(envio.dados.importacao.id);
    assert.equal(r.status, 200);
    assert.equal(r.dados.produtos_criados, 2);
    assert.equal(r.dados.codigos_barras_criados, 1);
    assert.equal(r.dados.importacao.status, 'APLICADA');

    const produto = await produtoRepo.buscarPorId(
      (await buscarProduto(`FLUXO1-${sufixo}`)).id,
    );
    assert.equal(produto.descricao, 'Perfume Amadeirado 100ml');
    assert.equal(produto.categoria, 'PERFUMARIA'); // RN-65: categoria em maiúsculas
    assert.equal(produto.origem_cadastro, 'IMPORTACAO');
    assert.equal(produto.ativo, true);
    assert.equal(produto.codigos_barras.length, 1);
    assert.equal(produto.codigos_barras[0].codigo_barras, ean);
    assert.equal(produto.codigos_barras[0].tipo, 'EAN13');

    // E o produto passa a resolver na contagem — que é o motivo de existir.
    const resolvido = await produtoRepo.resolverCodigo(ean);
    assert.equal(resolvido.codigo_produto, `FLUXO1-${sufixo}`);

    // Unidade em branco assume UN; a informada é respeitada.
    const segundo = await buscarProduto(`FLUXO2-${sufixo}`);
    assert.equal(segundo.unidade_medida, 'CX');
    // Coluna em branco vira NULL, nunca string vazia: um '' em `categoria`
    // entraria como categoria anônima no seletor da auditoria cíclica.
    assert.equal(segundo.subcategoria, null);
    assert.equal(segundo.fabricante, null);
    assert.equal(segundo.descricao_reduzida, null);
    // `buscarPorCodigo` não traz os códigos de barras; quem traz é `buscarPorId`.
    const segundoCompleto = await produtoRepo.buscarPorId(segundo.id);
    assert.equal(segundoCompleto.codigos_barras.length, 0,
      'linha sem EAN não pode inventar código de barras');
  });

  it('SKU já cadastrado é informado e NÃO sobrescreve o produto existente', async () => {
    const codigo = `EXISTE-${sufixo}`;
    const criacao = await fetch(`${base}/produtos`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        codigo_produto: codigo, descricao: 'Descrição original', categoria: 'Original',
      }),
    });
    criados.produtos.push((await criacao.json()).id);

    const envio = await enviar(csv([
      `${codigo};Descrição NOVA do arquivo;;Categoria NOVA;UN`,
      `NOVOJUNTO-${sufixo};Produto realmente novo;;;UN`,
    ]));

    assert.equal(envio.dados.linhas_existentes, 1);
    assert.equal(envio.dados.linhas_novas, 1);
    const linhaExistente = envio.dados.previa.find((l) => l.codigo_produto === codigo);
    assert.equal(linhaExistente.situacao, 'EXISTENTE');
    assert.match(linhaExistente.mensagens[0].mensagem, /já existe/i);

    const r = await confirmar(envio.dados.importacao.id);
    assert.equal(r.dados.produtos_criados, 1);

    const produto = await buscarProduto(codigo);
    assert.equal(produto.descricao, 'Descrição original');
    assert.equal(produto.categoria, 'Original');

    // Um único produto com esse código: o índice único vale, não houve cópia.
    const { rows } = await query(
      'SELECT count(*)::int AS total FROM produtos WHERE codigo_produto = $1 AND deleted_at IS NULL',
      [codigo],
    );
    assert.equal(rows[0].total, 1);
  });

  it('EAN já vinculado a outro produto recusa a linha e diz de quem é', async () => {
    const ean = comDigito(`789${PREFIXO_EAN}4`);
    const dono = await enviar(csv([`EANDONO-${sufixo};Dono do EAN;${ean};;UN`]));
    await confirmar(dono.dados.importacao.id);

    const r = await enviar(csv([`EANLADRAO-${sufixo};Quer o mesmo EAN;${ean};;UN`]));
    assert.equal(r.dados.linhas_erro, 1);
    assert.equal(r.dados.resumo.problemas.EAN_EM_USO, 1);
    assert.match(r.dados.previa[0].mensagens[0].mensagem, new RegExp(`EANDONO-${sufixo}`));
  });

  it('Confirmar duas vezes não duplica: a segunda é recusada', async () => {
    const envio = await enviar(csv([`DOISCLIQUES-${sufixo};Dois cliques;;;UN`]));

    const primeira = await confirmar(envio.dados.importacao.id);
    assert.equal(primeira.status, 200);
    assert.equal(primeira.dados.produtos_criados, 1);

    const segunda = await confirmar(envio.dados.importacao.id);
    assert.equal(segunda.status, 422);
    assert.equal(segunda.dados.error.codigo, 'IMPORTACAO_JA_APLICADA');

    const { rows } = await query(
      'SELECT count(*)::int AS total FROM produtos WHERE codigo_produto = $1',
      [`DOISCLIQUES-${sufixo}`],
    );
    assert.equal(rows[0].total, 1);
  });

  it('Falha no meio da gravação faz ROLLBACK: nenhum produto fica gravado pela metade', async () => {
    const ean = comDigito(`789${PREFIXO_EAN}5`);
    const envio = await enviar(csv([
      `ROLLBACK1-${sufixo};Primeiro do lote;${ean};;UN`,
      `ROLLBACK2-${sufixo};Segundo do lote;;;UN`,
    ]));
    assert.equal(envio.dados.linhas_novas, 2);

    // Os produtos são inseridos ANTES dos códigos de barras: explodir aqui é
    // exatamente o cenário "erro crítico depois de já ter gravado parte".
    const original = produtoRepo.adicionarCodigosBarrasEmLote;
    produtoRepo.adicionarCodigosBarrasEmLote = async () => {
      throw new Error('falha simulada ao vincular código de barras');
    };

    let r;
    try {
      r = await confirmar(envio.dados.importacao.id);
    } finally {
      produtoRepo.adicionarCodigosBarrasEmLote = original;
    }

    assert.equal(r.status, 500);
    assert.equal(await buscarProduto(`ROLLBACK1-${sufixo}`), null);
    assert.equal(await buscarProduto(`ROLLBACK2-${sufixo}`), null);

    const { rows } = await query(
      'SELECT status, produtos_criados FROM produto_importacoes WHERE id = $1',
      [envio.dados.importacao.id],
    );
    assert.equal(rows[0].status, 'VALIDADA', 'a importação não pode ficar marcada como aplicada');
    assert.equal(rows[0].produtos_criados, 0);

    // E continua confirmável depois que o problema passa.
    const retomada = await confirmar(envio.dados.importacao.id);
    assert.equal(retomada.status, 200);
    assert.equal(retomada.dados.produtos_criados, 2);
  });

  it('Arquivo grande (1.200 SKUs) importa de uma vez', async () => {
    const linhas = [];
    for (let i = 0; i < 1200; i += 1) {
      linhas.push(`MASSA${String(i).padStart(4, '0')}-${sufixo};Produto de massa ${i};;Massa;UN`);
    }

    const envio = await enviar(csv(linhas));
    assert.equal(envio.dados.total_linhas, 1200);
    assert.equal(envio.dados.linhas_novas, 1200);
    // A prévia é limitada de propósito: 1.200 linhas não vão para a tela.
    assert.ok(envio.dados.previa.length <= 200, 'a prévia precisa ser limitada');

    const r = await confirmar(envio.dados.importacao.id);
    assert.equal(r.dados.produtos_criados, 1200);

    const { rows } = await query(
      // RN-65: a categoria é gravada em maiúsculas.
      "SELECT count(*)::int AS total FROM produtos WHERE categoria = 'MASSA' AND codigo_produto LIKE $1",
      [`MASSA%-${sufixo}`],
    );
    assert.equal(rows[0].total, 1200);
  });
});

describe('Importação de SKUs — trilha de auditoria', () => {
  it('Envio e confirmação ficam registrados com autor, arquivo e totais', async () => {
    const envio = await enviar(csv([`TRILHA-${sufixo};Produto da trilha;;;UN`]));
    await confirmar(envio.dados.importacao.id);

    const { rows } = await query(
      `SELECT acao, valores_novos FROM audit_logs
        WHERE entidade = 'produto_importacoes' AND entidade_id = $1
        ORDER BY id`,
      [envio.dados.importacao.id],
    );

    assert.equal(rows.length, 2);
    assert.equal(rows[0].acao, 'CRIAR');
    assert.equal(rows[0].valores_novos.arquivo, 'produtos.csv');
    assert.equal(rows[1].acao, 'ATUALIZAR');
    assert.equal(rows[1].valores_novos.status, 'APLICADA');
    assert.equal(rows[1].valores_novos.produtos_criados, 1);
    assert.equal(rows[1].valores_novos.hash, envio.dados.importacao.arquivo_hash);
  });
});

describe('Importação de SKUs — EAN na coluna do código', () => {
  const CABECALHO_ERP = 'Codigo;Descricao';
  const gtin14 = (corpo) => `0${comDigito(corpo)}`;
  const codigosDe = async (produtoId) => (await query(
    'SELECT codigo_barras, principal FROM produtos_codigos_barras WHERE produto_id = $1 AND ativo ORDER BY principal DESC',
    [produtoId],
  )).rows;

  it('14 dígitos com zero: tira o zero e cadastra SKU e código de barras de 13', async () => {
    const corpo = `789${String(Date.now()).slice(-9)}`;
    const ean = comDigito(corpo);
    const { dados } = await enviar(csv([`0${ean};Produto do ERP`], CABECALHO_ERP));
    assert.equal(dados.linhas_novas, 1, JSON.stringify(dados.previa));
    assert.equal(dados.previa[0].codigo_produto, ean);
    assert.equal(dados.previa[0].codigo_barras, ean);

    const confirmado = await confirmar(dados.importacao.id);
    assert.equal(confirmado.dados.codigos_barras_criados, 1);
    const produto = await buscarProduto(ean);
    criados.produtos.push(produto.id);
    assert.deepEqual(await codigosDe(produto.id), [{ codigo_barras: ean, principal: true }]);
    assert.equal(await buscarProduto(`0${ean}`), null);
  });

  it('14 dígitos com verificador errado seguem como SKU e viram código de barras; SKU com letra não', async () => {
    const corpo = `789${String(Date.now()).slice(-9)}`;
    const certo = gtin14(corpo);
    const errado = `${certo.slice(0, 13)}${(Number(certo[13]) + 1) % 10}`;
    const curta = `C${sufixo}`;
    const { dados } = await enviar(csv([`${errado};Verificador errado`, `${curta};SKU curta`], CABECALHO_ERP));
    assert.deepEqual(
      dados.previa.map((l) => [l.codigo_produto, l.codigo_barras]),
      [[errado, errado], [curta, null]],
    );
  });

  it('SKU existente sem EAN ganha o código ao reimportar, sem alterar o resto', async () => {
    const ean = comDigito(`789${String(Date.now() + 1).slice(-9)}`);
    const sku = `E${sufixo}`;
    const primeira = await enviar(csv([`${sku};Original;;;`]));
    await confirmar(primeira.dados.importacao.id);
    const produto = await buscarProduto(sku);
    criados.produtos.push(produto.id);

    const segunda = await enviar(csv([`${sku};Outro nome;0${ean};;`]));
    assert.equal(segunda.dados.linhas_vincular_ean, 1, JSON.stringify(segunda.dados.previa));
    assert.equal(segunda.dados.pode_confirmar, true);
    const confirmado = await confirmar(segunda.dados.importacao.id);
    assert.equal(confirmado.dados.produtos_com_ean_vinculado, 1);

    assert.equal((await buscarProduto(sku)).descricao, 'Original');
    assert.deepEqual(await codigosDe(produto.id), [{ codigo_barras: ean, principal: true }]);

    const terceira = await enviar(csv([`${sku};Outro nome;${ean};;`]));
    assert.equal(terceira.dados.linhas_existentes, 1);
    assert.equal(terceira.dados.pode_confirmar, false);
  });

  it('Produto que entrou com o zero na SKU é corrigido, sem duplicar', async () => {
    const ean = comDigito(`789${String(Date.now() + 2).slice(-9)}`);
    const { rows } = await query(
      `INSERT INTO produtos (codigo_produto, descricao) VALUES ($1, 'Antigo com zero') RETURNING id`,
      [`0${ean}`],
    );
    criados.produtos.push(rows[0].id);

    const { dados } = await enviar(csv([`0${ean};Antigo com zero`], CABECALHO_ERP));
    assert.equal(dados.linhas_novas, 0);
    assert.equal(dados.linhas_vincular_ean, 1, JSON.stringify(dados.previa));
    const confirmado = await confirmar(dados.importacao.id);
    assert.equal(confirmado.dados.skus_corrigidos, 1);
    assert.equal(confirmado.dados.produtos_criados, 0);

    assert.equal(String((await buscarProduto(ean)).id), String(rows[0].id));
    assert.deepEqual(await codigosDe(rows[0].id), [{ codigo_barras: ean, principal: true }]);
  });

  it('EAN já de outro produto: a linha do código de 14 dígitos conta como existente', async () => {
    const ean = comDigito(`789${String(Date.now() + 3).slice(-9)}`);
    const sku = `D${sufixo}`;
    const primeira = await enviar(csv([`${sku};Dono do EAN;${ean};;`]));
    await confirmar(primeira.dados.importacao.id);
    criados.produtos.push((await buscarProduto(sku)).id);

    const { dados } = await enviar(csv([`0${ean};Dono do EAN`], CABECALHO_ERP));
    assert.equal(dados.linhas_existentes, 1, JSON.stringify(dados.previa));
    assert.equal(dados.linhas_erro, 0);
    assert.equal(dados.linhas_novas, 0);
  });
});

describe('Lista de produtos — ordem', () => {
  it('Ativos vêm primeiro e o cursor percorre tudo sem repetir nem pular', async () => {
    // O catálogo é único e grande: o recorte é por um prefixo que só estes dois produtos têm. Com o
    // sufixo do teste, o recorte pegava também os 1.200 SKUs de massa e a paginação de 2 em 2 levava
    // minutos, estourando o tempo do arquivo.
    const { rows } = await query(
      `INSERT INTO produtos (codigo_produto, descricao, ativo)
       VALUES ($1, 'Inativo mais antigo', FALSE), ($2, 'Ativo mais novo', TRUE)
       RETURNING id`,
      [`ORD${sufixo}I`, `ORD${sufixo}A`],
    );
    criados.produtos.push(...rows.map((r) => r.id));
    const { rows: [loja] } = await query(
      `SELECT count(*)::int AS total FROM produtos
        WHERE deleted_at IS NULL AND (codigo_produto ILIKE $1 OR descricao ILIKE $1)`, [`%ORD${sufixo}%`],
    );

    const vistos = [];
    let cursor = null;
    do {
      const pagina = await produtoRepo.listar({ q: `ORD${sufixo}`, limite: 2, cursor });
      vistos.push(...pagina.data);
      cursor = pagina.meta.cursor;
    } while (cursor);

    assert.equal(vistos.length, loja.total);
    assert.equal(new Set(vistos.map((p) => String(p.id))).size, vistos.length);
    const primeiroInativo = vistos.findIndex((p) => !p.ativo);
    assert.ok(vistos.slice(primeiroInativo).every((p) => !p.ativo), 'nenhum ativo depois de um inativo');
  });
});

describe('Importação de SKUs — modelo', () => {
  it('O modelo baixa como XLSX', async () => {
    const r = await fetch(`${base}/produtos/importacoes/modelo`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition'), /modelo-planilha-padrao.xlsx/);
    const bytes = new Uint8Array(await r.arrayBuffer());
    // Assinatura de arquivo ZIP — todo XLSX é um ZIP ("PK").
    assert.deepEqual([...bytes.slice(0, 2)], [0x50, 0x4b]);
  });

  /**
   * O modelo tem que passar na PRÓPRIA validação.
   *
   * Este teste existe por causa de dois erros reais cometidos ao escrever a
   * funcionalidade, os dois invisíveis lendo o código: os EANs de exemplo
   * tinham dígito verificador inválido, e os cabeçalhos "Crítico (SIM/NÃO)" /
   * "Ativo (SIM/NÃO)" não casavam com nenhum sinônimo — o arquivo que o
   * sistema oferece para baixar seria recusado por ele mesmo. Só um
   * ida-e-volta de verdade pega isso.
   */
  it('O modelo baixado é aceito de volta pelo importador, sem nenhum erro', async () => {
    const r = await fetch(`${base}/produtos/importacoes/modelo`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const planilha = new Uint8Array(await r.arrayBuffer());

    const form = new FormData();
    form.append('arquivo', new File([planilha], 'modelo.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }));
  
    const envio = await fetch(`${base}/produtos/importacoes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    const dados = await envio.json();

    assert.equal(envio.status, 201, JSON.stringify(dados));
    assert.equal(dados.total_linhas, 2, 'as duas linhas de exemplo do modelo');
    assert.equal(dados.linhas_erro, 0, JSON.stringify(dados.resumo?.problemas));

    // Toda coluna do modelo é reconhecida: nenhuma cai em "ignorada".
    assert.deepEqual(dados.resumo.colunas_ignoradas, []);
    assert.equal(
      dados.resumo.colunas_reconhecidas.length,
      Object.keys(CAMPOS).length,
      'o modelo precisa trazer uma coluna por campo aceito',
    );

    // `pode_confirmar` NÃO é afirmado aqui de propósito: os SKUs de exemplo do
    // modelo (10001/10002) podem já existir no banco — a massa de demonstração
    // tem códigos assim. O que o teste garante é que nenhuma linha do modelo é
    // RECUSADA; se ela é nova ou já cadastrada depende do banco, não do modelo.
    for (const linha of dados.previa) {
      assert.notEqual(linha.situacao, 'ERRO',
        `linha ${linha.linha_numero} do modelo foi recusada: `
        + JSON.stringify(linha.mensagens));
    }

    // Os exemplos não são confirmados: importar aqui poluiria o catálogo real.
  });
});
