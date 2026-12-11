import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { METRICA_META, progressoMeta, valorRealDaMetrica } from '../../../src/services/calculo/metas.js';

function resumoBase(sobrepor = {}) {
  return {
    auditorias: { total: 4, concluidas: 3, em_andamento: 1, atrasadas: 1 },
    qualidade: 88,
    evidencias: { taxa_aprovacao: 0.75 },
    ...sobrepor,
  };
}

describe('valorRealDaMetrica', () => {
  it('AUDITORIAS_CONCLUIDAS lê o contador direto', () => {
    assert.equal(valorRealDaMetrica(METRICA_META.AUDITORIAS_CONCLUIDAS, resumoBase()), 3);
  });

  it('QUALIDADE lê o score, incluindo null quando não há dado', () => {
    assert.equal(valorRealDaMetrica(METRICA_META.QUALIDADE, resumoBase()), 88);
    assert.equal(valorRealDaMetrica(METRICA_META.QUALIDADE, resumoBase({ qualidade: null })), null);
  });

  it('AUDITORIAS_NO_PRAZO_PCT é a fração sem atraso, em pontos percentuais', () => {
    const v = valorRealDaMetrica(METRICA_META.AUDITORIAS_NO_PRAZO_PCT, resumoBase());
    assert.equal(v, 75); // 3 de 4 não atrasadas
  });

  it('AUDITORIAS_NO_PRAZO_PCT é null sem nenhuma auditoria no período', () => {
    const v = valorRealDaMetrica(
      METRICA_META.AUDITORIAS_NO_PRAZO_PCT,
      resumoBase({ auditorias: { total: 0, concluidas: 0, em_andamento: 0, atrasadas: 0 } }),
    );
    assert.equal(v, null);
  });

  it('EVIDENCIAS_APROVACAO_PCT converte fração em pontos percentuais', () => {
    assert.equal(valorRealDaMetrica(METRICA_META.EVIDENCIAS_APROVACAO_PCT, resumoBase()), 75);
  });

  it('EVIDENCIAS_APROVACAO_PCT é null quando nada foi avaliado ainda', () => {
    const v = valorRealDaMetrica(
      METRICA_META.EVIDENCIAS_APROVACAO_PCT,
      resumoBase({ evidencias: { taxa_aprovacao: null } }),
    );
    assert.equal(v, null);
  });
});

describe('progressoMeta', () => {
  it('marca atingida quando o valor real alcança ou supera o alvo', () => {
    const p = progressoMeta({ metrica: 'QUALIDADE', alvo: 80 }, 88);
    assert.equal(p.atingida, true);
    assert.ok(Math.abs(p.percentual_atingido - 110) < 1e-9);
  });

  it('marca não atingida quando fica abaixo', () => {
    const p = progressoMeta({ metrica: 'QUALIDADE', alvo: 90 }, 88);
    assert.equal(p.atingida, false);
    assert.ok(p.percentual_atingido < 100);
  });

  it('null — não false — quando o valor real ainda não existe', () => {
    const p = progressoMeta({ metrica: 'QUALIDADE', alvo: 90 }, null);
    assert.equal(p.atingida, null);
    assert.equal(p.valor_real, null);
    assert.equal(p.percentual_atingido, null);
  });

  it('preserva os campos originais da meta', () => {
    const meta = { id: 1, metrica: 'QUALIDADE', alvo: 90, periodo: 'MENSAL' };
    const p = progressoMeta(meta, 95);
    assert.equal(p.id, 1);
    assert.equal(p.periodo, 'MENSAL');
  });
});
