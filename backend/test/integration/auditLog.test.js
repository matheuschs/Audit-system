import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { ACAO_LOG, PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * Trilha de auditoria do sistema (seção 42).
 *
 * O que estes testes provam, e que nenhum teste anterior cobria: as
 * operações do dia a dia REALMENTE aparecem na trilha consultável, a
 * comparação antes×depois reflete a alteração que de fato aconteceu, o
 * recorte por módulo/ação/período/busca funciona, e — o mais importante
 * num sistema de auditoria — a trilha não pode ser alterada nem apagada
 * por quem consegue lê-la.
 *
 * Não destrutivo: cria a própria massa com sufixo único e a remove no fim.
 */

const SENHA = 'SenhaDeTeste123';
let servidor;
let base;
const usuariosCriados = [];
const lojasCriadas = [];
const regionaisCriadas = [];
const marcasCriadas = [];
let regionalId;
let marcaId;

// Loja ATIVA exige código/nome/CNPJ/regional/marca/cidade/UF (lojaValidator.js).
function dadosLoja(codigo, nome) {
  return {
    codigo_loja: codigo, nome_loja: nome, status: 'ATIVA',
    lider_responsavel: 'Responsável Teste',
    cnpj: cnpjTeste(`trilha-${codigo}`), regional_id: regionalId, marca_id: marcaId,
    cidade: 'Fortaleza', estado: 'CE',
  };
}
let tokenAdmin;
let tokenAuditor;

async function criarUsuario(perfil) {
  const email = `trilha.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Trilha ${perfil}`, email, await hashSenha(SENHA)],
  );
  usuariosCriados.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo)
     SELECT $1, id, 'GLOBAL' FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil],
  );
  return { id: rows[0].id, email };
}

async function req(caminho, { metodo = 'GET', corpo, token } = {}) {
  const headers = { Accept: 'application/json' };
  if (corpo) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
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
  return { status: resposta.status, dados, headers: resposta.headers };
}

async function entrar(email) {
  const { dados } = await req('/auth/login', {
    metodo: 'POST',
    corpo: { email, senha: SENHA },
  });
  return dados.access_token;
}

/** Primeiro evento da trilha que casa com o predicado, dentro do recorte. */
async function acharNaTrilha(consulta, predicado) {
  const { dados } = await req(`/logs?${consulta}&limit=50`, { token: tokenAdmin });
  return dados.data.find(predicado) ?? null;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  const auditor = await criarUsuario(PERFIS.AUDITOR);
  tokenAdmin = await entrar(admin.email);
  tokenAuditor = await entrar(auditor.email);

  const sufixo = randomUUID().slice(0, 8).toUpperCase();
  const { rows: r } = await query(
    'INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id',
    [`TR${sufixo}`, `Regional Trilha ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);
  const { rows: m } = await query(
    'INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id',
    [`TRM${sufixo}`, `Marca Trilha ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);
});

