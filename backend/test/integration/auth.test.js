import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';

/**
 * Testes de integração da autenticação — exigem PostgreSQL com as migrations
 * e os seeds aplicados.
 *
 * Não destrutivo: cria usuários próprios com e-mails únicos e os remove no
 * final. Não trunca tabela nenhuma, então roda com segurança sobre a mesma
 * base de desenvolvimento.
 */

const SENHA = 'SenhaDeTeste123';
let servidor;
let base;
const criados = [];

async function criarUsuario(perfil, { senha = SENHA } = {}) {
  const email = `teste.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`Usuário ${perfil}`, email, await hashSenha(senha)],
  );
  const id = rows[0].id;
  criados.push(id);

  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo)
     SELECT $1, id, 'GLOBAL' FROM perfis WHERE codigo = $2`,
    [id, perfil],
  );
  return { id, email, senha };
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
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;
});

after(async () => {
  await limparMassaDeTeste({ usuarios: criados });
  servidor?.close();
  await pool.end();
});

describe('login', () => {
  it('recusa senha incorreta sem revelar se o e-mail existe', async () => {
    const usuario = await criarUsuario(PERFIS.AUDITOR);

    const senhaErrada = await req('/auth/login', {
      metodo: 'POST',
      corpo: { email: usuario.email, senha: 'errada1234567' },
    });
    const emailInexistente = await req('/auth/login', {
      metodo: 'POST',
      corpo: { email: 'ninguem@exemplo.local', senha: 'errada1234567' },
    });

    assert.equal(senhaErrada.status, 401);
    assert.equal(emailInexistente.status, 401);
    assert.equal(
      senhaErrada.dados.error.mensagem,
      emailInexistente.dados.error.mensagem,
      'as duas respostas precisam ser indistinguíveis',
    );
  });

  it('autentica e devolve permissões e escopos', async () => {
    const usuario = await criarUsuario(PERFIS.AUDITOR);
    const r = await req('/auth/login', {
      metodo: 'POST',
      corpo: { email: usuario.email, senha: SENHA },
    });

    assert.equal(r.status, 200);
    assert.ok(r.dados.access_token);
    assert.ok(r.dados.refresh_token);
    assert.equal(r.dados.vinculos[0].perfil, PERFIS.AUDITOR);
    assert.equal(r.dados.vinculos[0].escopo_tipo, 'GLOBAL');
  });

  it('nenhuma resposta de autenticação contém hash de senha', async () => {
    const usuario = await criarUsuario(PERFIS.AUDITOR);
    const login = await req('/auth/login', {
      metodo: 'POST',
      corpo: { email: usuario.email, senha: SENHA },
    });
    const eu = await req('/auth/me', { token: login.dados.access_token });

    for (const resposta of [login.dados, eu.dados]) {
      assert.ok(!JSON.stringify(resposta).includes('senha_hash'));
      assert.ok(!JSON.stringify(resposta).includes('$2b$'));
    }
  });
});

