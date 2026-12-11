import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { limparMassaDeTeste } from '../limpeza.js';

/**
 * Catálogo ÚNICO: o produto é da rede, não da loja.
 *
 * Cobre o que mudou com `1700000052_catalogo_unico`: o mesmo código não se repete
 * entre lojas, o produto aparece para qualquer loja, e a loja só entra na
 * resolução do bip pelo prefixo de EAN (SKU embutida no código de barras).
 *
 * NÃO chama `DELETE /produtos` como administrador: apagaria o catálogo inteiro do
 * banco de teste. A recusa para quem não é administrador está em `seguranca.test.js`.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 6).toUpperCase();
const PREFIXO = '7891033';
// SKU numérica própria deste teste: o catálogo é único e grande, um código fixo colidiria.
const SKU = `8${String(Date.now()).slice(-6)}`;
const CURTA = `9${String(Date.now()).slice(-4)}`;

let servidor;
let base;
let tokenAdmin;
let lojaA;
let lojaB;
let produtoId;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };

function comDigito(corpo) {
  const soma = [...corpo].reduce((acc, d, i) => acc + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
  return `${corpo}${(10 - (soma % 10)) % 10}`;
}

async function req(caminho, { metodo = 'GET', corpo } = {}) {
  const opcoes = { method: metodo, headers: { Authorization: `Bearer ${tokenAdmin}` } };
  if (corpo !== undefined) {
    opcoes.headers['Content-Type'] = 'application/json';
    opcoes.body = JSON.stringify(corpo);
  }
  const r = await fetch(`${base}${caminho}`, opcoes);
  const texto = await r.text();
  return { status: r.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarLoja(codigo) {
  const r = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `${codigo}${sufixo}`, nome_loja: `Loja ${codigo} ${sufixo}`, estado: 'PI',
      lider_responsavel: 'Responsável Teste',
    },
  });
  criados.lojas.push(r.dados.id);
  return r.dados.id;
}

const resolver = (codigo, lojaId) => req(`/produtos/resolver/${codigo}?loja_id=${lojaId}`);

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const email = `unico.${randomUUID().slice(0, 8)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ('Catálogo único', $1, $2, TRUE, FALSE) RETURNING id`,
    [email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [rows[0].id, PERFIS.ADMIN],
  );
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  tokenAdmin = (await login.json()).access_token;

  lojaA = await criarLoja('CUA');
  lojaB = await criarLoja('CUB');
});

after(async () => {
  await limparMassaDeTeste(criados);
  servidor?.close();
  await pool.end();
});

describe('catálogo único', () => {
  it('cadastra o produto sem informar loja', async () => {
    const r = await req('/produtos', {
      metodo: 'POST', corpo: { codigo_produto: SKU, descricao: `Produto ${SKU}` },
    });
    assert.equal(r.status, 201, JSON.stringify(r.dados));
    assert.equal(r.dados.loja_id, undefined);
    produtoId = r.dados.id;
    criados.produtos.push(produtoId);
  });

  it('o mesmo código não se repete: cadastrar de novo dá conflito', async () => {
    const r = await req('/produtos', {
      metodo: 'POST', corpo: { codigo_produto: SKU, descricao: 'Repetido', loja_id: lojaB },
    });
    assert.equal(r.status, 409);
  });

  it('o produto resolve em QUALQUER loja', async () => {
    for (const loja of [lojaA, lojaB]) {
      const r = await resolver(SKU, loja);
      assert.equal(r.status, 200);
      assert.equal(r.dados.produto_id, String(produtoId));
    }
  });

  it('o código de barras também é único na rede', async () => {
    const ean = comDigito(`56${String(Date.now()).slice(-10)}`);
    const um = await req(`/produtos/${produtoId}/codigos-barras`, {
      metodo: 'POST', corpo: { codigo_barras: ean, tipo: 'EAN13', fator_conversao: 1 },
    });
    assert.equal(um.status, 201);

    const outro = await req('/produtos', {
      metodo: 'POST',
      corpo: {
        codigo_produto: `${SKU}B`, descricao: 'Outro', codigos_barras: [{ codigo_barras: ean, tipo: 'EAN13' }],
      },
    });
    assert.equal(outro.status, 409);
  });

  it('a listagem não filtra por loja', async () => {
    const r = await req(`/produtos?q=${SKU}&limit=50`);
    assert.equal(r.status, 200);
    assert.ok(r.dados.data.some((p) => String(p.id) === String(produtoId)));
  });

  it('o resumo do catálogo responde', async () => {
    const r = await req('/produtos/resumo');
    assert.equal(r.status, 200);
    assert.ok(r.dados.total >= 1);
    for (const campo of ['ativos', 'provisorios', 'sem_codigo_barras']) assert.equal(typeof r.dados[campo], 'number');
  });
});

describe('prefixo de EAN (SKU embutida no código de barras) continua sendo da loja', () => {
  it('sem prefixo na loja, o EAN com a SKU embutida não resolve', async () => {
    const r = await resolver(comDigito(`${PREFIXO}${CURTA.padStart(5, '0')}`), lojaA);
    assert.equal(r.status, 404);
  });

  it('com prefixo na loja A, resolve pela SKU; a loja B segue sem a regra', async () => {
    // A SKU deste teste precisa caber nos 5 dígitos depois do prefixo.
    const curta = CURTA;
    const criado = await req('/produtos', {
      metodo: 'POST', corpo: { codigo_produto: curta, descricao: `Produto ${curta}` },
    });
    assert.equal(criado.status, 201, JSON.stringify(criado.dados));
    criados.produtos.push(criado.dados.id);

    await query('UPDATE lojas SET prefixos_ean = $2 WHERE id = $1', [lojaA, [PREFIXO]]);
    const embutido = comDigito(`${PREFIXO}${curta.padStart(5, '0')}`);

    const a = await resolver(embutido, lojaA);
    assert.equal(a.status, 200);
    assert.equal(a.dados.produto_id, String(criado.dados.id));
    assert.equal(a.dados.origem, 'PREFIXO_EAN');

    const b = await resolver(embutido, lojaB);
    assert.equal(b.status, 404);
  });

  it('dígito verificador errado não resolve', async () => {
    const curta = CURTA;
    const valido = comDigito(`${PREFIXO}${curta.padStart(5, '0')}`);
    const errado = `${valido.slice(0, 12)}${(Number(valido[12]) + 1) % 10}`;
    const r = await resolver(errado, lojaA);
    assert.equal(r.status, 404);
  });
});
