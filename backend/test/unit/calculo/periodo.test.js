import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { periodoAnterior, resolverPeriodo } from '../../../src/services/calculo/periodo.js';

const AGORA = new Date('2026-09-15T14:30:00Z');

describe('resolverPeriodo', () => {
  it('hoje é o próprio dia, do início ao fim', () => {
    const { inicio, fim } = resolverPeriodo('hoje', {}, AGORA);
    assert.equal(inicio.toISOString(), '2026-09-15T00:00:00.000Z');
    assert.equal(fim.toISOString(), '2026-09-15T23:59:59.999Z');
  });

  it('7d inclui hoje e os 6 dias anteriores (7 dias no total)', () => {
    const { inicio, fim } = resolverPeriodo('7d', {}, AGORA);
    assert.equal(inicio.toISOString(), '2026-09-09T00:00:00.000Z');
    assert.equal(fim.toISOString(), '2026-09-15T23:59:59.999Z');
  });

  it('mes começa no dia 1 do mês corrente', () => {
    const { inicio } = resolverPeriodo('mes', {}, AGORA);
    assert.equal(inicio.toISOString(), '2026-09-01T00:00:00.000Z');
  });

  it('mes_anterior é o mês civil completo anterior, não 30 dias corridos', () => {
    const { inicio, fim } = resolverPeriodo('mes_anterior', {}, AGORA);
    assert.equal(inicio.toISOString(), '2026-08-01T00:00:00.000Z');
    assert.equal(fim.toISOString(), '2026-08-31T23:59:59.999Z');
  });

  it('mes_anterior em janeiro volta para dezembro do ano anterior', () => {
    const { inicio, fim } = resolverPeriodo('mes_anterior', {}, new Date('2026-01-10T00:00:00Z'));
    assert.equal(inicio.toISOString(), '2025-12-01T00:00:00.000Z');
    assert.equal(fim.toISOString(), '2025-12-31T23:59:59.999Z');
  });

  it('ano começa em 1º de janeiro', () => {
    const { inicio } = resolverPeriodo('ano', {}, AGORA);
    assert.equal(inicio.toISOString(), '2026-01-01T00:00:00.000Z');
  });

  it('personalizado usa as datas informadas', () => {
    const { inicio, fim } = resolverPeriodo('personalizado', { de: '2026-05-01', ate: '2026-05-31' });
    assert.equal(inicio.toISOString(), '2026-05-01T00:00:00.000Z');
    assert.equal(fim.toISOString(), '2026-05-31T23:59:59.999Z');
  });

  it('personalizado sem "de"/"ate" é rejeitado — não adivinha um intervalo', () => {
    assert.throws(() => resolverPeriodo('personalizado', {}), RangeError);
  });

  it('personalizado com "ate" antes de "de" é rejeitado', () => {
    assert.throws(
      () => resolverPeriodo('personalizado', { de: '2026-05-31', ate: '2026-05-01' }),
      RangeError,
    );
  });

  it('tipo desconhecido é rejeitado — nunca cai num período arbitrário', () => {
    assert.throws(() => resolverPeriodo('essa-opcao-nao-existe', {}, AGORA), RangeError);
  });
});

describe('periodoAnterior', () => {
  it('desloca o mesmo tamanho de janela para trás, sem sobreposição', () => {
    const atual = resolverPeriodo('7d', {}, AGORA);
    const anterior = periodoAnterior(atual);

    assert.equal(anterior.fim.getTime(), atual.inicio.getTime() - 1);
    // Mesma duração (dentro do arredondamento de dia inteiro).
    const duracaoAtual = atual.fim.getTime() - atual.inicio.getTime();
    const duracaoAnterior = anterior.fim.getTime() - anterior.inicio.getTime();
    assert.ok(Math.abs(duracaoAtual - duracaoAnterior) < 1000);
  });

  it('não depende do calendário civil — funciona para qualquer janela', () => {
    const atual = { inicio: new Date('2026-03-01T00:00:00Z'), fim: new Date('2026-03-01T23:59:59.999Z') };
    const anterior = periodoAnterior(atual);
    assert.equal(anterior.inicio.toISOString(), '2026-02-28T00:00:00.000Z');
    assert.equal(anterior.fim.toISOString(), '2026-02-28T23:59:59.999Z');
  });
});
