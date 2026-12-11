import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import bloqueio, { LIMIAR_ATRASO, ATRASO_MAX_MS, LIMITE_ENTRADAS } from '../../../src/services/auth/bloqueioLogin.js';

/**
 * Força bruta distribuída por muitos IPs contra UMA conta: o bloqueio por e-mail+IP não a alcança,
 * então há um contador global por e-mail que só ATRASA (nunca bloqueia o dono).
 */

beforeEach(() => bloqueio.limparTudo());

const ip = (i) => `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;

describe('atraso global por e-mail', () => {
  it('abaixo do limiar não há atraso; acima, cresce com falhas de IPs distintos até o teto', () => {
    const email = 'vitima@exemplo.local';
    for (let i = 0; i < LIMIAR_ATRASO - 1; i += 1) bloqueio.registrarFalha(email, ip(i));
    assert.equal(bloqueio.atrasoMs(email), 0);

    const vistos = [];
    for (let i = 0; i < 8; i += 1) {
      bloqueio.registrarFalha(email, ip(1000 + i));
      vistos.push(bloqueio.atrasoMs(email));
    }
    assert.equal(vistos[0], 1000);
    assert.equal(vistos[1], 2000);
    assert.equal(vistos[2], 4000);
    assert.ok(vistos.every((v, i) => i === 0 || v >= vistos[i - 1]));
    assert.equal(vistos.at(-1), ATRASO_MAX_MS);
  });

  it('e-mail com caixa/espaços diferentes soma no mesmo contador, e nada bloqueia o IP do dono', () => {
    for (let i = 0; i < LIMIAR_ATRASO; i += 1) bloqueio.registrarFalha(` Vitima@Exemplo.Local `, ip(i));
    assert.ok(bloqueio.atrasoMs('vitima@exemplo.local') > 0);
    assert.equal(bloqueio.estaBloqueado('vitima@exemplo.local', '203.0.113.9'), false);
  });

  it('existente ou inexistente: mesmo atraso para a mesma contagem (o contador não olha o banco)', () => {
    for (let i = 0; i < LIMIAR_ATRASO + 2; i += 1) {
      bloqueio.registrarFalha('a@exemplo.local', ip(i));
      bloqueio.registrarFalha('b@exemplo.local', ip(i));
    }
    assert.equal(bloqueio.atrasoMs('a@exemplo.local'), bloqueio.atrasoMs('b@exemplo.local'));
  });

  it('o alerta agregado sai uma vez por janela', () => {
    const email = 'alvo@exemplo.local';
    const alertas = [];
    for (let i = 0; i < LIMIAR_ATRASO + 10; i += 1) {
      bloqueio.registrarFalha(email, ip(i));
      if (bloqueio.alertaPendente(email)) alertas.push(i);
    }
    assert.equal(alertas.length, 1);
  });

  it('sucesso do dono não zera o contador global', () => {
    for (let i = 0; i < LIMIAR_ATRASO + 1; i += 1) bloqueio.registrarFalha('c@exemplo.local', ip(i));
    bloqueio.limpar('c@exemplo.local', ip(0));
    assert.ok(bloqueio.atrasoMs('c@exemplo.local') > 0);
  });
});

describe('teto do Map', () => {
  it('60 mil chaves vivas não passam do limite, e chave gigante é truncada', () => {
    for (let i = 0; i < 60_000; i += 1) bloqueio.registrarFalha(`u${i}@exemplo.local`, ip(i));
    assert.ok(bloqueio.tamanho() <= LIMITE_ENTRADAS);
    assert.ok(bloqueio.tamanhoGlobal() <= LIMITE_ENTRADAS);
    bloqueio.limparTudo();
    bloqueio.registrarFalha('x'.repeat(100_000), 'y'.repeat(100_000));
    assert.equal(bloqueio.tamanho(), 1);
    assert.equal(bloqueio.estaBloqueado('x'.repeat(100_000), 'y'.repeat(100_000)), false);
  });
});
