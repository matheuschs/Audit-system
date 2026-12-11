import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

import cacheService from '../../../src/services/cache/cacheService.js';
import memoryDriver from '../../../src/services/cache/drivers/memoryDriver.js';

/**
 * `cacheService` sobre o driver `memory` — o único que este projeto consegue
 * testar de verdade nesta máquina (sem Redis instalado). `redisDriver.js`
 * implementa o mesmo contrato (`get/set/del/delPorPrefixo`), então o que
 * importa validar aqui é o contrato em si: um driver bugado quebraria
 * `obterOuCarregar` do mesmo jeito nos dois casos.
 */

describe('cacheService.obterOuCarregar', () => {
  it('busca uma vez e reaproveita do cache em chamadas seguintes', async () => {
    const chave = `teste:${Math.random()}`;
    const carregar = mock.fn(async () => ({ valor: 42 }));

    const r1 = await cacheService.obterOuCarregar(chave, 60, carregar);
    const r2 = await cacheService.obterOuCarregar(chave, 60, carregar);

    assert.equal(carregar.mock.callCount(), 1);
    assert.deepEqual(r1, { valor: 42 });
    assert.deepEqual(r2, { valor: 42 });
  });

  it('chaves diferentes nunca compartilham cache', async () => {
    const carregar = mock.fn(async () => ({ dado: 'x' }));

    await cacheService.obterOuCarregar(`a:${Math.random()}`, 60, carregar);
    await cacheService.obterOuCarregar(`b:${Math.random()}`, 60, carregar);

    assert.equal(carregar.mock.callCount(), 2);
  });

  it('expira depois do TTL', async () => {
    const chave = `ttl:${Math.random()}`;
    const carregar = mock.fn(async () => ({ v: 1 }));

    await cacheService.obterOuCarregar(chave, 0, carregar); // já nasce expirado (Date.now() + 0)
    await new Promise((r) => setTimeout(r, 5));
    await cacheService.obterOuCarregar(chave, 0, carregar);

    assert.equal(carregar.mock.callCount(), 2);
  });

  it('não cacheia quando `carregar` falha', async () => {
    const chave = `erro:${Math.random()}`;
    const carregar = mock.fn(async () => { throw new Error('falhou'); });

    await assert.rejects(cacheService.obterOuCarregar(chave, 60, carregar));
    assert.equal(await memoryDriver.get(chave), null);
  });

  it('invalidarPrefixo remove só as chaves do grupo', async () => {
    const sufixo = Math.random();
    await cacheService.obterOuCarregar(`dashboard:x:${sufixo}`, 60, async () => 1);
    await cacheService.obterOuCarregar(`outro:y:${sufixo}`, 60, async () => 2);

    await cacheService.invalidarPrefixo('dashboard:');

    assert.equal(await memoryDriver.get(`dashboard:x:${sufixo}`), null);
    assert.notEqual(await memoryDriver.get(`outro:y:${sufixo}`), null);
  });
});

describe('cacheService.chaveEscopo', () => {
  it('admin (escopo global via perfil) gera uma chave fixa', () => {
    const admin = { escopos: [{ t: 'GLOBAL', i: null, p: 'ADMIN' }] };
    assert.equal(cacheService.chaveEscopo(admin), 'G');
  });

  it('sem vínculo nenhum gera uma chave fixa de "vazio"', () => {
    assert.equal(cacheService.chaveEscopo({ escopos: [] }), 'V');
  });

  it('mesmo conjunto de lojas gera a mesma chave independente da ordem', () => {
    const p1 = { escopos: [{ t: 'LOJA', i: 2, p: 'GESTOR_AUDITORIA' }, { t: 'LOJA', i: 1, p: 'GESTOR_AUDITORIA' }] };
    const p2 = { escopos: [{ t: 'LOJA', i: 1, p: 'GESTOR_AUDITORIA' }, { t: 'LOJA', i: 2, p: 'GESTOR_AUDITORIA' }] };
    assert.equal(cacheService.chaveEscopo(p1), cacheService.chaveEscopo(p2));
  });

  it('escopos de lojas diferentes geram chaves diferentes', () => {
    const p1 = { escopos: [{ t: 'LOJA', i: 1, p: 'GESTOR_AUDITORIA' }] };
    const p2 = { escopos: [{ t: 'LOJA', i: 2, p: 'GESTOR_AUDITORIA' }] };
    assert.notEqual(cacheService.chaveEscopo(p1), cacheService.chaveEscopo(p2));
  });
});
