import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { pool } from '../../src/config/database.js';

/**
 * Lacunas de imutabilidade por SQL direto (RN-32, R-06) — migration 069.
 *
 * Tudo roda numa transação que termina em ROLLBACK (massa TESTE que nunca chega ao banco de
 * verdade); cada tentativa fica num SAVEPOINT para a transação sobreviver ao erro esperado (23514).
 * Para cada lacuna há o caso que o trigger recusa e o fluxo legítimo equivalente, que segue passando.
 */

let client;
let ids;
let n = 0;

async function tenta(sql, params = []) {
  const ponto = `sp_${n++}`;
  await client.query(`SAVEPOINT ${ponto}`);
  try {
    const r = await client.query(sql, params);
    await client.query(`RELEASE SAVEPOINT ${ponto}`);
    return { ok: true, linhas: r.rowCount };
  } catch (erro) {
    await client.query(`ROLLBACK TO SAVEPOINT ${ponto}`);
    return { ok: false, erro };
  }
}

async function recusa(sql, params, mensagem) {
  const r = await tenta(sql, params);
  assert.equal(r.ok, false, `deveria ser recusado: ${sql}`);
  assert.equal(r.erro.code, '23514', r.erro.message);
  assert.match(r.erro.message, mensagem);
}

async function aceita(sql, params) {
  const r = await tenta(sql, params);
  assert.equal(r.ok, true, r.erro?.message);
  return r.linhas;
}

/** Fecha o escopo de um teste: o que ele fez dentro do SAVEPOINT some. */
async function isolado(corpo) {
  const ponto = `iso_${n++}`;
  await client.query(`SAVEPOINT ${ponto}`);
  try {
    await corpo();
  } finally {
    await client.query(`ROLLBACK TO SAVEPOINT ${ponto}`);
  }
}

async function um(sql, params) {
  const { rows } = await client.query(sql, params);
  return rows[0];
}