after(async () => {
  await limparMassaDeTeste({ usuarios: usuariosCriados, lojas: lojasCriadas });
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('permissão de acesso à trilha', () => {
  it('recusa quem não tem log.visualizar', async () => {
    const { status, dados } = await req('/logs', { token: tokenAuditor });
    assert.equal(status, 403);
    assert.equal(dados.error.codigo, 'NAO_AUTORIZADO');
  });

  it('Auditoria do Sistema e Configurações são só do ADMIN — o Gestor de Auditoria recebe 403', async () => {
    const gestor = await criarUsuario(PERFIS.GESTOR_AUDITORIA);
    const tokenGestor = await entrar(gestor.email);

    for (const rota of ['/logs', '/logs/resumo', '/configuracoes']) {
      const { status } = await req(rota, { token: tokenGestor });
      assert.equal(status, 403, `${rota} deveria ser 403 para o Gestor de Auditoria`);
    }
    const editar = await req('/configuracoes/contagem.recontagem_automatica', {
      metodo: 'PUT', token: tokenGestor, corpo: { valor: false },
    });
    assert.equal(editar.status, 403);

    // As listas que o Gestor usa DENTRO da auditoria continuam abertas.
    for (const rota of ['/criticidades', '/motivos-divergencia']) {
      const { status } = await req(rota, { token: tokenGestor });
      assert.equal(status, 200, `${rota} não pode fechar junto com Configurações`);
    }
    // Sem o fluxo de aprovação (RN-57), os motivos de devolução ficaram só em `configuracao.listar`
    // (docs/05-api.md): `auditoria.aprovar` saiu da rota em 18/11/2026.
    const devolucao = await req('/motivos-devolucao', { token: tokenGestor });
    assert.equal(devolucao.status, 403, '/motivos-devolucao é só de quem lista Configurações');

    for (const rota of ['/logs', '/configuracoes', '/motivos-devolucao']) {
      const { status } = await req(rota, { token: tokenAdmin });
      assert.equal(status, 200, `${rota} deveria abrir para o ADMIN`);
    }
  });

  it('a própria negação vira evento na trilha', async () => {
    await req('/logs', { token: tokenAuditor });
    const evento = await acharNaTrilha(
      `modulo=seguranca&acao=${ACAO_LOG.ACESSO_NEGADO}`,
      (l) => l.resumo.includes('/api/v1/logs'),
    );
    assert.ok(evento, 'acesso negado deveria estar na trilha');
    assert.equal(evento.modulo, 'seguranca');
  });

  it('exige autenticação', async () => {
    const { status } = await req('/logs');
    assert.equal(status, 401);
  });
});

describe('imutabilidade da trilha', () => {
  it('não expõe verbo de escrita em nenhuma rota de /logs', async () => {
    for (const metodo of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const { status } = await req('/logs/1', { metodo, token: tokenAdmin });
      assert.equal(status, 404, `${metodo} /logs/:id não deveria existir`);
    }
    const { status } = await req('/logs', { metodo: 'POST', token: tokenAdmin });
    assert.equal(status, 404);
  });

  it('o banco recusa UPDATE e DELETE mesmo por fora da API', async () => {
    await assert.rejects(
      () => query('UPDATE audit_logs SET acao = $1 WHERE id = (SELECT max(id) FROM audit_logs)', ['FRAUDE']),
      (erro) => erro.message.includes('AUDIT_LOG_IMUTAVEL'),
    );
    await assert.rejects(
      () => query('DELETE FROM audit_logs WHERE id = (SELECT max(id) FROM audit_logs)'),
      (erro) => erro.message.includes('AUDIT_LOG_IMUTAVEL'),
    );
  });
});

describe('eventos de usuário na trilha', () => {
  it('criar usuário aparece com o nome do registro afetado', async () => {
    const email = `novo.${randomUUID().slice(0, 8)}@exemplo.local`;
    const { status, dados } = await req('/usuarios', {
      metodo: 'POST',
      token: tokenAdmin,
      corpo: { nome: 'Fulano de Teste', email, perfis: [] },
    });
    assert.equal(status, 201);
    usuariosCriados.push(dados.id);

    const evento = await acharNaTrilha(
      `modulo=usuarios&acao=${ACAO_LOG.CRIAR}`,
      (l) => l.entidade_id === String(dados.id),
    );
    assert.ok(evento, 'criação de usuário deveria estar na trilha');
    assert.equal(evento.registro, 'Fulano de Teste');
    assert.equal(evento.resumo, 'Criou usuário');
  });

  it('editar usuário registra o antes e o depois do campo alterado', async () => {
    const email = `edita.${randomUUID().slice(0, 8)}@exemplo.local`;
    const { dados: criado } = await req('/usuarios', {
      metodo: 'POST',
      token: tokenAdmin,
      corpo: { nome: 'Nome Original', email, perfis: [] },
    });
    usuariosCriados.push(criado.id);

    await req(`/usuarios/${criado.id}`, {
      metodo: 'PUT',
      token: tokenAdmin,
      corpo: { nome: 'Nome Alterado' },
    });

    const evento = await acharNaTrilha(
      `modulo=usuarios&acao=${ACAO_LOG.ATUALIZAR}`,
      (l) => l.entidade_id === String(criado.id),
    );
    assert.ok(evento, 'edição de usuário deveria estar na trilha');

    const { dados: detalhe } = await req(`/logs/${evento.id}`, { token: tokenAdmin });
    const nome = detalhe.alteracoes.find((a) => a.campo === 'nome');
    assert.ok(nome, 'a alteração de nome deveria aparecer na comparação');
    assert.equal(nome.anterior, 'Nome Original');
    assert.equal(nome.novo, 'Nome Alterado');
    assert.equal(nome.rotulo, 'Nome');
  });

  it('alterar permissão registra o perfil concedido', async () => {
    const email = `perfil.${randomUUID().slice(0, 8)}@exemplo.local`;
    const { dados: criado } = await req('/usuarios', {
      metodo: 'POST',
      token: tokenAdmin,
      corpo: { nome: 'Ganha Perfil', email, perfis: [] },
    });
    usuariosCriados.push(criado.id);

    const { status } = await req(`/usuarios/${criado.id}/perfis`, {
      metodo: 'POST',
      token: tokenAdmin,
      corpo: { perfil: PERFIS.GESTOR_LOJA, escopo_tipo: 'GLOBAL' },
    });
    assert.equal(status, 201);

    const evento = await acharNaTrilha(
      `modulo=usuarios&acao=${ACAO_LOG.VINCULAR_PERFIL}`,
      (l) => l.resumo.includes(PERFIS.GESTOR_LOJA),
    );
    assert.ok(evento, 'concessão de perfil deveria estar na trilha');
  });

  it('não grava senha nos valores da trilha', async () => {
    const email = `segredo.${randomUUID().slice(0, 8)}@exemplo.local`;
    const { dados: criado } = await req('/usuarios', {
      metodo: 'POST',
      token: tokenAdmin,
      corpo: { nome: 'Com Senha', email, senha: 'SenhaSecreta987', perfis: [] },
    });
    usuariosCriados.push(criado.id);

    await req(`/usuarios/${criado.id}/resetar-senha`, {
      metodo: 'POST',
      token: tokenAdmin,
      corpo: { senha: 'OutraSenhaSecreta987' },
    });

    const { dados } = await req(
      `/logs?entidade=usuarios&entidade_id=${criado.id}&limit=20`,
      { token: tokenAdmin },
    );
    for (const linha of dados.data) {
      const { dados: detalhe } = await req(`/logs/${linha.id}`, { token: tokenAdmin });
      const bruto = JSON.stringify(detalhe);
      assert.ok(!bruto.includes('SenhaSecreta987'), 'senha vazou na trilha');
      assert.ok(!bruto.includes('OutraSenhaSecreta987'), 'senha redefinida vazou na trilha');
    }
  });
});

describe('eventos de loja na trilha', () => {
  let lojaId;

  it('criar loja aparece com código e nome resolvidos', async () => {
    const codigo = `T${randomUUID().slice(0, 6).toUpperCase()}`;
    const { status, dados } = await req('/lojas', {
      metodo: 'POST',
      token: tokenAdmin,
      corpo: dadosLoja(codigo, 'Loja Trilha Original'),
    });
    assert.equal(status, 201);
    lojaId = dados.id;
    lojasCriadas.push(lojaId);

    const evento = await acharNaTrilha(
      `modulo=lojas&acao=${ACAO_LOG.CRIAR}`,
      (l) => l.entidade_id === String(lojaId),
    );
    assert.ok(evento, 'criação de loja deveria estar na trilha');
    assert.match(evento.registro, /Loja Trilha Original/);
  });

  it('editar loja produz a comparação antes × depois', async () => {
    await req(`/lojas/${lojaId}`, {
      metodo: 'PUT',
      token: tokenAdmin,
      corpo: { nome_loja: 'Loja Trilha - PI' },
    });

    const evento = await acharNaTrilha(
      `modulo=lojas&acao=${ACAO_LOG.ATUALIZAR}`,
      (l) => l.entidade_id === String(lojaId),
    );
    assert.ok(evento);

    const { dados: detalhe } = await req(`/logs/${evento.id}`, { token: tokenAdmin });
    const campo = detalhe.alteracoes.find((a) => a.campo === 'nome_loja');
    assert.equal(campo.anterior, 'Loja Trilha Original');
    assert.equal(campo.novo, 'Loja Trilha - PI');
    // A origem da ação (seção 1) — só existe porque veio de uma requisição HTTP.
    assert.ok(detalhe.ip, 'o IP de origem deveria estar registrado');
  });

  it('desativar loja é descrito como desativação, não exclusão', async () => {
    const codigo = `D${randomUUID().slice(0, 6).toUpperCase()}`;
    const { dados } = await req('/lojas', {
      metodo: 'POST',
      token: tokenAdmin,
      corpo: dadosLoja(codigo, 'Loja Para Desativar'),
    });
    lojasCriadas.push(dados.id);
    await req(`/lojas/${dados.id}`, { metodo: 'DELETE', token: tokenAdmin });

    const evento = await acharNaTrilha(
      `modulo=lojas&acao=${ACAO_LOG.EXCLUIR}`,
      (l) => l.entidade_id === String(dados.id),
    );
    assert.ok(evento);
    assert.equal(evento.resumo, 'Desativou loja');
  });
});

describe('filtros e paginação', () => {
  it('filtra por módulo sem vazar evento de outro', async () => {
    const { dados } = await req('/logs?modulo=lojas&limit=20', { token: tokenAdmin });
    assert.ok(dados.data.length > 0);
    for (const linha of dados.data) assert.equal(linha.modulo, 'lojas');
  });

  it('filtra por ação', async () => {
    const { dados } = await req(`/logs?acao=${ACAO_LOG.CRIAR}&limit=10`, { token: tokenAdmin });
    for (const linha of dados.data) assert.equal(linha.acao, ACAO_LOG.CRIAR);
  });

  it('filtra por período e devolve vazio fora dele', async () => {
    const { dados } = await req('/logs?de=2020-01-01&ate=2020-01-02', { token: tokenAdmin });
    assert.equal(dados.data.length, 0);
  });

  it('recusa período invertido em vez de devolver lista vazia', async () => {
    const { status, dados } = await req('/logs?de=2026-09-05&ate=2026-09-01', { token: tokenAdmin });
    assert.equal(status, 400);
    assert.equal(dados.error.codigo, 'VALIDACAO');
  });

  it('busca textual encontra pelo valor gravado', async () => {
    const { dados } = await req('/logs?q=Loja Trilha&limit=10', { token: tokenAdmin });
    assert.ok(dados.data.length > 0, 'a busca deveria achar a loja criada acima');
  });

  it('pagina por cursor sem repetir linha', async () => {
    const primeira = await req('/logs?limit=5', { token: tokenAdmin });
    assert.equal(primeira.dados.data.length, 5);
    assert.ok(primeira.dados.meta.cursor);

    const segunda = await req(`/logs?limit=5&cursor=${primeira.dados.meta.cursor}`, {
      token: tokenAdmin,
    });
    const ids = new Set(primeira.dados.data.map((l) => l.id));
    for (const linha of segunda.dados.data) {
      assert.ok(!ids.has(linha.id), 'a segunda página repetiu uma linha da primeira');
    }
  });
});

describe('indicadores', () => {
  it('resumo descreve o mesmo recorte dos filtros', async () => {
    const { status, dados } = await req('/logs/resumo?modulo=lojas', { token: tokenAdmin });
    assert.equal(status, 200);
    assert.ok(dados.eventos > 0);
    assert.ok(dados.alteracoes > 0, 'as lojas criadas/editadas contam como alteração');
    assert.equal(dados.periodo.hoje, true, 'sem período informado, o recorte é hoje');
  });

  it('período explícito desliga o rótulo "hoje"', async () => {
    const { dados } = await req('/logs/resumo?de=2020-01-01&ate=2020-01-02', { token: tokenAdmin });
    assert.equal(dados.periodo.hoje, false);
    assert.equal(dados.eventos, 0);
  });
});

describe('exportação', () => {
  it('exporta CSV e registra a própria exportação na trilha', async () => {
    const antes = await req(`/logs?acao=${ACAO_LOG.EXPORTAR}&limit=1`, { token: tokenAdmin });

    const resposta = await fetch(`${base}/logs/export?formato=csv&modulo=lojas`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(resposta.status, 200);
    assert.match(resposta.headers.get('content-type'), /text\/csv/);
    const csv = await resposta.text();
    assert.match(csv.split('\r\n')[0], /Data\/hora;Usuário;Módulo/);

    const depois = await req(`/logs?acao=${ACAO_LOG.EXPORTAR}&limit=1`, { token: tokenAdmin });
    assert.notEqual(
      depois.dados.data[0]?.id,
      antes.dados.data[0]?.id,
      'a exportação deveria ter gerado um evento novo',
    );
    assert.match(depois.dados.data[0].resumo, /Exportou trilha de auditoria em CSV/);
  });

  it('exporta XLSX', async () => {
    const resposta = await fetch(`${base}/logs/export?formato=xlsx&modulo=lojas`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(resposta.status, 200);
    assert.match(resposta.headers.get('content-type'), /spreadsheetml/);
  });

  it('exportar relatório de divergências também entra na trilha', async () => {
    const resposta = await fetch(`${base}/relatorios/divergencias/export?formato=csv`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(resposta.status, 200);

    const evento = await acharNaTrilha(
      `acao=${ACAO_LOG.EXPORTAR}`,
      (l) => l.resumo.includes('divergências da rede'),
    );
    assert.ok(evento, 'a exportação de divergências deveria estar na trilha');
  });
});

describe('detalhe do evento', () => {
  it('devolve 404 para id inexistente', async () => {
    const { status, dados } = await req('/logs/999999999', { token: tokenAdmin });
    assert.equal(status, 404);
    assert.equal(dados.error.codigo, 'NAO_ENCONTRADO');
  });

  it('traz o catálogo de filtros que a tela consome', async () => {
    const { status, dados } = await req('/logs/catalogo', { token: tokenAdmin });
    assert.equal(status, 200);
    assert.ok(dados.modulos.some((m) => m.codigo === 'lojas' && m.rotulo === 'Lojas'));
    assert.ok(dados.acoes.some((a) => a.codigo === ACAO_LOG.ATUALIZAR && a.rotulo === 'Editou'));
  });
});
