import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { pool, query } from '../../src/config/database.js';
import { hashSenha } from '../../src/utils/hash.js';
import * as desempenhoRepo from '../../src/repositories/desempenho.repository.js';
import { limparMassaDeTeste } from '../limpeza.js';

/**
 * RN-71 — quem conduz e conta sozinho tem DOIS vínculos na auditoria (GESTOR e AUDITOR). O
 * desempenho não pode contar a mesma auditoria, o mesmo tempo e os mesmos scans duas vezes:
 * a pessoa é creditada uma só vez, como AUDITOR. Massa TESTE, removida no teardown.
 */

const SENHA = 'SenhaDeTeste123';
const sufixo = randomUUID().slice(0, 8).toUpperCase();
const criados = { usuarios: [], lojas: [], produtos: [], auditorias: [] };
let pessoaId;
let apenasGestorId;
let janela;

async function criarUsuario(rotulo) {
  const { rows } = await query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, FALSE) RETURNING id`,
    [`TESTE ${rotulo} ${sufixo}`, `teste.dp.${rotulo}.${sufixo.toLowerCase()}@exemplo.local`, await hashSenha(SENHA)],
  );
  criados.usuarios.push(rows[0].id);
  return rows[0].id;
}

async function criarAuditoria(lojaId, participantes) {
  const { rows } = await query(
    `INSERT INTO auditorias (numero, loja_id, status, data_prevista)
     VALUES ('TESTE-' || nextval('auditoria_numero_seq')::text, $1, 'EM_CONTAGEM', CURRENT_DATE) RETURNING id`,
    [lojaId],
  );
  const id = rows[0].id;
  criados.auditorias.push(id);
  for (const [usuarioId, papel] of participantes) {
    await query('INSERT INTO auditoria_participantes (auditoria_id, usuario_id, papel) VALUES ($1, $2, $3)', [id, usuarioId, papel]);
  }
  return id;
}

before(async () => {
  // A loja só admite uma auditoria aberta: uma loja por auditoria.
  const lojas = [];
  for (let i = 0; i < 3; i += 1) {
    const { rows } = await query(
      `INSERT INTO lojas (codigo_loja, nome_loja, status) VALUES ($1, $2, 'ATIVA') RETURNING id`,
      [`QP${i}${sufixo.slice(0, 5)}`, `TESTE Loja dois papéis ${sufixo} ${i}`],
    );
    criados.lojas.push(rows[0].id);
    lojas.push(rows[0].id);
  }
  pessoaId = await criarUsuario('pessoa');
  apenasGestorId = await criarUsuario('gestor');
  // Auditoria 1: a mesma pessoa é GESTOR e AUDITOR, com uma sessão de jornada de 100 s e 7 scans.
  const sozinha = await criarAuditoria(lojas[0], [[pessoaId, 'GESTOR'], [pessoaId, 'AUDITOR']]);
  await query(
    `INSERT INTO auditoria_jornada_sessoes
       (auditoria_id, usuario_id, primeiro_evento_em, ultimo_evento_em, segundos_total, segundos_ativo, scans,
        janela_inatividade_seg, versao_calculo)
     VALUES ($1, $2, now(), now(), 100, 100, 7, 300, 1)`,
    [sozinha, pessoaId],
  );
  // Auditoria 2: a pessoa só gerencia (sem contar) — continua aparecendo, uma vez.
  await criarAuditoria(lojas[1], [[pessoaId, 'GESTOR']]);
  // Auditoria 3: outro gestor, com a pessoa como auditora (equipe comum).
  await criarAuditoria(lojas[2], [[apenasGestorId, 'GESTOR'], [pessoaId, 'AUDITOR']]);

  const dia = (d) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
  janela = { inicio: dia(-1), fim: dia(1) };
});

after(async () => {
  await query('DELETE FROM auditoria_jornada_sessoes WHERE auditoria_id = ANY($1)', [criados.auditorias]);
  await query('DELETE FROM auditoria_participantes WHERE auditoria_id = ANY($1)', [criados.auditorias]);
  await limparMassaDeTeste(criados);
  await pool.end();
});

describe('RN-71 — desempenho de quem tem dois papéis na mesma auditoria', () => {
  it('Meu Desempenho: uma linha por auditoria e a sessão (tempo e scans) entra uma única vez', async () => {
    const linhas = await desempenhoRepo.participacoesNoPeriodo(pessoaId, janela);
    const ids = linhas.map((l) => String(l.id));
    assert.equal(ids.length, 3, 'três auditorias, uma linha cada');
    assert.equal(new Set(ids).size, 3);
    const comSessao = linhas.filter((l) => l.sessao_id);
    assert.equal(comSessao.length, 1, 'a sessão aparece uma vez');
    assert.equal(comSessao.reduce((n, l) => n + Number(l.scans), 0), 7);
    assert.equal(comSessao.reduce((n, l) => n + Number(l.segundos_total), 0), 100);
  });

  it('Equipes: o auditor entra uma vez por auditoria, e o gestor puro não vira auditor', async () => {
    const escopo = { sql: `l.nome_loja LIKE $1`, parametros: [`TESTE Loja dois papéis ${sufixo} %`] };
    const linhas = await desempenhoRepo.participacoesDoEscopo(escopo, janela);
    const daPessoa = linhas.filter((l) => String(l.usuario_id) === String(pessoaId));
    assert.equal(daPessoa.length, 2, 'AUDITOR em duas auditorias (a terceira só como gestor não conta)');
    assert.equal(new Set(daPessoa.map((l) => String(l.id))).size, 2);
    assert.equal(linhas.filter((l) => String(l.usuario_id) === String(apenasGestorId)).length, 0);
  });

  it('cartão do gestor: a pessoa que também conta é um auditor só, e as auditorias não dobram', async () => {
    const mapa = await desempenhoRepo.metricasPorGestor([pessoaId], janela);
    const m = mapa.get(String(pessoaId));
    assert.equal(m.auditores, 1, 'ela mesma, uma vez');
    assert.equal(m.em_andamento, 2, 'as duas auditorias em que ela é gestora, sem repetir');
  });
});