describe('rotação de refresh token', () => {
  it('emite um par novo e invalida o anterior', async () => {
    const usuario = await criarUsuario(PERFIS.AUDITOR);
    const login = await req('/auth/login', {
      metodo: 'POST',
      corpo: { email: usuario.email, senha: SENHA },
    });

    const renovado = await req('/auth/refresh', {
      metodo: 'POST',
      corpo: { refresh_token: login.dados.refresh_token },
    });

    assert.equal(renovado.status, 200);
    assert.notEqual(renovado.dados.refresh_token, login.dados.refresh_token);
    assert.notEqual(renovado.dados.access_token, login.dados.access_token);
  });

  /**
   * REGRESSÃO — bug encontrado na validação da Fase 1.
   *
   * A revogação da família rodava dentro da mesma transação do caminho feliz;
   * o `throw` logo depois causava ROLLBACK e desfazia a revogação. Resultado:
   * detectávamos o roubo do token, respondíamos 401 — e o token roubado
   * continuava funcionando.
   */
  it('reuso de token já rotacionado derruba a FAMÍLIA inteira', async () => {
    const usuario = await criarUsuario(PERFIS.AUDITOR);
    const login = await req('/auth/login', {
      metodo: 'POST',
      corpo: { email: usuario.email, senha: SENHA },
    });
    const renovado = await req('/auth/refresh', {
      metodo: 'POST',
      corpo: { refresh_token: login.dados.refresh_token },
    });

    // O "atacante" reapresenta o token antigo.
    const reuso = await req('/auth/refresh', {
      metodo: 'POST',
      corpo: { refresh_token: login.dados.refresh_token },
    });
    assert.equal(reuso.status, 401);

    // O token legítimo, emitido na renovação anterior, também precisa morrer.
    const legitimo = await req('/auth/refresh', {
      metodo: 'POST',
      corpo: { refresh_token: renovado.dados.refresh_token },
    });
    assert.equal(legitimo.status, 401, 'a família não foi revogada — a revogação sofreu rollback');

    // E o evento precisa estar na trilha, com a revogação efetivamente contada.
    // Usamos MAX porque a segunda tentativa também gera evento, aí com zero
    // tokens revogados — a família já tinha sido derrubada.
    const { rows } = await query(
      `SELECT count(*)::int AS eventos,
              MAX((contexto->>'tokens_revogados')::int) AS maior_revogacao
         FROM audit_logs
        WHERE usuario_id = $1 AND contexto->>'motivo' = 'REUSO_DE_REFRESH_TOKEN'`,
      [usuario.id],
    );
    assert.ok(rows[0].eventos >= 1, 'o evento de segurança precisa ficar registrado');
    assert.ok(
      Number(rows[0].maior_revogacao) >= 1,
      'a revogação da família precisa ter sido commitada, não revertida',
    );
  });

  it('token desconhecido é recusado', async () => {
    const r = await req('/auth/refresh', {
      metodo: 'POST',
      corpo: { refresh_token: 'a'.repeat(60) },
    });
    assert.equal(r.status, 401);
  });
});

