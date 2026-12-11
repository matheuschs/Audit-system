import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { scanSchema } from '../../src/validators/contagem.schema.js';
import { errorHandler } from '../../src/middlewares/errorHandler.js';

const leitura = (quantidade) => ({ client_uuid: randomUUID(), codigo_lido: '789', quantidade, lido_em: new Date().toISOString() });

describe('quantidade da leitura (L2-05)', () => {
  it('recusa mais de 4 casas decimais com mensagem clara, antes de chegar ao banco', () => {
    for (const q of [0.00001, 1.23456, 0.00004]) {
      const r = scanSchema.safeParse(leitura(q));
      assert.equal(r.success, false, String(q));
      assert.match(r.error.issues[0].message, /4 casas/);
    }
  });

  it('aceita até 4 casas e inteiros', () => {
    for (const q of [1, 0.0001, 2.5, 12.3456, 999999.9999]) {
      assert.equal(scanSchema.safeParse(leitura(q)).success, true, String(q));
    }
  });
});

describe('quantidade da leitura: tabela de ruído de ponto flutuante x excesso real de casas', () => {
  const aceitas = [0.1 + 0.2, 1.1, 0.0001, 0.3, 4.35, 1.005, 2.675, 999999.9999, 123456.7891, 0.1 * 3, 1 / 3 * 3];
  const recusadas = [0.00001, 1.00001, 1.00000001, 0.0001 + 1e-9, 5.00001, 0.00012345, 999999.99991];

  it('aceita o ruído legítimo do aparelho (0.1+0.2 = 0.30000000000000004, 1.1, 0.0001...)', () => {
    for (const q of aceitas) assert.equal(scanSchema.safeParse(leitura(q)).success, true, String(q));
  });

  it('recusa excesso real de casas, inclusive diferença de ~1e-5 ou 1e-9 sobre um valor de 4 casas', () => {
    for (const q of recusadas) {
      const r = scanSchema.safeParse(leitura(q));
      assert.equal(r.success, false, String(q));
      assert.match(r.error.issues[0].message, /4 casas/);
    }
  });
});

describe('violação de constraint do banco', () => {
  function responder(erro) {
    let corpo; let status;
    const res = { status(s) { status = s; return this; }, json(c) { corpo = c; return this; } };
    errorHandler(erro, { method: 'POST', originalUrl: '/x' }, res, () => {});
    return { status, corpo };
  }

  it('não devolve o nome interno da constraint ao cliente', () => {
    for (const code of ['23514', '23505', '23503']) {
      const erro = Object.assign(new Error('x'), { code, constraint: 'scan_negativa_so_em_ajuste', table: 'auditoria_scans' });
      const { corpo } = responder(erro);
      assert.ok(!JSON.stringify(corpo).includes('scan_negativa_so_em_ajuste'), code);
      assert.ok(corpo.error.codigo);
      assert.ok(corpo.error.mensagem);
    }
  });
});
