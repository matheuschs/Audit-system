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
 * Apuração de ponta a ponta: da contagem à divergência confirmada.
 *
 * O cenário é montado para produzir uma de cada classificação, e os números
 * são conferíveis à mão — é isso que a entrega da Fase 4 pede. Cada produto
 * abaixo existe para exercitar um caminho:
 *
 *   CONF  teórico 10, contado 10        → CONFORME
 *   FALT  teórico 10, contado  8        → FALTA        (R$ -20,00)
 *   NLOC  teórico 10, nunca bipado      → NAO_LOCALIZADO
 *   SOBR  teórico 10, contado 13        → SOBRA        (R$ +30,00)
 *   INES  fora do saldo, contado  5     → INESPERADO
 *
 * Custo de R$ 10,00 e preço de R$ 25,00 em todos, para a conta ficar legível.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8);

let servidor;
let base;
let token;
let tokenAuditor;
let lojaId;
let auditoriaId;
let regionalId;
let marcaId;

const produtos = {};        // codigo -> { id, ean }
const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
const regionaisCriadas = [];
const marcasCriadas = [];

async function req(caminho, { metodo = 'GET', corpo, form, comoAuditor = false } = {}) {
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${comoAuditor ? tokenAuditor : token}`,
  };
  if (corpo) headers['Content-Type'] = 'application/json';

  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers,
    body: form ?? (corpo ? JSON.stringify(corpo) : undefined),
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : null };
}

async function criarUsuario(perfil) {
  const email = `resultado.${randomUUID().slice(0, 8)}@exemplo.local`;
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

/** Envia um lote de bipagens do produto informado. */
async function bipar(codigo, vezes) {
  if (!vezes) return;
  const r = await req(`/auditorias/${auditoriaId}/contagem/scans`, {
    metodo: 'POST',
    corpo: {
      area_id: undefined,
      dispositivo_id: `teste-${sufixo}`,
      scans: Array.from({ length: vezes }, () => ({
        client_uuid: randomUUID(),
        codigo_lido: produtos[codigo].ean,
        quantidade: 1,
        tipo_entrada: 'SCANNER',
        lido_em: new Date().toISOString(),
      })),
    },
  });
  assert.equal(r.status, 207, JSON.stringify(r.dados));
}

async function itemDe(codigo) {
  const r = await req(`/auditorias/${auditoriaId}/itens/${produtos[codigo].id}`);
  assert.equal(r.status, 200, `${codigo}: ${JSON.stringify(r.dados)}`);
  return r.dados.item;
}

before(async () => {
  servidor = criarApp().listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;

  const admin = await criarUsuario(PERFIS.ADMIN);
  token = await entrar(admin.email);

  const { rows: r } = await query(
    `INSERT INTO regionais (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`RS${sufixo}`, `Regional Resultado ${sufixo}`],
  );
  regionalId = r[0].id;
  regionaisCriadas.push(regionalId);

  const { rows: m } = await query(
    `INSERT INTO marcas (codigo, nome) VALUES ($1, $2) RETURNING id`,
    [`RSM${sufixo}`, `Marca Resultado ${sufixo}`],
  );
  marcaId = m[0].id;
  marcasCriadas.push(marcaId);

  const loja = await req('/lojas', {
    metodo: 'POST',
    corpo: {
      codigo_loja: `RS${sufixo}`, nome_loja: `Loja Resultado ${sufixo}`, estado: 'SP',
      lider_responsavel: 'Responsável Teste',
      cidade: 'São Paulo', cnpj: cnpjTeste(sufixo), regional_id: regionalId, marca_id: marcaId,
    },
  });
  lojaId = loja.dados.id;
  criados.lojas.push(lojaId);

  const semente = Date.now().toString().slice(-9);
  for (const [indice, codigo] of ['CONF', 'FALT', 'NLOC', 'SOBR', 'INES'].entries()) {
    const p = await req('/produtos', {
      metodo: 'POST',
      corpo: { codigo_produto: `${codigo}-${sufixo}`, descricao: `Produto ${codigo}`, loja_id: lojaId },
    });
    const ean = `789${semente}${indice}`;
    await req(`/produtos/${p.dados.id}/codigos-barras`, {
      metodo: 'POST',
      corpo: { codigo_barras: ean, tipo: 'EAN13', principal: true },
    });
    produtos[codigo] = { id: p.dados.id, ean };
    criados.produtos.push(p.dados.id);
  }

  const auditoria = await req('/auditorias', {
    metodo: 'POST',
    corpo: { loja_id: lojaId, data_prevista: '2026-09-15', descricao: 'Apuração' },
  });
  auditoriaId = auditoria.dados.id;
  criados.auditorias.push(auditoriaId);

  const auditor = await criarUsuario(PERFIS.AUDITOR);
  await req(`/auditorias/${auditoriaId}/participantes`, {
    metodo: 'POST',
    corpo: { usuario_id: auditor.id, papel: 'AUDITOR' },
  });
  tokenAuditor = await entrar(auditor.email);

  await req(`/auditorias/${auditoriaId}/agendar`, { metodo: 'POST' });

  // Saldo: 10 unidades de cada, menos INES, que fica fora do arquivo.
  const linhas = ['Codigo;Descricao;Estoque;Custo;Preco'];
  for (const codigo of ['CONF', 'FALT', 'NLOC', 'SOBR']) {
    linhas.push(`${codigo}-${sufixo};Produto ${codigo};10;10,00;25,00`);
  }

  const form = new FormData();
  form.append('arquivo', new Blob([linhas.join('\n')], { type: 'text/csv' }), 'saldo.csv');
  const envio = await req(`/auditorias/${auditoriaId}/importacoes`, { metodo: 'POST', form });
  const importacaoId = envio.dados.importacao.id;

  await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/validar`, {
    metodo: 'POST',
    corpo: {
      mapeamento: {
        Codigo: 'codigo_produto',
        Descricao: 'descricao',
        Estoque: 'quantidade',
        Custo: 'custo_unitario',
        Preco: 'preco_venda',
      },
      separador_decimal: ',',
    },
  });
  await req(`/auditorias/${auditoriaId}/importacoes/${importacaoId}/aplicar`, { metodo: 'POST' });
  await req(`/auditorias/${auditoriaId}/iniciar`, { metodo: 'POST' });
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

describe('primeira contagem e apuração automática', () => {
  it('encerrar a contagem apura o resultado e abre a recontagem no mesmo passo', async () => {
    await bipar('CONF', 10);
    await bipar('FALT', 8);
    await bipar('SOBR', 13);
    await bipar('INES', 5);
    // NLOC não é bipado de propósito.

    const r = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, {
      metodo: 'POST',
      corpo: { scans_pendentes_no_dispositivo: 0 },
    });

    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.apuracao.total_itens, 5, 'quatro do saldo mais o inesperado');
    assert.equal(r.dados.apuracao.divergentes, 4);
    assert.ok(r.dados.recontagem_gerada, 'a recontagem sai junto (RN-17)');
    assert.equal(r.dados.recontagem_gerada.numero, 2);
    assert.equal(r.dados.recontagem_gerada.itens, 4);
  });

  it('a auditoria está em recontagem, com a contagem 2 parcial e aberta', async () => {
    const r = await req(`/auditorias/${auditoriaId}`);
    assert.equal(r.dados.status, 'EM_RECONTAGEM');

    const contagens = await req(`/auditorias/${auditoriaId}/contagens`);
    assert.equal(contagens.dados.data.length, 2);
    assert.equal(contagens.dados.data[0].status, 'FINALIZADA');
    assert.equal(contagens.dados.data[1].escopo, 'PARCIAL');
    assert.equal(contagens.dados.data[1].status, 'ABERTA');
    assert.equal(contagens.dados.data[1].motivo_geracao, 'DIVERGENCIA');
  });
});

describe('RN-16 — cada classificação no seu lugar', () => {
  it('contado igual ao teórico é conforme e não volta para a recontagem', async () => {
    const item = await itemDe('CONF');
    assert.equal(item.classificacao, 'CONFORME');
    assert.equal(item.divergencia.quantidade, '0.0000');
    assert.equal(item.exige_recontagem, false);
    assert.equal(item.criticidade, null);
  });

  it('contado a menos é falta, com valor negativo', async () => {
    const item = await itemDe('FALT');
    assert.equal(item.classificacao, 'FALTA');
    assert.equal(item.divergencia.quantidade, '-2.0000');
    assert.equal(item.divergencia.valor_custo, '-20.00');
    assert.equal(item.divergencia.valor_venda, '-50.00');
    assert.equal(item.divergencia.percentual, '-20.0000');
  });

  it('do saldo e nunca encontrado é NÃO LOCALIZADO', async () => {
    const item = await itemDe('NLOC');
    assert.equal(item.classificacao, 'NAO_LOCALIZADO');
    assert.equal(item.contagens.c1, '0.0000', 'o escopo da contagem 1 é o saldo inteiro');
    assert.equal(item.divergencia.valor_custo, '-100.00');
  });

  it('contado a mais é sobra, com valor positivo', async () => {
    const item = await itemDe('SOBR');
    assert.equal(item.classificacao, 'SOBRA');
    assert.equal(item.divergencia.quantidade, '3.0000');
    assert.equal(item.divergencia.valor_custo, '30.00');
  });

  it('fora do saldo é INESPERADO, com custo estimado', async () => {
    const item = await itemDe('INES');
    assert.equal(item.classificacao, 'INESPERADO');
    assert.equal(item.teorico.quantidade_teorica_ajustada, '0.0000');
    assert.equal(item.contagens.final, '5.0000');
    // Nunca houve snapshot deste produto em loja nenhuma: custo zero, e a
    // linha diz que é estimado em vez de fingir firmeza (RN-21).
    assert.equal(item.valores.custo_estimado, true);
    assert.equal(item.valores.custo_unitario, '0.000000');
  });
});

describe('RN-25 — líquida e absoluta no resumo', () => {
  it('a sobra não cancela a falta no número que importa', async () => {
    const r = await req(`/auditorias/${auditoriaId}/divergencias/resumo`);
    assert.equal(r.status, 200);

    const total = (campo) => r.dados.por_classificacao
      .reduce((soma, linha) => soma + Number(linha[campo]), 0);

    // Falta -20, não localizado -100, sobra +30, inesperado 0.
    assert.equal(total('liquida_custo'), -90);
    assert.equal(total('absoluta_custo'), 150);
    assert.equal(r.dados.contadores.divergentes, 4);
  });

  it('a lista de divergências exclui o conforme', async () => {
    const r = await req(`/auditorias/${auditoriaId}/divergencias?limit=50`);
    const classificacoes = r.dados.data.map((i) => i.classificacao);

    assert.equal(r.dados.data.length, 4);
    assert.ok(!classificacoes.includes('CONFORME'));
  });

  it('ordena por impacto financeiro absoluto, do maior para o menor', async () => {
    const r = await req(`/auditorias/${auditoriaId}/divergencias?ordenar=impacto_desc&limit=50`);
    const valores = r.dados.data.map((i) => Math.abs(Number(i.divergencia.valor_custo)));

    assert.deepEqual(valores, [...valores].sort((a, b) => b - a));
    assert.equal(valores[0], 100, 'o não localizado é o de maior impacto');
  });
});

describe('RN-07/RN-35 — o que o auditor alcança depois da contagem', () => {
  // Desde 03/11/2026 o auditor vê as DIVERGÊNCIAS (recontagem por edição);
  // o relatório completo (saldo, contagens e diferença de todos os itens) fica
  // fora do alcance dele enquanto a contagem não termina (RN-07/RN-49).
  it('o resultado completo é 403 SALDO_OCULTO para o auditor em recontagem', async () => {
    const r = await req(`/auditorias/${auditoriaId}/resultado`, { comoAuditor: true });
    assert.equal(r.status, 403, `/resultado deveria ser 403, veio ${r.status}`);
    assert.equal(r.dados?.error?.codigo, 'SALDO_OCULTO', JSON.stringify(r.dados));
  });

  it('o relatório da auditoria também é 403 SALDO_OCULTO para o auditor em recontagem', async () => {
    const r = await req(`/relatorios/auditoria/${auditoriaId}`, { comoAuditor: true });
    assert.equal(r.status, 403, `veio ${r.status}`);
  });

  it('o resultado completo abre para quem gere a auditoria', async () => {
    const r = await req(`/auditorias/${auditoriaId}/resultado`);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const rel = await req(`/relatorios/auditoria/${auditoriaId}`);
    assert.equal(rel.status, 200, JSON.stringify(rel.dados));
  });

  it('divergências, resumo e indicadores abrem para o auditor', async () => {
    for (const rota of ['/divergencias', '/indicadores', '/divergencias/resumo']) {
      const r = await req(`/auditorias/${auditoriaId}${rota}`, { comoAuditor: true });
      assert.equal(r.status, 200, `${rota} deveria ser 200, veio ${r.status}`);
    }
  });
});

describe('RN-18 — a recontagem decide', () => {
  it('a segunda contagem cobre só os divergentes', async () => {
    const r = await req(`/auditorias/${auditoriaId}/contagem`);
    assert.equal(r.dados.contagem.numero, 2);
    assert.equal(r.dados.contagem.total_itens_previstos, 4);
  });

  it('encerrar a recontagem leva a auditoria para análise', async () => {
    await bipar('FALT', 8);    // confirma a falta
    await bipar('SOBR', 10);   // bate com o sistema: a 1ª contagem errou
    await bipar('INES', 5);    // confirma o inesperado
    // NLOC continua sem aparecer.

    const r = await req(`/auditorias/${auditoriaId}/finalizar-contagem`, {
      metodo: 'POST',
      corpo: { scans_pendentes_no_dispositivo: 0 },
    });

    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.recontagem_gerada, null, 'nada ficou sem consenso');
    assert.equal(r.dados.auditoria.status, 'EM_ANALISE');
  });

  it('2ª igual à 1ª ⇒ divergência confirmada', async () => {
    const item = await itemDe('FALT');
    assert.equal(item.contagens.c1, '8.0000');
    assert.equal(item.contagens.c2, '8.0000');
    assert.equal(item.contagens.consenso, 'UNANIME');
    assert.equal(item.classificacao, 'FALTA');
    assert.equal(item.exige_recontagem, false);
  });

  it('2ª igual ao sistema ⇒ conforme após recontagem', async () => {
    const item = await itemDe('SOBR');
    assert.equal(item.contagens.c1, '13.0000');
    assert.equal(item.contagens.c2, '10.0000');
    assert.equal(item.contagens.final, '10.0000');
    assert.equal(item.classificacao, 'CONFORME_APOS_RECONTAGEM');
    assert.equal(item.divergencia.valor_custo, '0.00');
  });

  it('item conforme ficou fora do escopo da recontagem e manteve a 1ª contagem', async () => {
    const item = await itemDe('CONF');
    assert.equal(item.contagens.c2, null, 'null é fora do escopo, não zero contado');
    assert.equal(item.contagens.final, '10.0000');
    assert.equal(item.classificacao, 'CONFORME');
  });
});

describe('RN-23/RN-24 — indicadores', () => {
  it('acuracidade (por unidades) conta o conforme após recontagem como acerto', async () => {
    const r = await req(`/auditorias/${auditoriaId}/indicadores`);
    assert.equal(r.status, 200);

    // 5 SKUs: CONF conforme, SOBR conforme após recontagem, e 3 divergentes.
    assert.equal(r.dados.total_skus, 5);
    assert.equal(r.dados.skus_conformes, 1);
    assert.equal(r.dados.skus_conformes_pos_recontagem, 1);
    // Por unidades (RN-23): certas = 10 (CONF) + 10 (SOBR, após recontagem) + 8 (FALT) = 28, de 45
    // envolvidas (4 × 10 do saldo + 5 do inesperado) → 62,2222%.
    assert.equal(r.dados.unidades_corretas, '28.0000');
    assert.equal(r.dados.unidades_base, '45.0000');
    assert.equal(r.dados.acuracidade_sku, '62.2222');
  });

  it('o inesperado entra no denominador financeiro', async () => {
    const r = await req(`/auditorias/${auditoriaId}/indicadores`);

    // Teórico: 4 produtos × 10 un × R$ 10 = R$ 400.
    assert.equal(r.dados.valor_teorico_custo, '400.00');
    // Absoluta: falta 20 + não localizado 100 = R$ 120.
    assert.equal(r.dados.divergencia_absoluta_custo, '120.00');
    assert.equal(r.dados.divergencia_liquida_custo, '-120.00');
    // 1 − 120/400 = 70%.
    assert.equal(r.dados.acuracidade_financeira_custo, '70.0000');
    assert.equal(r.dados.acuracidade_custo_anomala, false);
  });
});

describe('RN-15 — movimentação muda o teórico e o recálculo', () => {
  it('registra uma entrada e recalcula', async () => {
    const entrada = await req(`/auditorias/${auditoriaId}/movimentacoes`, {
      metodo: 'POST',
      corpo: {
        produto_id: produtos.FALT.id,
        tipo: 'SAIDA',
        quantidade: '2',
        documento: `NF-${sufixo}`,
        ocorrido_em: new Date().toISOString(),
      },
    });
    assert.equal(entrada.status, 201, JSON.stringify(entrada.dados));

    const recalculo = await req(`/auditorias/${auditoriaId}/recalcular`, { metodo: 'POST' });
    assert.equal(recalculo.status, 200, JSON.stringify(recalculo.dados));

    // A saída de 2 explica a falta: teórico ajustado passa a 8, contado 8.
    const item = await itemDe('FALT');
    assert.equal(item.teorico.quantidade_saidas, '2.0000');
    assert.equal(item.teorico.quantidade_teorica_ajustada, '8.0000');
    assert.equal(item.classificacao, 'CONFORME');
    assert.equal(item.divergencia.valor_custo, '0.00');
  });

  it('desconsiderar a movimentação devolve o número anterior', async () => {
    const lista = await req(`/auditorias/${auditoriaId}/movimentacoes`);
    const movimentacao = lista.dados.data[0];

    const patch = await req(`/auditorias/${auditoriaId}/movimentacoes/${movimentacao.id}`, {
      metodo: 'PATCH',
      corpo: { considerada: false },
    });
    assert.equal(patch.status, 200);
    assert.equal(patch.dados.considerada, false);

    await req(`/auditorias/${auditoriaId}/recalcular`, { metodo: 'POST' });

    const item = await itemDe('FALT');
    assert.equal(item.teorico.quantidade_teorica_ajustada, '10.0000');
    assert.equal(item.classificacao, 'FALTA');
  });

  it('o recálculo incrementa a versão em vez de apagar o histórico', async () => {
    const item = await itemDe('FALT');
    assert.ok(item.versao_calculo >= 3, `versão ${item.versao_calculo} após três cálculos`);
  });
});

describe('recontagem sob demanda', () => {
  it('o gestor pode mandar reconferir um item específico', async () => {
    const r = await req(`/auditorias/${auditoriaId}/recontagem`, {
      metodo: 'POST',
      corpo: { itens: [produtos.CONF.id], motivo: 'Conferência solicitada pela diretoria' },
    });

    assert.equal(r.status, 201, JSON.stringify(r.dados));
    assert.equal(r.dados.contagem.numero, 3);
    assert.equal(r.dados.contagem.escopo, 'PARCIAL');
    assert.equal(r.dados.contagem.motivo_geracao, 'SOLICITACAO_GESTOR');
    assert.equal(r.dados.itens, 1);
    assert.equal(r.dados.auditoria.status, 'EM_RECONTAGEM');
  });

  it('as áreas voltam a pendente para a guarda de encerramento valer de novo', async () => {
    const r = await req(`/auditorias/${auditoriaId}`);
    assert.ok(r.dados.areas.every((a) => a.status === 'PENDENTE'));
  });

  it('recusa abrir outra contagem com uma já aberta', async () => {
    const r = await req(`/auditorias/${auditoriaId}/recontagem`, {
      metodo: 'POST',
      corpo: { itens: [produtos.FALT.id], motivo: 'Tentativa concorrente' },
    });
    assert.equal(r.status, 409);
    assert.equal(r.dados.error.codigo, 'CONTAGEM_ATIVA');
  });

  it('recusa passar do número máximo de contagens', async () => {
    await bipar('CONF', 10);
    await req(`/auditorias/${auditoriaId}/finalizar-contagem`, {
      metodo: 'POST',
      corpo: { scans_pendentes_no_dispositivo: 0 },
    });

    const r = await req(`/auditorias/${auditoriaId}/recontagem`, {
      metodo: 'POST',
      corpo: { itens: [produtos.FALT.id], motivo: 'Quarta contagem' },
    });

    assert.equal(r.status, 422);
    assert.equal(r.dados.error.codigo, 'MAXIMO_DE_CONTAGENS');
    assert.equal(r.dados.error.detalhes.maximo, 3);
  });
});

describe('detalhe do item — o caminho até o número', () => {
  it('traz snapshot, cada contagem, as leituras e as movimentações', async () => {
    const r = await req(`/auditorias/${auditoriaId}/itens/${produtos.FALT.id}`);

    assert.equal(r.status, 200);
    assert.ok(r.dados.item.teorico.quantidade_snapshot);
    assert.ok(r.dados.leituras.length >= 2, 'uma entrada por contagem finalizada');
    assert.ok(r.dados.leituras[0].scans.length > 0);
    assert.equal(r.dados.movimentacoes.length, 1);
  });

  it('produto de outra auditoria devolve 404, não um item vazio', async () => {
    const r = await req(`/auditorias/${auditoriaId}/itens/999999999`);
    assert.equal(r.status, 404);
  });
});