describe('autorização', () => {
  it('rota protegida exige token', async () => {
    assert.equal((await req('/usuarios')).status, 401);
    assert.equal((await req('/usuarios', { token: 'nao.e.um.jwt' })).status, 401);
  });

  // RN-58 (23/11/2026): o Auditor lista usuários para montar a equipe. RN-67 (30/11/2026): ele
  // também cadastra, mas SÓ o perfil Ajudante; editar, excluir e mexer em perfis continuam fora.
  it('o auditor lista usuários e cadastra só Ajudante (RN-67), mas não edita, exclui nem muda perfis', async () => {
    const usuario = await criarUsuario(PERFIS.AUDITOR);
    const alvo = await criarUsuario(PERFIS.AJUDANTE);
    const login = await req('/auth/login', { metodo: 'POST', corpo: { email: usuario.email, senha: SENHA } });
    const token = login.dados.access_token;
    assert.equal((await req('/usuarios', { token })).status, 200);

    const ajudante = await req('/usuarios', {
      metodo: 'POST',
      token,
      corpo: { nome: 'Ajudante TESTE', email: `teste.${randomUUID().slice(0, 8)}@exemplo.local`, perfis: [{ perfil: PERFIS.AJUDANTE }] },
    });
    assert.equal(ajudante.status, 201, JSON.stringify(ajudante.dados));
    criados.push(ajudante.dados.id);

    // Qualquer perfil acima de Ajudante é recusado pela trava do cadastro.
    for (const perfil of [PERFIS.ADMIN, PERFIS.GESTOR_AUDITORIA, PERFIS.AUDITOR]) {
      const recusado = await req('/usuarios', {
        metodo: 'POST',
        token,
        corpo: { nome: 'Fulano de Tal', email: 'x@exemplo.local', perfis: [{ perfil }] },
      });
      assert.equal(recusado.status, 422, `${perfil}: ${JSON.stringify(recusado.dados)}`);
      assert.equal(recusado.dados.error.codigo, 'PERFIL_NAO_PERMITIDO');
    }

    // Sem usuario.editar, usuario.excluir e perfil.gerenciar.
    const edicao = await req(`/usuarios/${alvo.id}`, { metodo: 'PUT', token, corpo: { nome: 'Outro Nome' } });
    assert.equal(edicao.status, 403, JSON.stringify(edicao.dados));
    const exclusao = await req(`/usuarios/${alvo.id}`, { metodo: 'DELETE', token });
    assert.equal(exclusao.status, 403, JSON.stringify(exclusao.dados));
    const vinculo = await req(`/usuarios/${alvo.id}/perfis`, { metodo: 'POST', token, corpo: { perfil: PERFIS.ADMIN } });
    assert.equal(vinculo.status, 403, JSON.stringify(vinculo.dados));
  });

  it('gestor de loja não acessa a gestão de usuários', async () => {
    const usuario = await criarUsuario(PERFIS.GESTOR_LOJA);
    const login = await req('/auth/login', {
      metodo: 'POST',
      corpo: { email: usuario.email, senha: SENHA },
    });

    const listar = await req('/usuarios', { token: login.dados.access_token });
    assert.equal(listar.status, 403);
    assert.equal(listar.dados.error.codigo, 'NAO_AUTORIZADO');
    assert.ok(listar.dados.error.detalhes.permissoes_requeridas.includes('usuario.listar'));
  });

  it('administrador acessa a gestão de usuários', async () => {
    const usuario = await criarUsuario(PERFIS.ADMIN);
    const login = await req('/auth/login', {
      metodo: 'POST',
      corpo: { email: usuario.email, senha: SENHA },
    });

    const listar = await req('/usuarios?limit=1', { token: login.dados.access_token });
    assert.equal(listar.status, 200);
    assert.equal(listar.dados.data.length, 1);
    assert.ok(!JSON.stringify(listar.dados).includes('senha_hash'));
  });

  it('acesso negado fica registrado na trilha de auditoria', async () => {
    const usuario = await criarUsuario(PERFIS.GESTOR_LOJA);
    const login = await req('/auth/login', {
      metodo: 'POST',
      corpo: { email: usuario.email, senha: SENHA },
    });
    await req('/usuarios', { token: login.dados.access_token });

    // O log é gravado sem bloquear a resposta; damos uma janela curta.
    await new Promise((r) => setTimeout(r, 150));
    const { rows } = await query(
      `SELECT count(*)::int AS total FROM audit_logs
        WHERE usuario_id = $1 AND acao = 'ACESSO_NEGADO' AND entidade = 'rota'`,
      [usuario.id],
    );
    assert.ok(rows[0].total >= 1);
  });
});

describe('troca de senha', () => {
  it('recusa senha atual incorreta', async () => {
    const usuario = await criarUsuario(PERFIS.AUDITOR);
    const login = await req('/auth/login', {
      metodo: 'POST',
      corpo: { email: usuario.email, senha: SENHA },
    });

    const r = await req('/auth/trocar-senha', {
      metodo: 'POST',
      token: login.dados.access_token,
      corpo: { senha_atual: 'naoEhAtual123', senha_nova: 'OutraSenha12345' },
    });

    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'SENHA_ATUAL_INCORRETA');
  });

  it('trocar a senha encerra as sessões abertas', async () => {
    const usuario = await criarUsuario(PERFIS.AUDITOR);
    const login = await req('/auth/login', {
      metodo: 'POST',
      corpo: { email: usuario.email, senha: SENHA },
    });

    const troca = await req('/auth/trocar-senha', {
      metodo: 'POST',
      token: login.dados.access_token,
      corpo: { senha_atual: SENHA, senha_nova: 'SenhaTrocada12345' },
    });
    assert.equal(troca.status, 200);

    const renovar = await req('/auth/refresh', {
      metodo: 'POST',
      corpo: { refresh_token: login.dados.refresh_token },
    });
    assert.equal(renovar.status, 401);

    const senhaAntiga = await req('/auth/login', {
      metodo: 'POST',
      corpo: { email: usuario.email, senha: SENHA },
    });
    assert.equal(senhaAntiga.status, 401);
  });
});
