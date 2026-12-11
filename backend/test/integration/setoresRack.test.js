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
 * Rack do setor — só na auditoria de loja VD (pedido de 09/11/2026).
 *
 * Na VD o setor é rack + coluna + linha; na loja comum continua coluna + linha.
 * O rack entra na identidade do setor (rack 1 coluna 3 ≠ rack 2 coluna 3) e a
 * loja que não é VD recusa o campo em vez de ignorá-lo em silêncio.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let token;
let regionalId;
let marcaId;
let usuarioId;
const auditorias = {}; // vd | comum → id
const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };

async function req(caminho, { metodo = 'GET', corpo } = {}) {
  const headers = { Accept: 'application/json', Authorization: `Bearer ${token}` };
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarLojaEAuditoria(apelido, canal, setores) {
  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `RK${apelido}${sufixo}`.slice(0, 20), lider_responsavel: 'Responsável Teste',
      nome_loja: `Loja Rack ${apelido} ${sufixo}`, cnpj: cnpjTeste(`${sufixo}-RK${apelido}`),
      regional_id: regionalId, marca_id: marcaId, cidade: 'Iguatu', estado: 'CE', canal,
    },
  });
  assert.equal(loja.status, 201, JSON.stringify(loja.dados));
  criados.lojas.push(loja.dados.id);
  const auditoria = await req('/auditorias', {
    metodo: 'POST', corpo: { loja_id: loja.dados.id, data_prevista: '2026-11-20', ...(setores ? { setores } : { setores: [] }) },
  });
  assert.equal(auditoria.status, 201, JSON.stringify(auditoria.dados));
  criados.auditorias.push(auditoria.dados.id);
  return auditoria;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const email = `rack.${randomUUID().slice(0, 6)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ('Pessoa rack', $1, $2, TRUE, FALSE) RETURNING id`,
    [email, await hashSenha(SENHA)],
  );
  usuarioId = rows[0].id;
  criados.usuarios.push(usuarioId);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, 'GLOBAL', NULL FROM perfis WHERE codigo = $2`,
    [usuarioId, PERFIS.ADMIN],
  );
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, senha: SENHA }),
  });
  token = (await login.json()).access_token;

  const { rows: r } = await query(
    'INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id', [`RKR${sufixo}`, `Regional Rack ${sufixo}`],
  );
  regionalId = r[0].id;
  const { rows: m } = await query(
    'INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id', [`RKM${sufixo}`, `Marca Rack ${sufixo}`],
  );
  marcaId = m[0].id;
});

after(async () => {
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = $1', [regionalId]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = $1', [marcaId]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('rack do setor (VD)', () => {
  it('o cadastro da auditoria VD aceita setores com rack, e a auditoria informa o canal da loja', async () => {
    const r = await criarLojaEAuditoria('VD', 'VD', [
      { nome: '1', linha: 'A', rack: 1 },
      { nome: '1', linha: 'A', rack: 2 },
    ]);
    auditorias.vd = r.dados.id;
    assert.equal(r.dados.loja.canal, 'VD');
    const racks = r.dados.areas.map((a) => a.rack).sort();
    assert.deepEqual(racks, [1, 2], 'a mesma coluna e linha em racks diferentes são dois setores');
  });

  it('cria e edita setor com rack; o mesmo rack, coluna e linha é duplicado', async () => {
    const id = auditorias.vd;
    const criado = await req(`/auditorias/${id}/areas`, { metodo: 'POST', corpo: { nome: '3', linha: 'B', rack: 5 } });
    assert.equal(criado.status, 201, JSON.stringify(criado.dados));
    const s = criado.dados.data.find((a) => a.nome === '3' && a.rack === 5);
    assert.equal(s.linha, 'B');

    const repetido = await req(`/auditorias/${id}/areas`, { metodo: 'POST', corpo: { nome: '3', linha: 'B', rack: 5 } });
    assert.equal(repetido.status, 409);
    assert.equal(repetido.dados.error.codigo, 'SETOR_DUPLICADO');

    const outroRack = await req(`/auditorias/${id}/areas`, { metodo: 'POST', corpo: { nome: '3', linha: 'B', rack: 6 } });
    assert.equal(outroRack.status, 201, 'outro rack, mesma coluna e linha: outro setor');

    // O texto numérico também vale (o formulário manda número, mas a API é tolerante).
    const comoTexto = await req(`/auditorias/${id}/areas`, { metodo: 'POST', corpo: { nome: '4', rack: '7' } });
    assert.equal(comoTexto.status, 201, JSON.stringify(comoTexto.dados));
    assert.equal(comoTexto.dados.data.find((a) => a.nome === '4').rack, 7);

    // Mudar o rack para um já ocupado por coluna e linha iguais é recusado; para um livre, passa.
    const colide = await req(`/auditorias/${id}/areas/${s.id}`, { metodo: 'PUT', corpo: { rack: 6 } });
    assert.equal(colide.status, 409);
    const edita = await req(`/auditorias/${id}/areas/${s.id}`, { metodo: 'PUT', corpo: { rack: 9 } });
    assert.equal(edita.status, 200, JSON.stringify(edita.dados));
    assert.equal(edita.dados.data.find((a) => String(a.id) === String(s.id)).rack, 9);

    // Corrigir só a coluna preserva o rack.
    const soColuna = await req(`/auditorias/${id}/areas/${s.id}`, { metodo: 'PUT', corpo: { nome: '8' } });
    const depois = soColuna.dados.data.find((a) => String(a.id) === String(s.id));
    assert.deepEqual([depois.rack, depois.nome, depois.linha], [9, '8', 'B']);
  });

  it('recusa rack inválido (zero, negativo, decimal, texto)', async () => {
    for (const rack of [0, -1, 1.5, 'abc']) {
      const r = await req(`/auditorias/${auditorias.vd}/areas`, { metodo: 'POST', corpo: { nome: '20', rack } });
      assert.equal(r.status, 400, `rack ${JSON.stringify(rack)}: ${JSON.stringify(r.dados)}`);
    }
  });

  it('o rack vem na lista de setores e fica na trilha de auditoria', async () => {
    const detalhe = await req(`/auditorias/${auditorias.vd}`);
    assert.equal(detalhe.status, 200, JSON.stringify(detalhe.dados));
    assert.ok(detalhe.dados.areas.some((a) => a.rack === 9));
    const { rows } = await query(
      `SELECT valores_novos FROM audit_logs
        WHERE auditoria_id = $1 AND entidade = 'auditoria_areas' AND acao = 'ATUALIZAR'
        ORDER BY id DESC LIMIT 1`,
      [auditorias.vd],
    );
    assert.ok('rack' in rows[0].valores_novos, 'a edição registra o rack');
  });
});

describe('loja comum não usa rack', () => {
  it('recusa rack no cadastro, na criação e na edição; coluna e linha seguem normais', async () => {
    const recusado = await req('/lojas', {
      metodo: 'POST',
      corpo: {
        codigo_loja: `RKL${sufixo}`, lider_responsavel: 'Responsável Teste', nome_loja: `Loja Comum ${sufixo}`,
        cnpj: cnpjTeste(`${sufixo}-RKL`), regional_id: regionalId, marca_id: marcaId, cidade: 'Iguatu', estado: 'CE', canal: 'LJ',
      },
    });
    assert.equal(recusado.status, 201, JSON.stringify(recusado.dados));
    criados.lojas.push(recusado.dados.id);

    const noCadastro = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: recusado.dados.id, data_prevista: '2026-11-20', setores: [{ nome: '1', rack: 2 }] },
    });
    assert.equal(noCadastro.status, 422, JSON.stringify(noCadastro.dados));
    assert.equal(noCadastro.dados.error.codigo, 'RACK_SO_EM_LOJA_VD');

    const ok = await req('/auditorias', {
      metodo: 'POST',
      corpo: { loja_id: recusado.dados.id, data_prevista: '2026-11-20', setores: [{ nome: '1', linha: 'A' }] },
    });
    assert.equal(ok.status, 201, JSON.stringify(ok.dados));
    criados.auditorias.push(ok.dados.id);
    assert.equal(ok.dados.loja.canal, 'LJ');
    assert.equal(ok.dados.areas[0].rack, null);

    const criacao = await req(`/auditorias/${ok.dados.id}/areas`, { metodo: 'POST', corpo: { nome: '2', rack: 3 } });
    assert.equal(criacao.status, 422);
    assert.equal(criacao.dados.error.codigo, 'RACK_SO_EM_LOJA_VD');

    const setor = ok.dados.areas[0];
    const edicao = await req(`/auditorias/${ok.dados.id}/areas/${setor.id}`, { metodo: 'PUT', corpo: { rack: 3 } });
    assert.equal(edicao.status, 422);
    assert.equal(edicao.dados.error.codigo, 'RACK_SO_EM_LOJA_VD');
  });
});

describe('caixa (tipo de setor, qualquer caractere)', () => {
  it('cria caixa só com o número; repetida é duplicada, mas "Caixa 5" e "Coluna 5" convivem', async () => {
    const id = auditorias.vd;
    const criada = await req(`/auditorias/${id}/areas`, { metodo: 'POST', corpo: { nome: '5', tipo: 'CAIXA' } });
    assert.equal(criada.status, 201, JSON.stringify(criada.dados));
    const caixa = criada.dados.data.find((a) => a.tipo === 'CAIXA');
    assert.deepEqual([caixa.nome, caixa.linha, caixa.rack], ['5', null, null]);
    // Setor/caixa novo sobe para o topo da lista (23/11/2026): o auditor não rola a tela.
    assert.equal(criada.dados.data[0].id, caixa.id, 'a caixa recém-criada é a primeira da lista');

    const repetida = await req(`/auditorias/${id}/areas`, { metodo: 'POST', corpo: { nome: '5', tipo: 'CAIXA' } });
    assert.equal(repetida.status, 409);
    assert.equal(repetida.dados.error.codigo, 'SETOR_DUPLICADO');

    const coluna = await req(`/auditorias/${id}/areas`, { metodo: 'POST', corpo: { nome: '5', rack: 1 } });
    assert.equal(coluna.status, 201, JSON.stringify(coluna.dados));
    assert.equal(coluna.dados.data.find((a) => a.nome === '5' && a.tipo === 'SETOR').rack, 1);
    const colunaNova = coluna.dados.data.find((a) => a.nome === '5' && a.tipo === 'SETOR');
    assert.equal(coluna.dados.data[0].id, colunaNova.id, 'o setor mais novo fica no topo, acima da caixa');

    // Sem `tipo` é setor, como sempre foi.
    const semTipo = await req(`/auditorias/${id}/areas`, { metodo: 'POST', corpo: { nome: '31', linha: 'C', rack: 1 } });
    assert.equal(semTipo.dados.data.find((a) => a.nome === '31').tipo, 'SETOR');
  });

  it('a caixa recusa linha e rack', async () => {
    const id = auditorias.vd;
    for (const [corpo, codigo] of [
      [{ nome: '6', tipo: 'CAIXA', linha: 'A' }, 'CAIXA_SO_NUMERO'],
      [{ nome: '6', tipo: 'CAIXA', rack: 2 }, 'CAIXA_SO_NUMERO'],
    ]) {
      const r = await req(`/auditorias/${id}/areas`, { metodo: 'POST', corpo });
      assert.equal(r.status, 422, JSON.stringify(corpo));
      assert.equal(r.dados.error.codigo, codigo);
    }
    const tipoInvalido = await req(`/auditorias/${id}/areas`, { metodo: 'POST', corpo: { nome: '7', tipo: 'GAVETA' } });
    assert.equal(tipoInvalido.status, 400);
  });

  it('edita o número da caixa; linha e rack continuam proibidos; o tipo não muda', async () => {
    const id = auditorias.vd;
    const detalhe = await req(`/auditorias/${id}`);
    const caixa = detalhe.dados.areas.find((a) => a.tipo === 'CAIXA');

    const edita = await req(`/auditorias/${id}/areas/${caixa.id}`, { metodo: 'PUT', corpo: { nome: '8' } });
    assert.equal(edita.status, 200, JSON.stringify(edita.dados));
    const depois = edita.dados.data.find((a) => String(a.id) === String(caixa.id));
    assert.deepEqual([depois.tipo, depois.nome], ['CAIXA', '8']);

    const comLinha = await req(`/auditorias/${id}/areas/${caixa.id}`, { metodo: 'PUT', corpo: { linha: 'A' } });
    assert.equal(comLinha.status, 422);
    const comTexto = await req(`/auditorias/${id}/areas/${caixa.id}`, { metodo: 'PUT', corpo: { nome: 'CX 8-b' } });
    assert.equal(comTexto.status, 200, JSON.stringify(comTexto.dados));
  });

  it('a caixa e o setor aceitam qualquer caractere e nome sem limite', async () => {
    const id = auditorias.vd;
    const longa = `A${'1'.repeat(150)}`;
    const letras = await req(`/auditorias/${id}/areas`, { metodo: 'POST', corpo: { nome: 'A12-b / ç', tipo: 'CAIXA' } });
    assert.equal(letras.status, 201, JSON.stringify(letras.dados));
    const grande = await req(`/auditorias/${id}/areas`, { metodo: 'POST', corpo: { nome: longa, tipo: 'CAIXA' } });
    assert.equal(grande.status, 201, JSON.stringify(grande.dados));
    assert.ok(grande.dados.data.some((a) => a.tipo === 'CAIXA' && a.nome === longa));

    // O nome do setor também é livre e sem limite (24/11/2026): qualquer caractere, qualquer tamanho.
    const setorLongo = await req(`/auditorias/${id}/areas`, {
      metodo: 'POST', corpo: { nome: `Corredor A/${'x'.repeat(200)} — vitrine #3 (fundo)` },
    });
    assert.equal(setorLongo.status, 201, JSON.stringify(setorLongo.dados));
  });

  it('a caixa não entra nas sugestões de coluna da loja', async () => {
    const r = await req(`/auditorias/${auditorias.vd}/setores/sugestoes`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.ok(!r.dados.sugestoes.some((s) => s.nome === '8'));
  });
});
