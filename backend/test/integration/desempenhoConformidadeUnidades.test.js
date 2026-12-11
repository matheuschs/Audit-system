import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { pool, query, withTransaction } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import { consolidar } from '../../src/services/calculo/acuracidade.js';
import indicadorRepo from '../../src/repositories/indicador.repository.js';
import resultadoRepo from '../../src/repositories/resultado.repository.js';
import * as painelRepo from '../../src/repositories/painelIndicadores.repository.js';
import * as desempenhoRepo from '../../src/repositories/desempenho.repository.js';
import { agregarResumo } from '../../src/services/desempenho/desempenhoService.js';
import { limparMassaDeTeste } from '../limpeza.js';

/**
 * RN-23 também vale para Desempenho/Equipes: a acuracidade que entra no resumo de "Meu
 * Desempenho", na evolução mensal e na nota 0-100 (RN-69) é a média ponderada por unidades
 * (`unidades_base`), a mesma da Central. Antes era `AVG(acuracidade_sku)` simples por auditoria,
 * em que uma auditoria de 10 unidades pesava como uma de 52.
 *
 * Massa TESTE (mesma da consistência): A = (10,10)(20,15)(10,12)(10,10) → 86,5385% em 52 unidades;
 * B = (5,5)(5,4) → 90% em 10. Ponderada: 54/62 = 87,0968%. Simples: 88,2692%.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8).toUpperCase();
const PONDERADA = 54 / 62 * 100;
const SIMPLES = (86.5385 + 90) / 2;

const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
let auditorId;
let gestorId;
let janela;

const AUDITORIAS = {
  A: [[10, 10], [20, 15], [10, 12], [10, 10]],
  B: [[5, 5], [5, 4]],
};

const classificar = (saldo, contado) => {
  if (contado === saldo) return 'CONFORME';
  return contado < saldo ? 'FALTA' : 'SOBRA';
};

async function criarUsuario(rotulo) {
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`TESTE ${rotulo} ${sufixo}`, `teste.${rotulo}.${sufixo.toLowerCase()}@exemplo.local`, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  return rows[0].id;
}

async function criarAuditoriaFinalizada(lojaId, chave, { semBase = false } = {}) {
  const itens = AUDITORIAS[chave];
  const produtos = [];
  for (let i = 0; i < itens.length; i += 1) {
    const { rows } = await query(
      `INSERT INTO produtos (codigo_produto, descricao) VALUES ($1, $2) RETURNING id`,
      [`TESTE-D${sufixo}-${chave}${i}-${criados.auditorias.length}`, `TESTE produto ${chave}${i}`],
    );
    criados.produtos.push(rows[0].id);
    produtos.push(rows[0].id);
  }
  const { rows } = await query(
    `INSERT INTO auditorias (numero, loja_id, status, data_prevista)
     VALUES ('TESTE-' || nextval('auditoria_numero_seq')::text, $1, 'EM_ANALISE', CURRENT_DATE)
     RETURNING id`,
    [lojaId],
  );
  const auditoriaId = rows[0].id;
  criados.auditorias.push(auditoriaId);

  for (let i = 0; i < itens.length; i += 1) {
    const [saldo, contado] = itens[i];
    await query(
      `INSERT INTO auditoria_itens_resultado
         (auditoria_id, produto_id, quantidade_teorica_ajustada, quantidade_final, classificacao)
       VALUES ($1, $2, $3, $4, $5)`,
      [auditoriaId, produtos[i], saldo, contado, classificar(saldo, contado)],
    );
  }
  await withTransaction(async (client) => {
    const resultado = consolidar(await resultadoRepo.itensParaIndicadores(auditoriaId, { client }));
    await indicadorRepo.materializar(auditoriaId, resultado, { client });
  });
  if (semBase) {
    // Auditoria antiga: indicadores sem a base de unidades (só dá para editar antes de finalizar).
    await query(
      'UPDATE auditoria_indicadores SET unidades_corretas = NULL, unidades_base = NULL WHERE auditoria_id = $1',
      [auditoriaId],
    );
  }
  await query(
    `UPDATE auditorias SET status = 'FINALIZADA', iniciada_em = now(), finalizada_em = now() WHERE id = $1`,
    [auditoriaId],
  );
  await query(
    `INSERT INTO auditoria_participantes (auditoria_id, usuario_id, papel) VALUES ($1, $2, 'AUDITOR'), ($1, $3, 'GESTOR')`,
    [auditoriaId, auditorId, gestorId],
  );
  await query(
    `INSERT INTO auditoria_jornada_sessoes
       (auditoria_id, usuario_id, primeiro_evento_em, ultimo_evento_em, janela_inatividade_seg, versao_calculo)
     VALUES ($1, $2, now(), now(), 300, 1)`,
    [auditoriaId, auditorId],
  );
  return auditoriaId;
}

before(async () => {
  const { rows } = await query(
    `INSERT INTO lojas (codigo_loja, nome_loja, status) VALUES ($1, $2, 'ATIVA') RETURNING id`,
    [`QD${sufixo.slice(0, 6)}`, `TESTE Loja desempenho ${sufixo}`],
  );
  criados.lojas.push(rows[0].id);
  auditorId = await criarUsuario('auditor');
  gestorId = await criarUsuario('gestor');
  await criarAuditoriaFinalizada(rows[0].id, 'A');
  await criarAuditoriaFinalizada(rows[0].id, 'B');

  const hoje = new Date();
  const dia = (d) => new Date(hoje.getTime() + d * 86400000).toISOString().slice(0, 10);
  janela = { inicio: dia(-1), fim: dia(1) };
});

after(async () => {
  await query(`DELETE FROM auditoria_jornada_sessoes WHERE auditoria_id = ANY($1)`, [criados.auditorias]);
  await query(`DELETE FROM auditoria_participantes WHERE auditoria_id = ANY($1)`, [criados.auditorias]);
  await limparMassaDeTeste({
    auditorias: criados.auditorias, lojas: criados.lojas, produtos: criados.produtos, usuarios: criados.usuarios,
  });
  await pool.end();
});

describe('Desempenho e Equipes ponderam a acuracidade por unidades (RN-23)', () => {
  it('resumo do auditor: média ponderada, não a simples por auditoria', async () => {
    const linhas = await desempenhoRepo.participacoesNoPeriodo(auditorId, janela);
    assert.equal(linhas.length, 2);
    const resumo = agregarResumo(linhas);
    const valor = resumo.nao_conformidades.acuracidade_sku_media;
    assert.ok(Math.abs(valor - PONDERADA) < 0.01, `esperado ~${PONDERADA}, veio ${valor} (simples daria ${SIMPLES})`);
    assert.ok(Math.abs(valor - SIMPLES) > 0.5);
  });

  it('evolução mensal: mesma ponderação', async () => {
    const meses = await desempenhoRepo.evolucaoMensal(auditorId, { meses: 1 });
    assert.equal(meses.length, 1);
    assert.ok(Math.abs(Number(meses[0].acuracidade_media) - PONDERADA) < 0.01,
      `veio ${meses[0].acuracidade_media}`);
  });

  it('resultado das lojas na nota do gestor: mesma ponderação', async () => {
    const [gestor] = await desempenhoRepo.avaliacaoPorGestor([gestorId], janela);
    assert.ok(Math.abs(Number(gestor.acuracidade_media) - PONDERADA) < 0.01,
      `veio ${gestor.acuracidade_media}`);
  });

  it('auditoria sem base gravada não entra na média (nem puxa para zero)', () => {
    const resumo = agregarResumo([
      { id: 1, status: 'FINALIZADA', skus_divergentes: 1, acuracidade_sku: '80', unidades_base: '10', total_auditores: 1 },
      { id: 2, status: 'FINALIZADA', skus_divergentes: 0, acuracidade_sku: '100', unidades_base: null, total_auditores: 1 },
    ]);
    assert.equal(resumo.nao_conformidades.acuracidade_sku_media, 80);
  });

  it('histórico anual: sem base gravada devolve null, nunca 0 (contrato do docs/05-api.md)', async () => {
    const { rows } = await query(
      `INSERT INTO lojas (codigo_loja, nome_loja, status) VALUES ($1, $2, 'ATIVA') RETURNING id`,
      [`QN${sufixo.slice(0, 6)}`, `TESTE Loja sem base ${sufixo}`],
    );
    criados.lojas.push(rows[0].id);
    await criarAuditoriaFinalizada(rows[0].id, 'B', { semBase: true });
    const [ano] = await painelRepo.historicoAnual(rows[0].id, {});
    assert.equal(ano.unidades_corretas, null);
    assert.equal(ano.unidades_base, null);
  });
});
