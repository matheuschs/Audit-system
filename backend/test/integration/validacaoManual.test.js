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
 * RN-20 — validação manual de item sem consenso, de ponta a ponta.
 *
 * Nenhum teste do projeto levava um item às três contagens realmente
 * discordando entre si (achado da revisão de cobertura da Fase 7):
 * `resultadoService.validarItem` e a rota que a expõe estavam sem nenhuma
 * cobertura, unitária ou de integração.
 *
 * O cenário: teórico 10, 1ª contagem 7, 2ª contagem 5, 3ª contagem 9 — três
 * números mutuamente diferentes e nenhum bate com o teórico, então
 * `apurarMaioria` não encontra maioria e o item fica `SEM_CONSENSO`, exigindo
 * confirmação manual de um gestor (não é dedução automática de código).
 *
 * De caminho, a mesma auditoria serve para fechar outro achado da mesma
 * revisão: `movimentacaoService.garantirJanela` (RN-15) nunca tinha sido
 * exercitada rejeitando uma movimentação fora da janela editável.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let token;
let tokenAuditor;
let lojaId;
let auditoriaId;
let produtoId;
let ean;
let regionalId;
let marcaId;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

async function req(caminho, { metodo = 'GET', corpo, comoAuditor = false } = {}) {
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${comoAuditor ? tokenAuditor : token}`,
  };
  if (corpo) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil) {
  const email = `validacao.${randomUUID().slice(0, 8)}@exemplo.local`;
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
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha: SENHA }),
  });
  return (await r.json()).access_token;
}

async function bipar(quantidade) {
  const r = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
    metodo: 'POST',
    comoAuditor: true,
    corpo: {
      dispositivo_id: `validacao-${sufixo}`,
      scans: Array.from({ length: quantidade }, () => ({
        client_uuid: randomUUID(), codigo_lido: ean, quantidade: 1,
        tipo_entrada: 'SCANNER', lido_em: new Date().toISOString(),
      })),
    },
  });
  assert.equal(r.status, 207, JSON.stringify(r.dados));
}

async function finalizarContagem() {
  const r = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, {
    metodo: 'POST', corpo: { scans_pendentes_no_dispositivo: 0 },
  });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  return r.dados;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  token = await entrar(admin.email);

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`VM${sufixo}`, `Regional Validação ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`VMM${sufixo}`, `Marca Validação ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `VM${sufixo}`, nome_loja: `Loja Validação ${sufixo}`, estado: 'SP',
      lider_responsavel: 'Responsável Teste',
      cidade: 'São Paulo', cnpj: cnpjTeste(sufixo), regional_id: regionalId, marca_id: marcaId,
    },
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  const produto = await req('/produtos', {
    metodo: 'POST', corpo: { codigo_produto: `VAL-${sufixo}`, descricao: 'Produto sem consenso', loja_id: lojaId },
  });
  produtoId = produto.dados.id;
  criados.produtos.push(produtoId);
  ean = `777${Date.now().toString().slice(-9)}`;
  await req(`/produtos/${produtoId}/codigos-barras`, {
    metodo: 'POST', corpo: { codigo_barras: ean, tipo: 'EAN13', principal: true },
  });

  const auditoria = await req('/auditorias', {
    metodo: 'POST',
    corpo: { loja_id: lojaId, data_prevista: '2026-09-01', descricao: 'Validação manual' },
  });
  auditoriaId = auditoria.dados.id;
  criados.auditorias.push(auditoriaId);

  const auditor = await criarUsuario(PERFIS.AUDITOR);
  tokenAuditor = await entrar(auditor.email);
  await req(`/auditorias/${auditoriaId}/participantes`, {
    metodo: 'POST', corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
  });

  const agendada = await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });
  assert.equal(agendada.status, 200, JSON.stringify(agendada.dados));

  const linhas = ['Codigo;Descricao;Estoque;Custo;Preco', `VAL-${sufixo};Produto sem consenso;10;10,00;25,00`];
  const form = new FormData();
  form.append('arquivo', new Blob([linhas.join('\n')], { type: 'text/csv' }), 'saldo.csv');
  const envio = await fetch(`${base}/auditorias/${auditoriaId}/importacoes`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form,
  });
  const dadosEnvio = await envio.json();
  assert.equal(envio.status, 201, JSON.stringify(dadosEnvio));

  const validada = await req(`/auditorias/${auditoriaId}/importacoes/${dadosEnvio.importacao.id}/validar`, {
    metodo: 'POST',
    corpo: {
      mapeamento: { Codigo: 'codigo_produto', Descricao: 'descricao', Estoque: 'quantidade', Custo: 'custo_unitario', Preco: 'preco_venda' },
      separador_decimal: ',',
    },
  });
  assert.equal(validada.status, 200, JSON.stringify(validada.dados));

  const aplicada = await req(`/auditorias/${auditoriaId}/importacoes/${dadosEnvio.importacao.id}/aplicar`, { metodo: 'POST' });
  assert.equal(aplicada.status, 200, JSON.stringify(aplicada.dados));

  const iniciada = await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });
  assert.equal(iniciada.status, 200, JSON.stringify(iniciada.dados));

  // Teórico 10, três contagens mutuamente diferentes: 7, 5, 9. Nenhuma bate
  // com o teórico nem entre si — sem maioria possível (RN-20).
  await bipar(7);
  const c1 = await finalizarContagem();
  assert.equal(c1.auditoria.status, 'EM_RECONTAGEM', JSON.stringify(c1));

  await bipar(5);
  const c2 = await finalizarContagem();
  assert.equal(c2.auditoria.status, 'EM_RECONTAGEM', JSON.stringify(c2));

  await bipar(9);
  const c3 = await finalizarContagem();
  // Máximo de 3 contagens atingido: sem mais recontagem automática, segue
  // para análise mesmo com o item ainda sem consenso — é o próprio caso que
  // a RN-20 existe para resolver.
  assert.equal(c3.recontagem_gerada, null, JSON.stringify(c3));
});

after(async () => {
  await query('UPDATE regionais SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('UPDATE marcas SET created_by = NULL, updated_by = NULL WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  await limparMassaDeTeste(criados);
  await query('DELETE FROM regionais WHERE id = ANY($1::bigint[])', [regionaisCriadas]).catch(() => {});
  await query('DELETE FROM marcas WHERE id = ANY($1::bigint[])', [marcasCriadas]).catch(() => {});
  servidor?.close();
  await pool.end();
});

describe('RN-20 — item chega sem consenso entre as três contagens', () => {
  it('o item aparece com SEM_CONSENSO e requer_validacao_manual', async () => {
    const r = await req(`/auditorias/${auditoriaId}/itens/${produtoId}`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.item.contagens.consenso, 'SEM_CONSENSO');
    assert.equal(r.dados.item.requer_validacao_manual, true);
  });

  it('o checklist de encerramento aponta a pendência', async () => {
    const r = await req(`/auditorias/${auditoriaId}/pendencias-encerramento`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.ok(r.dados.pendencias.some((p) => p.codigo === 'ITENS_SEM_CONSENSO'), JSON.stringify(r.dados));
  });

  it('o auditor (sem auditoria.analisar) não pode validar', async () => {
    const r = await req(`/auditorias/${auditoriaId}/itens/${produtoId}/validar`, {
      metodo: 'POST', comoAuditor: true, corpo: {},
    });
    assert.equal(r.status, 403, JSON.stringify(r.dados));
  });

  it('o gestor confirma o valor manualmente', async () => {
    const r = await req(`/auditorias/${auditoriaId}/itens/${produtoId}/validar`, {
      metodo: 'POST', corpo: { observacao: 'Conferido fisicamente: 9 unidades na prateleira.' },
    });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.requer_validacao_manual, false);
  });

  it('a pendência de encerramento some depois de validado', async () => {
    const r = await req(`/auditorias/${auditoriaId}/pendencias-encerramento`);
    assert.ok(!r.dados.pendencias.some((p) => p.codigo === 'ITENS_SEM_CONSENSO'), JSON.stringify(r.dados));
  });

  it('validar de novo o mesmo item recusa — não está mais pendente', async () => {
    const r = await req(`/auditorias/${auditoriaId}/itens/${produtoId}/validar`, {
      metodo: 'POST', corpo: { observacao: 'Segunda tentativa.' },
    });
    assert.equal(r.status, 422, JSON.stringify(r.dados));
    assert.equal(r.dados.error.codigo, 'ITEM_NAO_PENDENTE');
  });
});

describe('RN-15 — movimentação fora da janela editável', () => {
  it('encaminha a auditoria até depois da janela de movimentação', async () => {
    // O 3º round já esgotou o máximo de contagens (RN-19): sem mais
    // recontagem possível, `finalizar-contagem` avança direto para
    // EM_ANALISE sozinho — não é preciso (nem é aceito) chamar /analisar.
    const atual = await req(`/auditorias/${auditoriaId}`);
    assert.equal(atual.dados.status, 'EM_ANALISE', JSON.stringify(atual.dados));

    // 18/11/2026: sem aprovação — finalizar fecha a janela de movimentação.
    const finalizada = await req(`/auditorias/${auditoriaId}/finalizar`, { metodo: 'POST', corpo: {} });
    assert.equal(finalizada.status, 200, JSON.stringify(finalizada.dados));
    assert.equal(finalizada.dados.status, 'FINALIZADA');
  });

  it('recusa registrar movimentação depois de FINALIZADA', async () => {
    const r = await req(`/auditorias/${auditoriaId}/movimentacoes`, {
      metodo: 'POST',
      corpo: {
        produto_id: produtoId, tipo: 'ENTRADA', quantidade: '5',
        ocorrido_em: new Date().toISOString(),
      },
    });
    assert.equal(r.status, 422, JSON.stringify(r.dados));
    assert.equal(r.dados.error.codigo, 'FORA_DA_JANELA_DE_MOVIMENTACAO');
  });
});
