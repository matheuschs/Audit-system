import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * Importação em massa de lojas (aba Lojas, perfil Administrador).
 *
 * Como em `importacaoUsuario.test.js` e `importacaoProduto.test.js`, os
 * testes exercitam a API de verdade (upload multipart incluído) porque o que
 * precisa ser provado é permissão + transação + índice único do Postgres
 * funcionando juntos.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8).toUpperCase();

let servidor;
let base;
let tokenAdmin;
let tokenAuditor;
let regionalId;
let regionalCodigo;
let marcaId;
let marcaCodigo;
let regionalAmbiguaId1;
let regionalAmbiguaId2;
// Responsável da loja (coluna obrigatória para loja nova): nome da pessoa, texto livre.
const nomeResponsavel = `Yara Barroso ${sufixo}`;

const criados = { usuarios: [], lojas: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

const CABECALHO = 'Código da loja;Nome da loja;Nome fantasia;CNPJ;Regional;Marca;UF;Cidade;Endereço;CEP;Tipo;Status;Fuso horário;Observações;Responsável da loja';

function csv(linhas, cabecalho = CABECALHO) {
  return [cabecalho, ...linhas].join('\n');
}

async function enviar(conteudo, { nome = 'lojas.csv', token = tokenAdmin } = {}) {
  const form = new FormData();
  form.append('arquivo', new File([conteudo], nome, { type: 'text/csv' }));

  const resposta = await fetch(`${base}/lojas/importacoes`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function analisar(importacaoId, { token = tokenAdmin, mapeamento } = {}) {
  const resposta = await fetch(`${base}/lojas/importacoes/${importacaoId}/analisar`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(mapeamento ? { mapeamento } : {}),
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function validarLinhas(importacaoId, linhas, { token = tokenAdmin } = {}) {
  const resposta = await fetch(`${base}/lojas/importacoes/${importacaoId}/validar`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ linhas }),
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function confirmar(importacaoId, { linhas, token = tokenAdmin } = {}) {
  const resposta = await fetch(`${base}/lojas/importacoes/${importacaoId}/confirmar`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ linhas }),
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil) {
  const email = `imp.loja.${randomUUID().slice(0, 8)}@exemplo.local`;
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

function buscarPorCodigo(codigo) {
  return query('SELECT id, codigo_loja, nome_loja, regional_id, marca_id, lider_responsavel FROM lojas WHERE codigo_loja = $1', [codigo])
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

  regionalCodigo = `IMPL${sufixo}`;
  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [regionalCodigo, `Regional Importação Loja ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  marcaCodigo = `IMPM${sufixo}`;
  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [marcaCodigo, `Marca Importação Loja ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  // Duas regionais com o mesmo NOME (código diferente) para o caso de
  // ambiguidade — `casarUnico` só decide sozinho por código exato.
  const nomeAmbiguo = `Regional Ambígua ${sufixo}`;
  const { rows: amb1 } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`AMBA${sufixo}`, nomeAmbiguo],
  );
  regionalAmbiguaId1 = amb1[0].id;
  regionaisCriadas.push(regionalAmbiguaId1);

  const { rows: amb2 } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`AMBB${sufixo}`, nomeAmbiguo],
  );
  regionalAmbiguaId2 = amb2[0].id;
  regionaisCriadas.push(regionalAmbiguaId2);
});

after(async () => {
  await limparMassaDeTeste(criados);
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  servidor.close();
});

// ---------------------------------------------------------------------------

describe('permissão', () => {
  it('recusa quem não tem loja.importar, mesmo conhecendo o endpoint', async () => {
    const { status } = await enviar(csv([`AUD${sufixo};Loja do auditor;;;;;;;;;;;;;${nomeResponsavel}`]), { token: tokenAuditor });
    assert.equal(status, 403);
  });

  it('auditor não baixa o modelo de importação', async () => {
    const r = await fetch(`${base}/lojas/importacoes/modelo`, {
      headers: { Authorization: `Bearer ${tokenAuditor}` },
    });
    assert.equal(r.status, 403);
  });

  // `receber` já é recusado acima — aqui as demais fases, que exigiriam uma
  // importação de verdade para alcançar, são conferidas pelo próprio
  // middleware de rota (não dependem de nenhum estado): uma sessão que o
  // auditor nunca conseguiu criar (ele nem passa de `receber`) não existe
  // para ele tentar `analisar`/`validar`/`confirmar` — mas o gate precisa
  // valer ANTES de checar a sessão, senão um ID adivinhado de outra
  // importação vazaria 404 em vez de 403.
  it('analisar/validar/confirmar/obter/relatório também recusam o auditor', async () => {
    const idQualquer = '1';
    const rotas = [
      ['POST', `/lojas/importacoes/${idQualquer}/analisar`],
      ['POST', `/lojas/importacoes/${idQualquer}/validar`],
      ['POST', `/lojas/importacoes/${idQualquer}/confirmar`],
      ['GET', `/lojas/importacoes/${idQualquer}`],
      ['GET', `/lojas/importacoes/${idQualquer}/relatorio`],
    ];
    for (const [metodo, caminho] of rotas) {
      const r = await fetch(`${base}${caminho}`, {
        method: metodo,
        headers: {
          Authorization: `Bearer ${tokenAuditor}`,
          ...(metodo === 'POST' ? { 'Content-Type': 'application/json' } : {}),
        },
        body: metodo === 'POST' ? JSON.stringify({ linhas: [] }) : undefined,
      });
      assert.equal(r.status, 403, `${metodo} ${caminho} deveria recusar o auditor`);
    }
  });
});

describe('planilha válida (CSV)', () => {
  let importacaoId;
  const codigo1 = `LJA${sufixo}`;
  const codigo2 = `LJB${sufixo}`;
  const cnpj1 = cnpjTeste(`${sufixo}1`);
  const cnpj2 = cnpjTeste(`${sufixo}2`);

  it('envia, analisa e mostra a prévia sem criar nenhuma loja', async () => {
    const conteudo = csv([
      `${codigo1};Loja A Importação;;${cnpj1};${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;PROPRIA;ATIVA;;;${nomeResponsavel}`,
      `${codigo2};Loja B Importação;;${cnpj2};${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`,
    ]);

    const envio = await enviar(conteudo);
    assert.equal(envio.status, 201);
    importacaoId = envio.dados.importacao.id;

    const preview = await analisar(importacaoId);
    assert.equal(preview.status, 200);
    assert.equal(preview.dados.total_linhas, 2);
    assert.equal(preview.dados.prontos, 2);

    const linhaA = preview.dados.linhas.find((l) => l.codigo_loja === codigo1);
    assert.equal(linhaA.situacao, 'PRONTO');
    assert.equal(String(linhaA.regional_id), String(regionalId));
    assert.equal(String(linhaA.marca_id), String(marcaId));

    const linhaB = preview.dados.linhas.find((l) => l.codigo_loja === codigo2);
    assert.equal(linhaB.situacao, 'PRONTO');

    assert.equal(await buscarPorCodigo(codigo1), null, 'nada é criado antes da confirmação');
  });

  it('confirma e cria as lojas de verdade', async () => {
    const preview = await analisar(importacaoId);
    const resultado = await confirmar(importacaoId, { linhas: preview.dados.linhas });

    assert.equal(resultado.status, 200);
    assert.equal(resultado.dados.criados, 2);
    assert.equal(resultado.dados.ignorados, 0);
    assert.equal(resultado.dados.falhas, 0);
    assert.equal(resultado.dados.importacao.status, 'CONCLUIDA');

    const lojaA = await buscarPorCodigo(codigo1);
    assert.ok(lojaA, 'loja foi criada de verdade no banco');
    criados.lojas.push(lojaA.id);
    assert.equal(String(lojaA.regional_id), String(regionalId));
    assert.equal(String(lojaA.marca_id), String(marcaId));
    assert.equal(lojaA.lider_responsavel, nomeResponsavel);

    const lojaB = await buscarPorCodigo(codigo2);
    assert.ok(lojaB);
    criados.lojas.push(lojaB.id);
  });
});

describe('planilha vazia e cabeçalho ausente', () => {
  it('planilha sem linhas: "Nenhuma loja foi encontrada na planilha."', async () => {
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

  it('cabeçalho desconhecido: exige mapeamento manual', async () => {
    const envio = await enviar(csv([`X${sufixo};Loja X`], 'Coluna Desconhecida;Outra Coluna'));
    assert.equal(envio.status, 201);

    // Sem mapeamento algum, falta o campo obrigatório "Código da loja".
    const semMapear = await analisar(envio.dados.importacao.id);
    assert.equal(semMapear.status, 422);
    assert.equal(semMapear.dados.error.codigo, 'CAMPOS_OBRIGATORIOS_NAO_MAPEADOS');
  });

  it('mapeamento manual aplicado corretamente', async () => {
    const codigo = `MAP${sufixo}`;
    const cnpj = cnpjTeste(`${sufixo}MAP`);
    const envio = await enviar(csv(
      [`${codigo};Loja Mapeada Manualmente;${cnpj};${regionalCodigo};${marcaCodigo};CE;Fortaleza;${nomeResponsavel}`],
      'Coluna Desconhecida;Outra Coluna;CNPJ da loja;Regional;Marca;UF;Cidade;Quem responde',
    ));
    assert.equal(envio.status, 201);

    const preview = await analisar(envio.dados.importacao.id, {
      mapeamento: {
        0: 'codigo_loja', 1: 'nome_loja', 2: 'cnpj', 3: 'regional', 4: 'marca', 5: 'estado', 6: 'cidade',
        7: 'lider_responsavel',
      },
    });
    assert.equal(preview.status, 200);
    assert.equal(preview.dados.total_linhas, 1);
    assert.equal(preview.dados.linhas[0].codigo_loja, codigo);
    assert.equal(preview.dados.linhas[0].situacao, 'PRONTO');

    const resultado = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    assert.equal(resultado.dados.criados, 1);
    const loja = await buscarPorCodigo(codigo);
    assert.ok(loja);
    criados.lojas.push(loja.id);
  });
});

describe('regras de negócio da linha', () => {
  it('código duplicado na própria planilha', async () => {
    const codigo = `DUP${sufixo}`;
    const cnpjA = cnpjTeste(`${sufixo}DUPA`);
    const cnpjB = cnpjTeste(`${sufixo}DUPB`);
    const conteudo = csv([
      `${codigo};Primeira Loja;;${cnpjA};${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`,
      `${codigo};Segunda Loja;;${cnpjB};${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`,
    ]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);

    assert.equal(preview.dados.duplicado_planilha, 1);
    assert.equal(preview.dados.prontos, 1);
    assert.equal(preview.dados.linhas.find((l) => l.nome_loja === 'Primeira Loja').situacao, 'PRONTO');
    assert.equal(preview.dados.linhas.find((l) => l.nome_loja === 'Segunda Loja').situacao, 'DUPLICADO_PLANILHA');
  });

  it('CNPJ duplicado na própria planilha gera DUPLICADO_PLANILHA', async () => {
    const cnpj = cnpjTeste(`${sufixo}CNPDUP`);
    const conteudo = csv([
      `CNPDUPA${sufixo};Primeira Loja CNPJ;;${cnpj};${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`,
      `CNPDUPB${sufixo};Segunda Loja CNPJ;;${cnpj};${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`,
    ]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);

    assert.equal(preview.dados.linhas.find((l) => l.nome_loja === 'Primeira Loja CNPJ').situacao, 'PRONTO');
    assert.equal(preview.dados.linhas.find((l) => l.nome_loja === 'Segunda Loja CNPJ').situacao, 'DUPLICADO_PLANILHA');
  });

  it('CNPJ já cadastrado no banco gera JA_CADASTRADO', async () => {
    const cnpj = cnpjTeste(`${sufixo}CNPBANCO`);
    const { rows } = await query(
      `INSERT INTO lojas (codigo_loja, nome_loja, cnpj, regional_id, marca_id, estado, cidade)
       VALUES ($1, $2, $3, $4, $5, 'CE', 'Fortaleza') RETURNING id`,
      [`CNPEXT${sufixo}`, 'Loja CNPJ Já Cadastrado', cnpj, regionalId, marcaId],
    );
    criados.lojas.push(rows[0].id);

    const codigoNovo = `CNPEXT2${sufixo}`;
    const conteudo = csv([`${codigoNovo};Outra Loja Mesmo CNPJ;;${cnpj};${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);

    assert.equal(preview.dados.linhas[0].situacao, 'JA_CADASTRADO');
  });

  it('loja já existente no banco é atualizada com os campos da planilha (ATUALIZAR)', async () => {
    const codigo = `EXT${sufixo}`;
    const cnpjPlanilha = cnpjTeste(`${sufixo}EXT`);
    const { rows } = await query(
      `INSERT INTO lojas (codigo_loja, nome_loja) VALUES ($1, $2) RETURNING id`,
      [codigo, 'Nome Original'],
    );
    criados.lojas.push(rows[0].id);

    const conteudo = csv([`${codigo};Nome Novo da Planilha;;${cnpjPlanilha};${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);

    assert.equal(preview.dados.atualizar, 1);
    assert.equal(preview.dados.linhas[0].situacao, 'ATUALIZAR');
    assert.equal(preview.dados.linhas[0].existente_id, String(rows[0].id));

    const resultado = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    assert.equal(resultado.dados.criados, 0);
    assert.equal(resultado.dados.atualizados, 1);

    const loja = await buscarPorCodigo(codigo);
    assert.equal(loja.nome_loja, 'Nome Novo da Planilha');
    assert.equal(loja.lider_responsavel, nomeResponsavel);
  });

  it('planilha comercial: atualiza sem exigir nome/responsável e campo vazio não apaga nada', async () => {
    const codigo = `COM${sufixo}`;
    const { rows } = await query(
      `INSERT INTO lojas (codigo_loja, nome_loja, estado, cidade, telefone)
       VALUES ($1, 'Nome Mantido', 'PI', 'Parnaíba', '86 0000-0000') RETURNING id`,
      [codigo],
    );
    criados.lojas.push(rows[0].id);

    const cabecalho = 'id_loja;cidade;canal;classificacao;estado;supervisor;telefone;email;gerente;eh_multicanal;ativo';
    const envio = await enviar(csv([`${codigo};;VD;VD 3;Ceará;Carlos Pereira;;VDLoja@example.com;true;;false`], cabecalho));
    assert.equal(envio.status, 201);
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.status, 200, JSON.stringify(preview.dados));

    const linha = preview.dados.linhas[0];
    assert.equal(linha.situacao, 'ATUALIZAR', JSON.stringify(linha.mensagens));
    assert.equal(linha.estado, 'CE', 'nome do estado por extenso vira sigla');
    assert.equal(linha.status, 'INATIVA', 'ativo=false vira status');

    const resultado = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    assert.equal(resultado.dados.atualizados, 1, JSON.stringify(resultado.dados.resultado));

    const { rows: [loja] } = await query(
      `SELECT nome_loja, cidade, estado, status, canal, classificacao, supervisor, telefone, email, gerente, eh_multicanal
         FROM lojas WHERE id = $1`, [rows[0].id],
    );
    assert.equal(loja.nome_loja, 'Nome Mantido');
    assert.equal(loja.cidade, 'Parnaíba', 'cidade vazia na planilha preserva a atual');
    assert.equal(loja.telefone, '86 0000-0000', 'telefone vazio na planilha preserva o atual');
    assert.equal(loja.estado, 'CE');
    assert.equal(loja.status, 'INATIVA');
    assert.equal(loja.canal, 'VD');
    assert.equal(loja.classificacao, 'VD 3');
    assert.equal(loja.supervisor, 'Carlos Pereira');
    assert.equal(loja.email, 'vdloja@example.com');
    assert.equal(loja.gerente, true);
    assert.equal(loja.eh_multicanal, false, 'vazio mantém o padrão');
  });

  it('UF ilegível numa loja existente vira aviso e a loja mantém a UF atual', async () => {
    const codigo = `UFI${sufixo}`;
    const { rows } = await query(
      `INSERT INTO lojas (codigo_loja, nome_loja, estado) VALUES ($1, 'Loja UF', 'CE') RETURNING id`,
      [codigo],
    );
    criados.lojas.push(rows[0].id);

    const envio = await enviar(csv([`${codigo};Iguatu;VD`], 'id_loja;estado;canal'));
    const preview = await analisar(envio.dados.importacao.id);
    const linha = preview.dados.linhas[0];
    assert.equal(linha.situacao, 'ATUALIZAR');
    assert.ok(linha.mensagens.some((m) => m.codigo === 'ESTADO_IGNORADO' && m.severidade === 'AVISO'));

    await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    const { rows: [loja] } = await query('SELECT estado, canal FROM lojas WHERE id = $1', [rows[0].id]);
    assert.equal(loja.estado, 'CE');
    assert.equal(loja.canal, 'VD');
  });

  it('planilha de PDVs (id_pdv): colunas homônimas vão para os campos do PDV', async () => {
    const codigo = `PDV${sufixo}`;
    const { rows } = await query(
      `INSERT INTO lojas (codigo_loja, nome_loja, estado, cidade, classificacao, e_multi_lider)
       VALUES ($1, 'Loja PDV', 'CE', 'Quixadá', 'Grupo 3', false) RETURNING id`,
      [codigo],
    );
    criados.lojas.push(rows[0].id);

    const cabecalho = 'id_pdv;gerente;cidade;grupo;cep;estado;sigla_estado;lat;long;lider_pab;supervisor_multicanal;gerente_multicanal;e_multi_lider;ativo';
    const envio = await enviar(csv(
      [`${codigo};RILANE PEREIRA;QUIXADA;VD3;63900133;CEARA;CE;-4.96855;-39.01391;JOSILANDIA;false;true;true;false`],
      cabecalho,
    ));
    const mapa = Object.fromEntries(envio.dados.mapeamento_sugerido.map((m) => [m.coluna, m.campo]));
    assert.equal(mapa.gerente, 'gerente_nome');
    assert.equal(mapa.grupo, 'grupo_pdv');
    assert.equal(mapa.e_multi_lider, 'e_multi_lider_pdv');
    assert.equal(mapa.ativo, 'ativo_pdv');
    assert.equal(mapa.sigla_estado, 'estado');
    assert.equal(mapa.cidade, undefined, 'cidade sem acento do PDV não sobrescreve a da loja');

    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.dados.linhas[0].situacao, 'ATUALIZAR', JSON.stringify(preview.dados.linhas[0].mensagens));
    const resultado = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    assert.equal(resultado.dados.atualizados, 1, JSON.stringify(resultado.dados.resultado));

    const { rows: [loja] } = await query(
      `SELECT cidade, cep, classificacao, grupo_pdv, gerente_nome, lider_pab, latitude, longitude,
              supervisor_multicanal, gerente_multicanal, e_multi_lider, e_multi_lider_pdv, ativo_pdv, status
         FROM lojas WHERE id = $1`, [rows[0].id],
    );
    assert.equal(loja.cidade, 'Quixadá');
    assert.equal(loja.cep, '63900133');
    assert.equal(loja.classificacao, 'Grupo 3', 'a classificação da planilha de lojas fica intacta');
    assert.equal(loja.grupo_pdv, 'VD3');
    assert.equal(loja.gerente_nome, 'RILANE PEREIRA');
    assert.equal(loja.lider_pab, 'JOSILANDIA');
    assert.equal(Number(loja.latitude), -4.96855);
    assert.equal(Number(loja.longitude), -39.01391);
    assert.equal(loja.supervisor_multicanal, false);
    assert.equal(loja.gerente_multicanal, true);
    assert.equal(loja.e_multi_lider, false, 'o valor da planilha de lojas fica intacto');
    assert.equal(loja.e_multi_lider_pdv, true);
    assert.equal(loja.ativo_pdv, false);
    assert.equal(loja.status, 'ATIVA', 'ativo do PDV não mexe no status da loja');
  });

  it('regional e marca inexistentes ficam marcadas para revisão (REVISAR)', async () => {
    const codigo = `REV${sufixo}`;
    const cnpj = cnpjTeste(`${sufixo}REV`);
    const conteudo = csv([`${codigo};Loja Sem Regional;;${cnpj};Regional Que Não Existe;Marca Que Não Existe;CE;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);

    const linha = preview.dados.linhas[0];
    assert.equal(linha.situacao, 'REVISAR');
    assert.equal(linha.regional_id, null);
    assert.equal(linha.marca_id, null);
  });

  it('regional ambígua (mesmo nome, códigos diferentes) fica em REVISAR', async () => {
    const codigo = `AMB${sufixo}`;
    const cnpj = cnpjTeste(`${sufixo}AMB`);
    const nomeAmbiguo = `Regional Ambígua ${sufixo}`;
    const conteudo = csv([`${codigo};Loja Regional Ambígua;;${cnpj};${nomeAmbiguo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);

    const linha = preview.dados.linhas[0];
    assert.equal(linha.situacao, 'REVISAR');
    assert.equal(linha.regional_id, null);
  });

  it('resolução manual via /validar com regional_id_editado reclassifica para PRONTO', async () => {
    const codigo = `MAN${sufixo}`;
    const cnpj = cnpjTeste(`${sufixo}MAN`);
    const conteudo = csv([`${codigo};Loja Resolução Manual;;${cnpj};Regional Que Não Existe;${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);

    const linhaRevisar = preview.dados.linhas[0];
    assert.equal(linhaRevisar.situacao, 'REVISAR');

    const linhaEditada = { ...linhaRevisar, regional_id_editado: String(regionalId) };
    const revalidada = await validarLinhas(envio.dados.importacao.id, [linhaEditada]);
    assert.equal(revalidada.status, 200);
    const linhaFinal = revalidada.dados.linhas[0];
    assert.equal(linhaFinal.situacao, 'PRONTO');
    assert.equal(String(linhaFinal.regional_id), String(regionalId));

    const resultado = await confirmar(envio.dados.importacao.id, { linhas: [linhaEditada] });
    assert.equal(resultado.dados.criados, 1);
    const loja = await buscarPorCodigo(codigo);
    assert.ok(loja);
    assert.equal(String(loja.regional_id), String(regionalId));
    criados.lojas.push(loja.id);
  });

  it('UF inválida gera ERRO', async () => {
    const cnpj = cnpjTeste(`${sufixo}UFX`);
    const conteudo = csv([`UFX${sufixo};Loja UF Inválida;;${cnpj};${regionalCodigo};${marcaCodigo};ZZ;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.dados.linhas[0].situacao, 'ERRO');
  });

  it('UF ausente gera ERRO', async () => {
    const cnpj = cnpjTeste(`${sufixo}UFVAZIA`);
    const conteudo = csv([`UFVAZIA${sufixo};Loja Sem UF;;${cnpj};${regionalCodigo};${marcaCodigo};;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.dados.linhas[0].situacao, 'ERRO');
  });

  it('cidade ausente é aceita (Cidade é opcional)', async () => {
    const cnpj = cnpjTeste(`${sufixo}CIDVAZIA`);
    const conteudo = csv([`CIDVAZIA${sufixo};Loja Sem Cidade;;${cnpj};${regionalCodigo};${marcaCodigo};CE;;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.dados.linhas[0].situacao, 'PRONTO');
  });

  it('regional ausente é aceita (Regional é opcional)', async () => {
    const cnpj = cnpjTeste(`${sufixo}REGVAZIA`);
    const conteudo = csv([`REGVAZIA${sufixo};Loja Sem Regional Informada;;${cnpj};;${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.dados.linhas[0].situacao, 'PRONTO');
  });

  it('regional informada mas inexistente continua exigindo revisão', async () => {
    const cnpj = cnpjTeste(`${sufixo}REGINEX`);
    const conteudo = csv([`REGINEX${sufixo};Loja Regional Inexistente;;${cnpj};REGIONAL-QUE-NAO-EXISTE;${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.dados.linhas[0].situacao, 'REVISAR');
  });

  it('marca ausente é aceita (Marca é opcional)', async () => {
    const cnpj = cnpjTeste(`${sufixo}MARVAZIA`);
    const conteudo = csv([`MARVAZIA${sufixo};Loja Sem Marca Informada;;${cnpj};${regionalCodigo};;CE;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.dados.linhas[0].situacao, 'PRONTO');
  });

  it('marca informada mas inexistente continua exigindo revisão', async () => {
    const cnpj = cnpjTeste(`${sufixo}MARINEX`);
    const conteudo = csv([`MARINEX${sufixo};Loja Marca Inexistente;;${cnpj};${regionalCodigo};MARCA-QUE-NAO-EXISTE;CE;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.dados.linhas[0].situacao, 'REVISAR');
  });

  it('CNPJ ausente é aceito (CNPJ é opcional)', async () => {
    const conteudo = csv([`CNPVAZIO${sufixo};Loja Sem CNPJ;;;${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.dados.linhas[0].situacao, 'PRONTO');
  });

  it('CNPJ malformado gera ERRO', async () => {
    const conteudo = csv([`CNP${sufixo};Loja CNPJ Ruim;;12.345.678/0001-00;${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.dados.linhas[0].situacao, 'ERRO');
  });

  it('campo obrigatório ausente (nome da loja) gera ERRO', async () => {
    const conteudo = csv([`SEMNOME${sufixo};;;;;;;;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.dados.linhas[0].situacao, 'ERRO');
  });

  it('limite de linhas excedido é recusado', async () => {
    const original = process.env.LOJA_IMPORTACAO_MAX_LINHAS;
    // O limite é lido de `env.js` no boot do processo (módulo já carregado
    // pela primeira requisição) — então este teste não pode reconfigurar
    // a variável de ambiente em runtime. Em vez disso, prova o comportamento
    // com um arquivo real maior que o limite padrão só se o limite for baixo
    // o bastante para caber no teste; senão, verifica o comportamento via
    // leitura de código: ver `importacaoLojaService.js#lerLinhasDaSessao`.
    //
    // Sem acesso para abaixar o limite em runtime nesta suíte, o teste aqui
    // prova o caminho com um arquivo de 1100 linhas contra o padrão de 1000.
    // Este teste só prova a recusa no UPLOAD (antes de qualquer validação de
    // campo rodar) — completude de CNPJ/regional/marca é irrelevante aqui.
    const linhas = [];
    for (let i = 0; i < 1100; i += 1) {
      linhas.push(`MASSA${String(i).padStart(4, '0')}${sufixo};Loja de massa ${i};;;;;;;;;;;;;${nomeResponsavel}`);
    }
    const envio = await enviar(csv(linhas));
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.status, 422);
    assert.equal(preview.dados.error.codigo, 'ARQUIVO_MUITO_LONGO');
    assert.equal(original, process.env.LOJA_IMPORTACAO_MAX_LINHAS);
  });
});

describe('importação parcial', () => {
  it('uma linha inválida não impede as demais de serem criadas (CONCLUIDA_PARCIAL)', async () => {
    const codigoBom = `PARB${sufixo}`;
    const cnpjBom = cnpjTeste(`${sufixo}PARB`);
    const conteudo = csv([
      `${codigoBom};Loja Boa;;${cnpjBom};${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`,
      `;Loja Sem Código;;;;;;;;;;;;;${nomeResponsavel}`,
      // Observações acima do teto de 2000: erro de linha já no preview, não 400 do lote na confirmação.
      `PARO${sufixo};Loja Obs Longa;;${cnpjTeste(`${sufixo}PARO`)};${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;${'x'.repeat(2001)};${nomeResponsavel}`,
    ]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    const longa = preview.dados.linhas.find((l) => l.codigo_loja === `PARO${sufixo}`);
    assert.equal(longa.situacao, 'ERRO');
    assert.match(longa.mensagens.find((m) => m.codigo === 'VALOR_LONGO_DEMAIS')?.mensagem ?? '', /2001 caracteres; o limite é 2000/);
    const resultado = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    assert.equal(resultado.status, 200, JSON.stringify(resultado.dados));

    assert.equal(resultado.dados.criados, 1);
    assert.equal(resultado.dados.importacao.status, 'CONCLUIDA_PARCIAL');

    const lojaBoa = await buscarPorCodigo(codigoBom);
    assert.ok(lojaBoa);
    criados.lojas.push(lojaBoa.id);
  });
});

describe('corrida e reenvio', () => {
  it('loja criada por outra chamada entre analisar e confirmar não duplica', async () => {
    const codigo = `COR${sufixo}`;
    const cnpj = cnpjTeste(`${sufixo}COR`);
    const conteudo = csv([`${codigo};Loja Corrida;;${cnpj};${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);

    // Simula outra requisição cadastrando a mesma loja entre as duas fases.
    const { rows } = await query(
      `INSERT INTO lojas (codigo_loja, nome_loja) VALUES ($1, $2) RETURNING id`,
      [codigo, 'Corrida Ganhou'],
    );
    criados.lojas.push(rows[0].id);

    const resultado = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    assert.equal(resultado.dados.criados, 0);
    assert.equal(resultado.dados.ignorados, 1);

    const total = await query('SELECT count(*)::int AS n FROM lojas WHERE codigo_loja = $1', [codigo]);
    assert.equal(total.rows[0].n, 1, 'não duplicou a loja');
  });

  it('reimportar o mesmo arquivo não duplica (segunda vez, código já existe)', async () => {
    const codigo = `REIM${sufixo}`;
    const cnpj = cnpjTeste(`${sufixo}REIM`);
    const conteudo = csv([`${codigo};Loja Reimportada;;${cnpj};${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`]);

    const primeiroEnvio = await enviar(conteudo);
    const primeiraPreview = await analisar(primeiroEnvio.dados.importacao.id);
    const primeiroResultado = await confirmar(primeiroEnvio.dados.importacao.id, { linhas: primeiraPreview.dados.linhas });
    assert.equal(primeiroResultado.dados.criados, 1);
    const loja = await buscarPorCodigo(codigo);
    criados.lojas.push(loja.id);

    const segundoEnvio = await enviar(conteudo);
    const segundaPreview = await analisar(segundoEnvio.dados.importacao.id);
    assert.equal(segundaPreview.dados.linhas[0].situacao, 'ATUALIZAR');

    const segundoResultado = await confirmar(segundoEnvio.dados.importacao.id, { linhas: segundaPreview.dados.linhas });
    assert.equal(segundoResultado.dados.criados, 0);
    assert.equal(segundoResultado.dados.atualizados, 1);

    const total = await query('SELECT count(*)::int AS n FROM lojas WHERE codigo_loja = $1', [codigo]);
    assert.equal(total.rows[0].n, 1);
  });
});

describe('reflexo imediato em /auditorias/nova', () => {
  it('loja importada aparece na mesma listagem que o select de Loja usa', async () => {
    const codigo = `TESTE001${sufixo}`;
    const cnpj = cnpjTeste(`${sufixo}REFLEXO`);
    const conteudo = csv([`${codigo};Loja de Teste;;${cnpj};${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    const resultado = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    assert.equal(resultado.dados.criados, 1);

    const loja = await buscarPorCodigo(codigo);
    assert.ok(loja);
    criados.lojas.push(loja.id);

    // Mesmo endpoint e mesmos parâmetros que `AuditoriaNovaPage.js` chama em
    // `aoMontar()` para popular o select de Loja — sem cache algum, então a
    // loja recém-criada precisa aparecer já na primeira chamada seguinte.
    // Recortado pelo código: o banco de desenvolvimento tem mais de 200 lojas ativas, e o teto de
    // 200 da página deixaria a loja de teste de fora.
    const resposta = await fetch(`${base}/lojas?status=ATIVA&limit=200&q=${encodeURIComponent(codigo)}`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(resposta.status, 200);
    const pagina = await resposta.json();
    const encontrada = pagina.data.some((l) => l.codigo_loja === codigo);
    assert.ok(encontrada, 'a loja importada deveria aparecer no select de Loja de Nova Auditoria');
  });
});

describe('responsável da loja (nome da pessoa, opcional desde 01/12/2026, RN-43)', () => {
  const codigosDe = (linha) => linha.mensagens.map((m) => m.codigo);
  const semColunaResponsavel = CABECALHO.replace(';Responsável da loja', '');

  it('a coluna "Responsável da loja" e seus sinônimos são reconhecidos como lider_responsavel', async () => {
    for (const cabecalhoResp of ['Responsável da loja', 'Responsável', 'Líder responsável', 'Líder']) {
      const envio = await enviar(csv(
        [`SIN${sufixo};Loja Sinônimo;Fulana`],
        `Código da loja;Nome da loja;${cabecalhoResp}`,
      ));
      assert.equal(envio.status, 201);
      const mapa = Object.fromEntries(envio.dados.mapeamento_sugerido.map((m) => [m.coluna, m.campo]));
      assert.equal(mapa[cabecalhoResp], 'lider_responsavel', `"${cabecalhoResp}" deveria mapear para lider_responsavel`);
    }
  });

  it('planilha sem a coluna de responsável: loja NOVA não ganha erro de responsável (RN-43)', async () => {
    const envio = await enviar(csv(
      [`SEMCOLR${sufixo};Loja Sem Coluna;;;;;CE;Fortaleza;;;;;;`],
      semColunaResponsavel,
    ));
    assert.equal(envio.status, 201);
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.status, 200);
    const linha = preview.dados.linhas[0];
    assert.notEqual(linha.situacao, 'ERRO', JSON.stringify(linha.mensagens));
    assert.ok(!codigosDe(linha).includes('RESPONSAVEL_VAZIO'), JSON.stringify(linha.mensagens));
    // Só analisou: nada foi gravado.
    assert.equal(await buscarPorCodigo(`SEMCOLR${sufixo}`), null);
  });

  it('linha de loja nova com responsável vazio é aceita, sem mensagem de responsável (RN-43)', async () => {
    const envio = await enviar(csv([
      `RVAZ${sufixo};Loja Sem Responsável;;;${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;`,
    ]));
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.status, 200);
    const linha = preview.dados.linhas[0];
    assert.notEqual(linha.situacao, 'ERRO', JSON.stringify(linha.mensagens));
    assert.ok(!codigosDe(linha).includes('RESPONSAVEL_VAZIO'), JSON.stringify(linha.mensagens));
    assert.ok(!linha.lider_responsavel, 'a linha não traz responsável');

    const resultado = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    assert.equal(resultado.dados.criados, 1, JSON.stringify(resultado.dados.resultado));
    const loja = await buscarPorCodigo(`RVAZ${sufixo}`);
    assert.ok(loja, 'loja sem responsável é criada (opcional, RN-43)');
    criados.lojas.push(loja.id);
    assert.ok(!loja.lider_responsavel);
  });

  it('loja EXISTENTE sem responsável na planilha é atualizada (não é erro) e mantém o responsável atual', async () => {
    const codigo = `RATU${sufixo}`;
    const { rows } = await query(
      `INSERT INTO lojas (codigo_loja, nome_loja, estado, status, lider_responsavel)
       VALUES ($1, 'Loja Existente', 'CE', 'EM_IMPLANTACAO', 'Responsável Atual') RETURNING id`,
      [codigo],
    );
    criados.lojas.push(rows[0].id);

    const envio = await enviar(csv([`${codigo};Loja Existente Renomeada;;;;;CE;Fortaleza;;;;;;`], semColunaResponsavel));
    const preview = await analisar(envio.dados.importacao.id);
    assert.equal(preview.status, 200);
    const linha = preview.dados.linhas[0];
    assert.equal(linha.situacao, 'ATUALIZAR', JSON.stringify(linha.mensagens));
    assert.ok(!codigosDe(linha).includes('RESPONSAVEL_VAZIO'));

    const resultado = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    assert.equal(resultado.dados.atualizados, 1, JSON.stringify(resultado.dados.resultado));

    const loja = await buscarPorCodigo(codigo);
    assert.equal(loja.nome_loja, 'Loja Existente Renomeada');
    assert.equal(loja.lider_responsavel, 'Responsável Atual', 'responsável vazio na planilha preserva o atual');
  });

  it('com o nome do responsável: PRONTO e a loja nasce com lider_responsavel igual ao nome', async () => {
    const codigo = `RVAL${sufixo}`;
    const nome = `Maria das Dores ${sufixo}`;
    const envio = await enviar(csv([
      `${codigo};Loja Com Responsável;;;${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nome}`,
    ]));
    const preview = await analisar(envio.dados.importacao.id);
    const linha = preview.dados.linhas[0];
    assert.equal(linha.situacao, 'PRONTO', JSON.stringify(linha.mensagens));
    assert.equal(linha.lider_responsavel, nome);
    for (const antigo of ['responsavel_email', 'responsavel_usuario_id', 'responsavel_nome']) {
      assert.ok(!(antigo in linha), `a linha não deveria mais trazer ${antigo}`);
    }

    const resultado = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    assert.equal(resultado.status, 200);
    assert.equal(resultado.dados.criados, 1);

    const loja = await buscarPorCodigo(codigo);
    assert.ok(loja);
    criados.lojas.push(loja.id);
    assert.equal(loja.lider_responsavel, nome);
  });
});

describe('modelo e relatório', () => {
  it('baixa o modelo em xlsx', async () => {
    const resposta = await fetch(`${base}/lojas/importacoes/modelo`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(resposta.status, 200);
    assert.match(resposta.headers.get('content-type') ?? '', /spreadsheetml/);
  });

  it('baixa o relatório de erros depois de uma importação parcial', async () => {
    const codigoBom = `REL${sufixo}`;
    const cnpjBom = cnpjTeste(`${sufixo}REL`);
    const conteudo = csv([
      `${codigoBom};Loja Relatório;;${cnpjBom};${regionalCodigo};${marcaCodigo};CE;Fortaleza;;;;;;;${nomeResponsavel}`,
      `;Loja Sem Código Relatório;;;;;;;;;;;;;${nomeResponsavel}`,
    ]);
    const envio = await enviar(conteudo);
    const preview = await analisar(envio.dados.importacao.id);
    const resultado = await confirmar(envio.dados.importacao.id, { linhas: preview.dados.linhas });
    assert.equal(resultado.dados.importacao.status, 'CONCLUIDA_PARCIAL');

    const loja = await buscarPorCodigo(codigoBom);
    criados.lojas.push(loja.id);

    const relatorio = await fetch(`${base}/lojas/importacoes/${envio.dados.importacao.id}/relatorio`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(relatorio.status, 200);
    assert.match(relatorio.headers.get('content-type') ?? '', /spreadsheetml/);
  });
});