describe('Imutabilidade no banco: lacunas fechadas (migration 069)', () => {
  before(async () => {
    client = await pool.connect();
    await client.query('BEGIN');
    const sufixo = randomUUID().slice(0, 8);

    const loja = await um(
      `INSERT INTO lojas (codigo_loja, nome_loja) VALUES ($1, 'TESTE imutabilidade') RETURNING id`,
      [`QA${sufixo}`],
    );
    const usuario = await um(
      `INSERT INTO usuarios (nome, email, senha_hash)
       VALUES ('TESTE imutabilidade', $1, 'x') RETURNING id`,
      [`teste.imut.${sufixo}@exemplo.local`],
    );
    const p1 = await um(
      `INSERT INTO produtos (codigo_produto, descricao) VALUES ($1, 'TESTE p1') RETURNING id`,
      [`QA-${sufixo}-1`],
    );
    const p2 = await um(
      `INSERT INTO produtos (codigo_produto, descricao) VALUES ($1, 'TESTE p2') RETURNING id`,
      [`QA-${sufixo}-2`],
    );
    const auditoria = await um(
      `INSERT INTO auditorias (numero, loja_id, data_prevista, status, descricao)
       VALUES ($1, $2, current_date, 'PREPARANDO', 'TESTE') RETURNING id`,
      [`QA-${sufixo}`, loja.id],
    );
    const v1 = await um(
      `INSERT INTO auditoria_snapshots (auditoria_id, versao) VALUES ($1, 1) RETURNING id`,
      [auditoria.id],
    );
    const itemV1 = await um(
      `INSERT INTO auditoria_snapshot_itens (snapshot_id, produto_id, quantidade, codigo_produto_origem)
       VALUES ($1, $2, 5, 'x') RETURNING id`,
      [v1.id, p1.id],
    );
    const v2 = await um(
      `INSERT INTO auditoria_snapshots (auditoria_id, versao) VALUES ($1, 2) RETURNING id`,
      [auditoria.id],
    );
    await client.query(
      `INSERT INTO auditoria_snapshot_itens (snapshot_id, produto_id, quantidade, codigo_produto_origem)
       VALUES ($1, $2, 5, 'x')`,
      [v2.id, p1.id],
    );
    await client.query(
      `UPDATE auditoria_snapshots SET total_quantidade = 5, hash_conteudo = repeat('a', 64) WHERE id = $1`,
      [v2.id],
    );
    await client.query('UPDATE auditoria_snapshots SET congelado_em = now() WHERE id = $1', [v2.id]);
    await client.query(`UPDATE auditorias SET snapshot_id = $2, status = 'EM_CONTAGEM' WHERE id = $1`, [
      auditoria.id, v2.id,
    ]);

    const contagem = await um(
      `INSERT INTO auditoria_contagens (auditoria_id, numero) VALUES ($1, 1) RETURNING id`,
      [auditoria.id],
    );
    const area = await um(
      `INSERT INTO auditoria_areas (auditoria_id, codigo, nome) VALUES ($1, 'QA1', 'TESTE setor') RETURNING id`,
      [auditoria.id],
    );
    await client.query(
      `INSERT INTO auditoria_scans
         (area_id, auditoria_id, contagem_id, client_uuid, lido_em, usuario_id, codigo_lido, produto_id, quantidade)
       VALUES ($1, $2, $3, $4, now(), $5, 'x', $6, 2)`,
      [area.id, auditoria.id, contagem.id, randomUUID(), usuario.id, p1.id],
    );
    await client.query(
      `INSERT INTO auditoria_contagem_itens (contagem_id, produto_id, area_id, quantidade, total_scans)
       VALUES ($1, $2, $3, 2, 1)`,
      [contagem.id, p1.id, area.id],
    );
    await client.query(
      `INSERT INTO auditoria_ajustes_quantidade (auditoria_id, produto_id, quantidade_nova, usuario_id)
       VALUES ($1, $2, 3, $3)`,
      [auditoria.id, p1.id, usuario.id],
    );
    const mov = await um(
      `INSERT INTO auditoria_movimentacoes (auditoria_id, produto_id, tipo, quantidade, ocorrido_em)
       VALUES ($1, $2, 'ENTRADA', 1, now()) RETURNING id`,
      [auditoria.id, p2.id],
    );
    ids = {
      auditoria: auditoria.id, v1: v1.id, v2: v2.id, itemV1: itemV1.id, mov: mov.id,
      usuario: usuario.id,
    };
  });

  after(async () => {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  });

  describe('fluxos legítimos em fase aberta seguem passando', () => {
    it('movimentação alterna "considerada"; ajuste e setor saem pela porta do setor (RN-64)', async () => {
      await isolado(async () => {
        await aceita('UPDATE auditoria_movimentacoes SET considerada = NOT considerada WHERE id = $1', [ids.mov]);
        await aceita(`UPDATE auditorias SET status = 'EM_ANALISE' WHERE id = $1`, [ids.auditoria]);
      });
      await isolado(async () => {
        await client.query(`UPDATE auditorias SET status = 'EM_ANALISE' WHERE id = $1`, [ids.auditoria]);
        // sem a porta, nem em fase aberta
        await recusa('DELETE FROM auditoria_ajustes_quantidade WHERE auditoria_id = $1', [ids.auditoria], /REGISTRO_IMUTAVEL/);
        await client.query(`SELECT set_config('sl.apagando_setor', 'on', true)`);
        assert.equal(await aceita('DELETE FROM auditoria_ajustes_quantidade WHERE auditoria_id = $1', [ids.auditoria]), 1);
        assert.equal(await aceita('DELETE FROM auditoria_scans WHERE auditoria_id = $1', [ids.auditoria]), 1);
        assert.equal(await aceita('DELETE FROM auditoria_contagem_itens WHERE contagem_id IN (SELECT id FROM auditoria_contagens WHERE auditoria_id = $1)', [ids.auditoria]), 1);
      });
    });

    it('o agregado da contagem muda enquanto a auditoria está aberta', async () => {
      await isolado(async () => {
        assert.equal(await aceita(
          `UPDATE auditoria_contagem_itens SET quantidade = quantidade + 1
            WHERE contagem_id IN (SELECT id FROM auditoria_contagens WHERE auditoria_id = $1)`,
          [ids.auditoria],
        ), 1);
      });
    });
  });

  describe('lacuna (d): a porta do setor não apaga leitura de auditoria FINALIZADA', () => {
    it('recusa com só sl.apagando_setor e aceita com a exclusão geral (RN-68)', async () => {
      await isolado(async () => {
        await client.query(`UPDATE auditorias SET status = 'FINALIZADA', finalizada_em = now() WHERE id = $1`, [ids.auditoria]);
        await client.query(`SELECT set_config('sl.apagando_setor', 'on', true)`);
        await recusa('DELETE FROM auditoria_scans WHERE auditoria_id = $1', [ids.auditoria], /SCAN_IMUTAVEL/);
        await client.query(`SELECT set_config('sl.apagando_auditorias', 'on', true)`);
        assert.equal(await aceita('DELETE FROM auditoria_scans WHERE auditoria_id = $1', [ids.auditoria]), 1);
      });
    });
  });

  describe('com a auditoria FINALIZADA', () => {
    async function finalizar() {
      await client.query(`UPDATE auditorias SET status = 'FINALIZADA', finalizada_em = now() WHERE id = $1`, [ids.auditoria]);
    }

    it('(a) status, parâmetros congelados e descrição não mudam; só a reabertura registrada sai', async () => {
      await isolado(async () => {
        await finalizar();
        await recusa(`UPDATE auditorias SET status = 'EM_CONTAGEM' WHERE id = $1`, [ids.auditoria], /AUDITORIA_FINALIZADA/);
        await recusa(`UPDATE auditorias SET status = 'CANCELADA' WHERE id = $1`, [ids.auditoria], /AUDITORIA_FINALIZADA/);
        await recusa(`UPDATE auditorias SET parametros_congelados = '{}'::jsonb WHERE id = $1`, [ids.auditoria], /AUDITORIA_FINALIZADA/);
        await recusa(`UPDATE auditorias SET descricao = 'trocada' WHERE id = $1`, [ids.auditoria], /AUDITORIA_FINALIZADA/);
        // sem a linha de reabertura desta transação, nem para EM_ANALISE
        await recusa(`UPDATE auditorias SET status = 'EM_ANALISE' WHERE id = $1`, [ids.auditoria], /reabertura/);
      });
    });

    it('(a) a reabertura (linha em auditoria_reaberturas + EM_ANALISE) segue funcionando e reabre as escritas', async () => {
      await isolado(async () => {
        await finalizar();
        await client.query(
          `INSERT INTO auditoria_reaberturas
             (auditoria_id, motivo, autorizado_por, status_anterior, resultado_congelado)
           VALUES ($1, 'TESTE reabertura de teste', $2, 'FINALIZADA', '{}'::jsonb)`,
          [ids.auditoria, ids.usuario],
        );
        // a reabertura não troca a loja nem os parâmetros congelados
        await recusa(
          `UPDATE auditorias SET status = 'EM_ANALISE', parametros_congelados = '{}'::jsonb WHERE id = $1`,
          [ids.auditoria], /reabertura/,
        );
        assert.equal(await aceita(
          `UPDATE auditorias SET status = 'EM_ANALISE', updated_by = $2 WHERE id = $1`,
          [ids.auditoria, ids.usuario],
        ), 1);
        assert.equal(await aceita('UPDATE auditoria_movimentacoes SET considerada = NOT considerada WHERE id = $1', [ids.mov]), 1);
        // e a auditoria pode finalizar de novo
        assert.equal(await aceita(`UPDATE auditorias SET status = 'FINALIZADA' WHERE id = $1`, [ids.auditoria]), 1);
      });
    });

    it('(b) hash e totais do snapshot congelado não mudam; itens de versão substituída também não', async () => {
      await isolado(async () => {
        await finalizar();
        await recusa(`UPDATE auditoria_snapshots SET hash_conteudo = repeat('0', 64) WHERE id = $1`, [ids.v2], /SNAPSHOT_CONGELADO/);
        await recusa('UPDATE auditoria_snapshots SET total_quantidade = 1 WHERE id = $1', [ids.v2], /SNAPSHOT_CONGELADO/);
        await recusa('UPDATE auditoria_snapshot_itens SET quantidade = 99 WHERE id = $1', [ids.itemV1], /SNAPSHOT_CONGELADO/);
        await recusa('DELETE FROM auditoria_snapshot_itens WHERE id = $1', [ids.itemV1], /SNAPSHOT_CONGELADO/);
      });
    });

    it('(b) o snapshot ainda não congelado segue recebendo os totais (consolidação da importação)', async () => {
      await isolado(async () => {
        const lojaNova = await um(
          `INSERT INTO lojas (codigo_loja, nome_loja)
           VALUES ('QN' || substr(md5(random()::text), 1, 8), 'TESTE nova') RETURNING id`,
        );
        const nova = await um(
          `INSERT INTO auditorias (numero, loja_id, data_prevista, status)
           VALUES ('QA-NOVA-' || substr(md5(random()::text), 1, 6), $1, current_date, 'PREPARANDO') RETURNING id`,
          [lojaNova.id],
        );
        const snap = await um('INSERT INTO auditoria_snapshots (auditoria_id, versao) VALUES ($1, 1) RETURNING id', [nova.id]);
        assert.equal(await aceita(
          `UPDATE auditoria_snapshots SET total_quantidade = 7, hash_conteudo = repeat('b', 64) WHERE id = $1`,
          [snap.id],
        ), 1);
        assert.equal(await aceita('UPDATE auditoria_snapshots SET congelado_em = now() WHERE id = $1', [snap.id]), 1);
      });
    });

    it('(c) ajustes de quantidade, movimentações e agregado da contagem ficam como estão', async () => {
      await isolado(async () => {
        await finalizar();
        await recusa('UPDATE auditoria_ajustes_quantidade SET quantidade_nova = 1 WHERE auditoria_id = $1', [ids.auditoria], /REGISTRO_IMUTAVEL/);
        await recusa('DELETE FROM auditoria_ajustes_quantidade WHERE auditoria_id = $1', [ids.auditoria], /REGISTRO_IMUTAVEL/);
        await client.query(`SELECT set_config('sl.apagando_setor', 'on', true)`);
        await recusa('DELETE FROM auditoria_ajustes_quantidade WHERE auditoria_id = $1', [ids.auditoria], /REGISTRO_IMUTAVEL/);
        await recusa('UPDATE auditoria_movimentacoes SET considerada = NOT considerada WHERE id = $1', [ids.mov], /AUDITORIA_FINALIZADA/);
        await recusa('DELETE FROM auditoria_movimentacoes WHERE id = $1', [ids.mov], /REGISTRO_IMUTAVEL/);
        const cond = 'contagem_id IN (SELECT id FROM auditoria_contagens WHERE auditoria_id = $1)';
        await recusa(`UPDATE auditoria_contagem_itens SET quantidade = 99 WHERE ${cond}`, [ids.auditoria], /AUDITORIA_FINALIZADA/);
        await recusa(`DELETE FROM auditoria_contagem_itens WHERE ${cond}`, [ids.auditoria], /AUDITORIA_FINALIZADA/);
      });
    });

    it('(c) em fase aberta a movimentação só muda "considerada", e ninguém apaga sem a exclusão geral', async () => {
      await isolado(async () => {
        await recusa('UPDATE auditoria_movimentacoes SET quantidade = 500 WHERE id = $1', [ids.mov], /REGISTRO_IMUTAVEL/);
        await recusa('DELETE FROM auditoria_movimentacoes WHERE id = $1', [ids.mov], /REGISTRO_IMUTAVEL/);
        await client.query(`SELECT set_config('sl.apagando_auditorias', 'on', true)`);
        assert.equal(await aceita('DELETE FROM auditoria_movimentacoes WHERE id = $1', [ids.mov]), 1);
      });
    });
  });
});
