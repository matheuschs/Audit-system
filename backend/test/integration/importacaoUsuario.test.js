import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';

/**
 * Importação em massa de usuários (aba Usuários, perfil Administrador).
 *
 * Como em `importacaoProduto.test.js`, os testes exercitam a API de verdade
 * (upload multipart incluído) porque o que precisa ser provado é permissão +
 * transação + índice único do Postgres funcionando juntos — não só a função
 * de validação isolada (essa já tem cobertura própria em
 * `test/unit/usuario/resolverPerfil.test.js` e `colunasUsuario.test.js`).
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8).toUpperCase();
// E-mail é CITEXT e o validador da importação sempre grava em minúsculas
// (mesma regra de `emailSchema`) — usar o sufixo maiúsculo direto no e-mail
// faria a comparação por igualdade de string falhar no teste, não no serviço.
const sufixoEmail = sufixo.toLowerCase();

let servidor;
let base;
let tokenAdmin;
let tokenAuditor;
let regionalId;
let lojaId;
let codigoLoja;

const criados = { usuarios: [], lojas: [] };

const CABECALHO = 'Nome;E-mail;Matrícula;Telefone;Cargo;Regional;Unidade;Status';

function csv(linhas, cabecalho = CABECALHO) {
  return [cabecalho, ...linhas].join('\n');
}

async function enviar(conteudo, { nome = 'usuarios.csv', token = tokenAdmin } = {}) {
  const form = new FormData();
  form.append('arquivo', new File([conteudo], nome, { type: 'text/csv' }));

  const resposta = await fetch(`${base}/usuarios/importacoes`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function analisar(importacaoId, { token = tokenAdmin, mapeamento } = {}) {
  const resposta = await fetch(`${base}/usuarios/importacoes/${importacaoId}/analisar`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(mapeamento ? { mapeamento } : {}),
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function confirmar(importacaoId, { linhas, privilegiados = [], token = tokenAdmin } = {}) {
  const resposta = await fetch(`${base}/usuarios/importacoes/${importacaoId}/confirmar`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ linhas, privilegiados_confirmados: privilegiados }),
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

function buscarPorEmail(email) {
  return query('SELECT id, nome, email FROM usuarios WHERE email = $1', [email])
    .then((r) => r.rows[0] ?? null);
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((resolve) => servidor.once('listening', resolve));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  tokenAdmin = await entrar(admin.email);
  const auditor = await criarUsuario(PERFIS.AUDITOR);
  tokenAuditor = await entrar(auditor.email);

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`IMP${sufixo}`, `Regional Importação ${sufixo}`],
  );
  regionalId = r[0].id;

  codigoLoja = `IMPL${sufixo}`;
  const { rows: l } = await query(
    `INSERT INTO lojas (codigo_loja, nome_loja, regional_id, estado)
     VALUES ($1, $2, $3, 'CE') RETURNING id`,
    [codigoLoja, `Loja Importação ${sufixo}`, regionalId],
  );
  lojaId = l[0].id;
  criados.lojas.push(lojaId);
});

after(async () => {
  await limparMassaDeTeste(criados);
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = $1', [regionalId]).catch(() => {});
  await query('DELETE FROM regionais WHERE id = $1', [regionalId]).catch(() => {});
  servidor.close();
});

// ---------------------------------------------------------------------------

describe('permissão', () => {
  it('recusa quem não tem usuario.criar + perfil.gerenciar, mesmo conhecendo o endpoint', async () => {
    const { status } = await enviar(csv([`Fulano;fulano.${sufixoEmail}@x.local;;;Auditor;;;`]), { token: tokenAuditor });
    assert.equal(status, 403);
  });
});

describe('planilha válida (CSV)', () => {
  let importacaoId;
  const email1 = `maria.${sufixoEmail}@exemplo.local`;
  const email2 = `joao.${sufixoEmail}@exemplo.local`;

  it('envia, analisa e mostra a prévia sem criar ninguém', async () => {
    const conteudo = csv([
      `Ana Teixeira;${email1};;;Auditor;;;Ativo`,
      `Fábio Nogueira;${email2};;;Gestor da Loja;;${codigoLoja};Ativo`,
    ]);

    const envio = await enviar(conteudo);
    assert.equal(envio.status, 201);
    importacaoId = envio.dados.importacao.id;

    const preview = await analisar(importacaoId);
    assert.equal(preview.status, 200);
    assert.equal(preview.dados.total_linhas, 2);
    assert.equal(preview.dados.prontos, 2);

    const linhaMaria = preview.dados.linhas.find((l) => l.email === email1);
    assert.equal(linhaMaria.perfil, PERFIS.AUDITOR);
    assert.equal(linhaMaria.situacao, 'PRONTO');

    const linhaJoao = preview.dados.linhas.find((l) => l.email === email2);
    assert.equal(linhaJoao.perfil, PERFIS.GESTOR_LOJA);
    assert.equal(String(linhaJoao.loja_id), String(lojaId));

    assert.equal(await buscarPorEmail(email1), null, 'nada é criado antes da confirmação');
  });

  it('confirma e cria os usuários de verdade', async () => {
    const preview = await analisar(importacaoId);
    const resultado = await confirmar(importacaoId, { linhas: preview.dados.linhas });

    assert.equal(resultado.status, 200);
    assert.equal(resultado.dados.criados, 2);
    assert.equal(resultado.dados.ignorados, 0);
    assert.equal(resultado.dados.falhas, 0);

    const maria = await buscarPorEmail(email1);
    assert.ok(maria, 'usuário foi criado de verdade no banco');
    criados.usuarios.push(maria.id);

    const joao = await buscarPorEmail(email2);
    assert.ok(joao);
    criados.usuarios.push(joao.id);

    const vinculoJoao = await query(
      `SELECT escopo_tipo, escopo_id FROM usuarios_perfis WHERE usuario_id = $1`,
      [joao.id],
    );
    assert.equal(vinculoJoao.rows[0].escopo_tipo, 'LOJA');
    assert.equal(String(vinculoJoao.rows[0].escopo_id), String(lojaId));
  });

  it('baixa as credenciais uma única vez', async () => {
    const r1 = await fetch(`${base}/usuarios/importacoes/${importacaoId}/credenciais`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(r1.status, 200);
    assert.match(r1.headers.get('content-type') ?? '', /spreadsheetml/);

    const r2 = await fetch(`${base}/usuarios/importacoes/${importacaoId}/credenciais`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(r2.status, 404, 'segundo download é recusado — arquivo de credenciais é de uso único');
  });
});

describe('planilha vazia e cabeçalho ausente', () => {
  it('planilha sem linhas: "Nenhum usuário foi encontrado na planilha."', async () => {
    const envio = await enviar(csv([]));
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.status, 422);
    assert.equal(preview.dados.error.codigo, 'ARQUIVO_SEM_LINHAS');
  });

  it('sem cabeçalho reconhecível: recusa já no upload', async () => {
    const envio = await enviar('\n\n');
    assert.equal(envio.status, 422);
    assert.equal(envio.dados.error.codigo, 'ARQUIVO_SEM_CABECALHO');
  });

  it('e-mail não mapeado: aponta a coluna que falta', async () => {
    const envio = await enviar(csv([`Alguém;;;;;;;`], 'Nome;Coluna Desconhecida;;;;;;'));
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.status, 422);
    assert.equal(preview.dados.error.codigo, 'CAMPOS_OBRIGATORIOS_NAO_MAPEADOS');
  });
});

describe('regras de negócio da linha', () => {
  it('e-mail inválido e telefone inválido geram ERRO, cargo ambíguo gera REVISAR', async () => {
    const emailValido = `valido.${sufixoEmail}@exemplo.local`;
    const conteudo = csv([
      `Sem Email Válido;nao-e-email;;;Auditor;;;Ativo`,
      `Telefone Ruim;${emailValido};;123;Auditor;;;Ativo`,
      `Cargo Ambíguo;ambiguo.${sufixoEmail}@exemplo.local;;;Assistente Operacional;;;Ativo`,
    ]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);

    const semEmail = preview.dados.linhas.find((l) => l.nome === 'Sem Email Válido');
    assert.equal(semEmail.situacao, 'ERRO');

    const telefoneRuim = preview.dados.linhas.find((l) => l.nome === 'Telefone Ruim');
    assert.equal(telefoneRuim.situacao, 'ERRO');

    const cargoAmbiguo = preview.dados.linhas.find((l) => l.nome === 'Cargo Ambíguo');
    assert.equal(cargoAmbiguo.situacao, 'REVISAR');
    assert.equal(cargoAmbiguo.perfil, null);
  });

  it('e-mail duplicado dentro da própria planilha', async () => {
    // Mesma convenção da importação de SKU (colunasProduto.js#validarChave):
    // só as ocorrências REPETIDAS ficam marcadas; a primeira linha permanece
    // válida por si só e é a que seria criada, caso a segunda seja corrigida
    // ou ignorada.
    const email = `duplicado.${sufixoEmail}@exemplo.local`;
    const conteudo = csv([
      `Primeira Pessoa;${email};;;Auditor;;;Ativo`,
      `Segunda Pessoa;${email};;;Auditor;;;Ativo`,
    ]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);

    assert.equal(preview.dados.duplicado_planilha, 1);
    assert.equal(preview.dados.prontos, 1);
    assert.equal(preview.dados.linhas.find((l) => l.nome === 'Primeira Pessoa').situacao, 'PRONTO');
    assert.equal(preview.dados.linhas.find((l) => l.nome === 'Segunda Pessoa').situacao, 'DUPLICADO_PLANILHA');
  });

  it('usuário já cadastrado é apenas informado, nunca alterado', async () => {
    const existente = await criarUsuario(PERFIS.AUDITOR);
    const conteudo = csv([`Nome Novo;${existente.email};;;Auditor;;;Ativo`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);

    assert.equal(preview.dados.ja_cadastrado, 1);
    assert.equal(preview.dados.linhas[0].situacao, 'JA_CADASTRADO');

    const resultado = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    assert.equal(resultado.dados.criados, 0);
    assert.equal(resultado.dados.ignorados, 1);

    const aindaOriginal = await buscarPorEmail(existente.email);
    assert.notEqual(aindaOriginal.nome, 'Nome Novo', 'o usuário existente não foi sobrescrito pela linha da planilha');
  });

  it('unidade não encontrada fica marcada, e regional não encontrada também', async () => {
    const conteudo = csv([
      `Sem Unidade;semunidade.${sufixoEmail}@exemplo.local;;;Gestor da Loja;;Loja Que Não Existe;Ativo`,
      `Sem Regional;semregional.${sufixoEmail}@exemplo.local;;;Auditor;Regional Que Não Existe;;Ativo`,
    ]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);

    const semUnidade = preview.dados.linhas.find((l) => l.nome === 'Sem Unidade');
    assert.equal(semUnidade.situacao, 'ERRO');

    const semRegional = preview.dados.linhas.find((l) => l.nome === 'Sem Regional');
    assert.equal(semRegional.situacao, 'ERRO');
  });
});

describe('perfil privilegiado — regra crítica', () => {
  it('ADMIN sugerido nunca é PRONTO, e exige confirmação explícita no commit', async () => {
    const email = `futuro.admin.${sufixoEmail}@exemplo.local`;
    const conteudo = csv([`Futuro Admin;${email};;;Administrador;;;Ativo`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);

    const linha = preview.dados.linhas[0];
    assert.equal(linha.situacao, 'CONFIRMAR');
    assert.equal(linha.perfil, PERFIS.ADMIN);
    assert.equal(preview.dados.tem_privilegiados, true);

    // Sem confirmar explicitamente: a linha é ignorada, o usuário NÃO é criado.
    const semConfirmar = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    assert.equal(semConfirmar.dados.criados, 0);
    assert.equal(await buscarPorEmail(email), null);
  });

  it('com confirmação explícita, o ADMIN é criado', async () => {
    const email = `admin.confirmado.${sufixoEmail}@exemplo.local`;
    const conteudo = csv([`Admin Confirmado;${email};;;Administrador;;;Ativo`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    const linha = preview.dados.linhas[0];

    const resultado = await confirmar(envio.dados.importacao.id, {
      linhas: preview.dados.linhas,
      privilegiados: [linha.linha_numero],
    });
    assert.equal(resultado.dados.criados, 1);

    const criado = await buscarPorEmail(email);
    assert.ok(criado);
    criados.usuarios.push(criado.id);
  });
});

describe('duplicidade concorrente — não confia no preview', () => {
  it('e-mail cadastrado por outra requisição entre a prévia e a confirmação não gera duplicata', async () => {
    const email = `corrida.${sufixoEmail}@exemplo.local`;
    const conteudo = csv([`Corrida;${email};;;Auditor;;;Ativo`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);

    // Simula outra requisição cadastrando o mesmo e-mail entre as duas fases.
    const { rows } = await query(
      `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
       VALUES ('Corrida Ganhou', $1, $2, TRUE, FALSE) RETURNING id`,
      [email, await hashSenha(SENHA)],
    );
    criados.usuarios.push(rows[0].id);

    const resultado = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    assert.equal(resultado.dados.criados, 0);
    assert.equal(resultado.dados.ignorados, 1);

    const total = await query('SELECT count(*)::int AS n FROM usuarios WHERE email = $1', [email]);
    assert.equal(total.rows[0].n, 1, 'não duplicou o usuário');
  });
});

describe('importação parcial', () => {
  it('uma linha inválida não impede as demais de serem criadas', async () => {
    const emailBom = `parcial.bom.${sufixoEmail}@exemplo.local`;
    const conteudo = csv([
      `Bom;${emailBom};;;Auditor;;;Ativo`,
      `Ruim;email-invalido;;;Auditor;;;Ativo`,
    ]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    const resultado = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });

    assert.equal(resultado.dados.criados, 1);
    assert.equal(resultado.dados.importacao.status, 'CONCLUIDA_PARCIAL');

    const bom = await buscarPorEmail(emailBom);
    assert.ok(bom);
    criados.usuarios.push(bom.id);
  });
});

describe('modelo de planilha', () => {
  it('baixa o modelo em xlsx', async () => {
    const resposta = await fetch(`${base}/usuarios/importacoes/modelo`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(resposta.status, 200);
    assert.match(resposta.headers.get('content-type') ?? '', /spreadsheetml/);
  });
});
