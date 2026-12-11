import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { concedeCanal } from '../../../src/services/notificacao/regraService.js';
import { CANAL } from '../../../src/services/notificacao/catalogoEventos.js';

/**
 * `concedeCanal` é a metade pura de `regraService` — a outra metade
 * (`resolverConcessoes`, `canaisLiberadosPelaEmpresa`) fala com o banco e é
 * coberta pelos testes de integração (`notificacaoRegras.test.js`), onde dá
 * para provar o critério de aceite do pedido de ponta a ponta: "Paulo recebe
 * Push+E-mail+WhatsApp, Maria só Push", com regras de verdade no banco.
 *
 * Aqui só se testa a função que decide, a partir do mapa já resolvido de
 * concessões, se UM usuário recebe UM canal — sem banco, sem preferência
 * pessoal (que deixou de existir nesta decisão: a regra do admin é absoluta).
 */

describe('concedeCanal — regra do admin é a fonte de verdade', () => {
  it('CENTRAL é sempre concedido, mesmo sem nenhuma regra', () => {
    const concessoes = new Map();
    assert.equal(concedeCanal(concessoes, 1, CANAL.CENTRAL), true);
  });

  it('sem nenhuma regra atingindo o usuário, nenhum canal externo é concedido', () => {
    const concessoes = new Map();
    assert.equal(concedeCanal(concessoes, 1, CANAL.EMAIL), false);
    assert.equal(concedeCanal(concessoes, 1, CANAL.WHATSAPP), false);
    assert.equal(concedeCanal(concessoes, 1, CANAL.PUSH), false);
  });

  it('concede exatamente os canais que a(s) regra(s) deram a este usuário', () => {
    const concessoes = new Map([
      ['1', new Set([CANAL.PUSH, CANAL.EMAIL, CANAL.WHATSAPP])], // Paulo
      ['2', new Set([CANAL.PUSH])], // Maria
    ]);

    assert.equal(concedeCanal(concessoes, 1, CANAL.PUSH), true);
    assert.equal(concedeCanal(concessoes, 1, CANAL.EMAIL), true);
    assert.equal(concedeCanal(concessoes, 1, CANAL.WHATSAPP), true);

    assert.equal(concedeCanal(concessoes, 2, CANAL.PUSH), true);
    assert.equal(concedeCanal(concessoes, 2, CANAL.EMAIL), false);
    assert.equal(concedeCanal(concessoes, 2, CANAL.WHATSAPP), false);
  });

  it('usuário sem entrada nenhuma no mapa não recebe canal externo nenhum', () => {
    const concessoes = new Map([['1', new Set([CANAL.EMAIL])]]);
    assert.equal(concedeCanal(concessoes, 999, CANAL.EMAIL), false);
  });

  it('a chave é comparada como string — id numérico ou string funcionam igual', () => {
    const concessoes = new Map([['42', new Set([CANAL.EMAIL])]]);
    assert.equal(concedeCanal(concessoes, 42, CANAL.EMAIL), true);
    assert.equal(concedeCanal(concessoes, '42', CANAL.EMAIL), true);
  });
});
