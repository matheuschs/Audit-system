import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { criarApp } from '../../src/app.js';
import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { PERFIS } from '../../src/config/constants.js';
import { ehProibido } from '../../src/middlewares/blindCountGuard.js';
import { limparMassaDeTeste } from '../limpeza.js';
import { cnpjTeste } from '../utils/cnpjTeste.js';

/**
 * RN-71 — uma pessoa só (Gestor de Auditoria ou Auditor) faz o ciclo inteiro da auditoria.
 * TESTE: toda a massa leva o sufixo e é removida no teardown.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = `QAAUTO${randomUUID().slice(0, 6)}`;

let servidor;
let base;
let regionalId;
let marcaId;
let lojaId;
const tokens = {};
const usuarios = {};
const produtos = [];
const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };

async function req(caminho, { metodo = 'GET', corpo, form, como = 'admin' } = {}) {
  const headers = { Accept: 'application/json', Authorization: `Bearer ${tokens[como]}` };
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo, headers, body: form ?? (corpo ? JSON.stringify(corpo) : undefined),
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(apelido, perfil, escopo = null) {
  const email = `${apelido}.${randomUUID().slice(0, 6)}@exemplo.local`;
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`TESTE ${apelido} ${sufixo}`, email, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  await query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
     SELECT $1, id, $3, $4 FROM perfis WHERE codigo = $2`,
    [rows[0].id, perfil, escopo ? 'LOJA' : 'GLOBAL', escopo],
  );
  return { id: String(rows[0].id), email };
}

async function entrar(apelido, email) {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, senha: SENHA }),
  });
  tokens[apelido] = (await r.json()).access_token;
}

function campoProibidoEm(valor, caminho = '') {
  if (valor === null || typeof valor !== 'object') return null;
  for (const [chave, filho] of Object.entries(valor)) {
    const atual = Array.isArray(valor) ? `${caminho}[${chave}]` : (caminho ? `${caminho}.${chave}` : chave);
    if (!Array.isArray(valor) && ehProibido(chave)) return atual;
    const achado = campoProibidoEm(filho, atual);
    if (achado) return achado;
  }
  return null;
}

async function importarSaldo(auditoriaId, como) {
  const csv = ['Codigo;Descricao;Estoque;Custo', ...produtos.map((p, i) => `${p.codigo};Item ${i};${5 + i};2,00`)];
  const form = new FormData();
  form.append('arquivo', new Blob([csv.join('\n')], { type: 'text/csv' }), 'saldo.csv');
  const envio = await req(`/auditorias/${auditoriaId}/importacoes`, { metodo: 'POST', form, como });
  assert.equal(envio.status, 201, JSON.stringify(envio.dados));
  const imp = envio.dados.importacao.id;
  await req(`/auditorias/${auditoriaId}/importacoes/${imp}/validar`, {
    metodo: 'POST', como,
    corpo: { mapeamento: { Codigo: 'codigo_produto', Descricao: 'descricao', Estoque: 'quantidade', Custo: 'custo_unitario' }, separador_decimal: ',' },
  });
  const aplicada = await req(`/auditorias/${auditoriaId}/importacoes/${imp}/aplicar`, { metodo: 'POST', como });
  assert.equal(aplicada.status, 200, JSON.stringify(aplicada.dados));
}

/** A loja só admite uma auditoria aberta por vez. */
async function cancelar(id, como) {
  const r = await req(`/auditorias/${id}/cancelar`, {
    metodo: 'POST', como, corpo: { motivo: 'TESTE: encerrando o cenário do teste' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
}

const lote = (contagemId, areaId, codigo, quantidade) => ({
  contagem_id: contagemId,
  area_id: areaId,
  dispositivo_id: `teste-${sufixo}`,
  scans: [{ client_uuid: randomUUID(), codigo_lido: codigo, quantidade, tipo_entrada: 'SCANNER', lido_em: new Date().toISOString() }],
});

/** Ciclo inteiro, de uma pessoa só: não usa nenhum outro usuário que não o `como`. */
async function cicloSolo(como) {
  const criada = await req('/auditorias', {
    metodo: 'POST', como,
    corpo: { loja_id: lojaId, data_prevista: '2026-12-20', setores: [], conduzir_sozinho: true },
  });
  assert.equal(criada.status, 201, JSON.stringify(criada.dados));
  const id = criada.dados.id;
  criados.auditorias.push(id);
  assert.equal(criada.dados.status, 'AGENDADA', 'sozinho, ela nasce agendada');
  const equipe = criada.dados.participantes.filter((p) => p.ativo && String(p.usuario.id) === usuarios[como].id);
  assert.deepEqual(equipe.map((p) => p.papel).sort(), ['AUDITOR', 'GESTOR']);

  await importarSaldo(id, como);
  const inicio = await req(`/auditorias/${id}/iniciar`, { metodo: 'POST', como });
  assert.equal(inicio.status, 200, JSON.stringify(inicio.dados));

  const painel = await req(`/auditorias/${id}/contagem`, { como });
  assert.equal(painel.status, 200, JSON.stringify(painel.dados));
  assert.equal(campoProibidoEm(painel.dados), null, 'a contagem não mostra saldo a quem conta');
  const contagemId = painel.dados.contagem.id;

  const setor = await req(`/auditorias/${id}/areas`, { metodo: 'POST', como, corpo: { nome: '1', linha: '1' } });
  assert.equal(setor.status, 201, JSON.stringify(setor.dados));
  const areaId = setor.dados.data.find((a) => a.nome === '1').id;

  const bip = await req(`/auditorias/${id}/contagem/scans`, {
    metodo: 'POST', como, corpo: lote(contagemId, areaId, produtos[0].codigo, 3),
  });
  assert.ok([200, 207].includes(bip.status), JSON.stringify(bip.dados));
  assert.equal(bip.dados.aceitos.length, 1);

  const fim = await req(`/auditorias/${id}/finalizar-contagem`, {
    metodo: 'POST', como, corpo: { fechar_setores_abertos: true },
  });
  assert.equal(fim.status, 200, JSON.stringify(fim.dados));
  assert.equal(fim.dados.auditoria.status, 'CONTAGEM_FINALIZADA');

  const alvo = produtos[1];
  const ajuste = await req(`/auditorias/${id}/itens/${alvo.id}/quantidade`, {
    metodo: 'PUT', como, corpo: { setores: [{ area_id: areaId, quantidade: 6 }], motivo: 'Achei na prateleira' },
  });
  assert.equal(ajuste.status, 200, JSON.stringify(ajuste.dados));
  assert.equal(Number(ajuste.dados.item.contagens.final), 6);

  const final = await req(`/auditorias/${id}/finalizar`, { metodo: 'POST', como, corpo: {} });
  assert.equal(final.status, 200, JSON.stringify(final.dados));
  const depois = await req(`/auditorias/${id}`, { como });
  assert.equal(depois.dados.status, 'FINALIZADA');
  return id;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  usuarios.admin = await criarUsuario('admin', PERFIS.ADMIN);
  usuarios.gestor = await criarUsuario('gestor', PERFIS.GESTOR_AUDITORIA);
  usuarios.auditor = await criarUsuario('auditor', PERFIS.AUDITOR);
  usuarios.ajudante = await criarUsuario('ajudante', PERFIS.AJUDANTE);
  for (const [apelido, u] of Object.entries(usuarios)) await entrar(apelido, u.email);

  regionalId = (await query('INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id', [`SO${sufixo.slice(-6)}`, `Regional ${sufixo}`])).rows[0].id;
  marcaId = (await query('INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id', [`SM${sufixo.slice(-6)}`, `Marca ${sufixo}`])).rows[0].id;
  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `SO${sufixo.slice(-6)}`, lider_responsavel: 'Responsável Teste', nome_loja: `TESTE Loja ${sufixo}`,
      cnpj: cnpjTeste(`${sufixo}-SO`), regional_id: regionalId, marca_id: marcaId, cidade: 'Iguatu', estado: 'CE',
    },
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  for (let i = 0; i < 2; i += 1) {
    const codigo = `QS${i}-${sufixo}`;
    const p = await req('/produtos', { metodo: 'POST', corpo: { codigo_produto: codigo, descricao: `TESTE item ${i}`, loja_id: lojaId } });
    criados.produtos.push(p.dados.id);
    produtos.push({ id: p.dados.id, codigo });
  }
});

after(async () => {
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = $1', [regionalId]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = $1', [marcaId]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('RN-71 — uma pessoa só faz o ciclo inteiro', () => {
  it('Gestor de Auditoria sozinho: cria, importa, inicia, conta, finaliza a contagem, edita e finaliza', async () => {
    await cicloSolo('gestor');
  });

  it('Auditor sozinho faz o mesmo ciclo', async () => {
    await cicloSolo('auditor');
  });

  it('sem ninguém que conte, a auditoria não agenda nem inicia (SEM_AUDITOR)', async () => {
    const criada = await req('/auditorias', {
      metodo: 'POST', como: 'gestor', corpo: { loja_id: lojaId, data_prevista: '2026-12-21', setores: [] },
    });
    assert.equal(criada.status, 201, JSON.stringify(criada.dados));
    const id = criada.dados.id;
    criados.auditorias.push(id);
    assert.equal(criada.dados.status, 'RASCUNHO');

    const agendar = await req(`/auditorias/${id}/agendar`, { metodo: 'POST', como: 'gestor' });
    assert.equal(agendar.status, 422);
    assert.equal(agendar.dados.error.detalhes.pendencias[0].codigo, 'SEM_AUDITOR');
    assert.match(agendar.dados.error.detalhes.pendencias[0].mensagem, /pessoa que conte/);

    // Incluir-se depois, pelo caminho de sempre, destrava.
    const eu = await req(`/auditorias/${id}/participantes`, {
      metodo: 'POST', como: 'gestor', corpo: { usuario_id: usuarios.gestor.id, papel: 'AUDITOR' },
    });
    assert.equal(eu.status, 201, JSON.stringify(eu.dados));
    const ok = await req(`/auditorias/${id}/agendar`, { metodo: 'POST', como: 'gestor' });
    assert.equal(ok.status, 200, JSON.stringify(ok.dados));
    await cancelar(id, 'gestor');
  });

  it('quem não pode contar não se inclui: Gestor de Loja e Ajudante nem criam; RN-36 e papel inválido seguem valendo', async () => {
    const corpo = { loja_id: lojaId, data_prevista: '2026-12-22', setores: [], conduzir_sozinho: true };

    const ajudante = await req('/auditorias', { metodo: 'POST', como: 'ajudante', corpo });
    assert.equal(ajudante.status, 403);

    // Gestor de Auditoria que também é Gestor desta loja: não audita a própria loja.
    const misto = await criarUsuario('misto', PERFIS.GESTOR_AUDITORIA);
    await query(
      `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id)
       SELECT $1, id, 'LOJA', $2 FROM perfis WHERE codigo = $3`, [misto.id, lojaId, PERFIS.GESTOR_LOJA],
    );
    await entrar('misto', misto.email);
    const recusada = await req('/auditorias', { metodo: 'POST', como: 'misto', corpo });
    assert.equal(recusada.status, 422, JSON.stringify(recusada.dados));
    assert.equal(recusada.dados.error.codigo, 'PAPEL_INVALIDO_GESTOR_LOJA');

    const { rows } = await query('SELECT count(*)::int AS n FROM auditorias WHERE loja_id = $1 AND data_prevista = $2', [lojaId, '2026-12-22']);
    assert.equal(rows[0].n, 0, 'a auditoria nem nasce');
  });

  it('o Auditor puro continua sem ver saldo durante a contagem', async () => {
    const criada = await req('/auditorias', {
      metodo: 'POST', como: 'auditor', corpo: { loja_id: lojaId, data_prevista: '2026-12-23', setores: [], conduzir_sozinho: true },
    });
    const id = criada.dados.id;
    criados.auditorias.push(id);
    await importarSaldo(id, 'auditor');
    await req(`/auditorias/${id}/iniciar`, { metodo: 'POST', como: 'auditor' });

    const painel = await req(`/auditorias/${id}/contagem`, { como: 'auditor' });
    assert.equal(campoProibidoEm(painel.dados), null);
    const areas = await req(`/auditorias/${id}/contagem/areas`, { como: 'auditor' });
    assert.equal(areas.status, 200);
    assert.equal(campoProibidoEm(areas.dados), null);
    await cancelar(id, 'auditor');
  });

  it('o Auditor sozinho não recebe saldo, custo nem preço em nenhuma resposta de scan ou de contagem', async () => {
    const criada = await req('/auditorias', {
      metodo: 'POST', como: 'auditor', corpo: { loja_id: lojaId, data_prevista: '2026-12-24', setores: [], conduzir_sozinho: true },
    });
    assert.equal(criada.status, 201, JSON.stringify(criada.dados));
    const id = criada.dados.id;
    criados.auditorias.push(id);
    await importarSaldo(id, 'auditor');
    await req(`/auditorias/${id}/iniciar`, { metodo: 'POST', como: 'auditor' });
    const painel = await req(`/auditorias/${id}/contagem`, { como: 'auditor' });
    const setor = await req(`/auditorias/${id}/areas`, { metodo: 'POST', como: 'auditor', corpo: { nome: '9', linha: '1' } });
    const areaId = setor.dados.data.find((a) => a.nome === '9').id;

    const bip = await req(`/auditorias/${id}/contagem/scans`, {
      metodo: 'POST', como: 'auditor', corpo: lote(painel.dados.contagem.id, areaId, produtos[0].codigo, 2),
    });
    assert.ok([200, 207].includes(bip.status), JSON.stringify(bip.dados));
    assert.equal(campoProibidoEm(bip.dados), null, `POST scans vazou ${campoProibidoEm(bip.dados)}`);

    for (const caminho of ['contagem', 'contagem/progresso', 'contagens', 'contagem/areas', 'contagem/meus-itens',
      'contagem/auditores', 'contagem/catalogo', 'contagem/recontagem']) {
      const r = await req(`/auditorias/${id}/${caminho}`, { como: 'auditor' });
      assert.ok(r.status < 500, `${caminho}: ${r.status}`);
      assert.equal(campoProibidoEm(r.dados), null, `${caminho} vazou ${campoProibidoEm(r.dados)}`);
    }
    await cancelar(id, 'auditor');
  });

  // SEM_PERMISSAO_CONTAR (guarda em auditoriaService.criar) não tem como ser exercida por HTTP hoje:
  // todo perfil com `auditoria.criar` (ADMIN, GESTOR_AUDITORIA, AUDITOR) também tem `auditoria.contar`
  // (conferido em PERMISSOES_POR_PERFIL); os demais nem chegam lá (403 de `auditoria.criar`, testado acima).
  it('a guarda SEM_PERMISSAO_CONTAR cobre perfil com criar e sem contar (chamada direta ao service)', async () => {
    const { criar } = await import('../../src/services/auditoria/auditoriaService.js');
    const semContar = { sub: usuarios.gestor.id, perms: ['auditoria.criar'], escopos: [{ p: PERFIS.GESTOR_AUDITORIA, t: 'GLOBAL', i: null }] };
    await assert.rejects(
      criar({ loja_id: lojaId, data_prevista: '2026-12-25', setores: [], conduzir_sozinho: true },
        { id: usuarios.gestor.id, nome: 'TESTE' }, semContar),
      (e) => e.codigo === 'SEM_PERMISSAO_CONTAR' || e.code === 'SEM_PERMISSAO_CONTAR',
    );
  });
});
