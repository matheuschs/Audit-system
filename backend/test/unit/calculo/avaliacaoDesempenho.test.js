import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  NOTAS, seloDaNota, notaComposta, avaliar, motivoDe, formatarValor, PERFIL_AUDITOR, PERFIL_GESTOR,
} from '../../../src/services/calculo/avaliacaoDesempenho.js';

describe('avaliacaoDesempenho — notas por critério', () => {
  it('produtividade é relativa ao grupo: a média vale 75 e o teto é 100', () => {
    assert.equal(NOTAS.produtividade(1000, 1000), 75);
    assert.equal(NOTAS.produtividade(2000, 1000), 100);
    assert.equal(NOTAS.produtividade(500, 1000), 38);
    assert.equal(NOTAS.produtividade(1000, null), null);
    assert.equal(NOTAS.produtividade(1000, 0), null);
  });

  it('acuracidade: 85% = 0, 99% = 100, com teto e piso', () => {
    assert.equal(NOTAS.acuracidade(85), 0);
    assert.equal(NOTAS.acuracidade(92), 50);
    assert.equal(NOTAS.acuracidade(99), 100);
    assert.equal(NOTAS.acuracidade(100), 100);
    assert.equal(NOTAS.acuracidade(70), 0);
    assert.equal(NOTAS.acuracidade(null), null);
  });

  it('recontagens e ciclo: menos é melhor', () => {
    assert.equal(NOTAS.recontagens(0), 100);
    assert.equal(NOTAS.recontagens(10), 50);
    assert.equal(NOTAS.recontagens(25), 0);
    assert.equal(NOTAS.ciclo(5), 100);
    assert.equal(NOTAS.ciclo(20), 0);
    assert.equal(NOTAS.ciclo(30), 0);
  });

  it('constância e cobertura são o próprio percentual, limitado a 0–100', () => {
    assert.equal(NOTAS.constancia(91.4), 91);
    assert.equal(NOTAS.cobertura(120), 100);
  });
});

describe('avaliacaoDesempenho — selo e nota composta', () => {
  it('faixas: 85 ótimo, 70 bom, 50 regular, abaixo ruim', () => {
    assert.equal(seloDaNota(85), 'otimo');
    assert.equal(seloDaNota(84), 'bom');
    assert.equal(seloDaNota(70), 'bom');
    assert.equal(seloDaNota(69), 'regular');
    assert.equal(seloDaNota(50), 'regular');
    assert.equal(seloDaNota(49), 'ruim');
    assert.equal(seloDaNota(null), null);
  });

  it('média ponderada; critério sem nota não vira zero, os pesos se reajustam', () => {
    assert.equal(notaComposta([{ nota: 100, peso: 50 }, { nota: 0, peso: 50 }]), 50);
    assert.equal(notaComposta([{ nota: 80, peso: 30 }, { nota: null, peso: 70 }]), 80);
    assert.equal(notaComposta([{ nota: null, peso: 30 }]), null);
  });
});

describe('avaliacaoDesempenho — avaliar()', () => {
  const referencias = { produtividade: 1000, acuracidade: 96, recontagens: 5, constancia: 90 };

  it('auditor bom em tudo é Ótimo; os pesos somam 100', () => {
    const r = avaliar({
      perfil: PERFIL_AUDITOR, finalizadas: 10, referencias,
      valores: { produtividade: 1400, acuracidade: 99, recontagens: 0, constancia: 100 },
    });
    assert.equal(r.criterios.reduce((s, c) => s + c.peso, 0), 100);
    assert.equal(r.nota, 100);
    assert.equal(r.selo, 'otimo');
  });

  it('com uma auditoria finalizada já há nota e selo', () => {
    const r = avaliar({
      perfil: PERFIL_AUDITOR, finalizadas: 1, referencias,
      valores: { produtividade: 60, acuracidade: 99, recontagens: 0, constancia: 100 },
    });
    assert.equal(typeof r.nota, 'number');
    assert.ok(r.selo);
  });

  it('sem auditoria finalizada não há nota nem selo', () => {
    const r = avaliar({
      perfil: PERFIL_AUDITOR, finalizadas: 0, referencias,
      valores: { produtividade: 1400, acuracidade: 99, recontagens: 0, constancia: 100 },
    });
    assert.equal(r.nota, null);
    assert.equal(r.selo, null);
    assert.match(motivoDe({ ...r, finalizadas: 0 }), /Nenhuma auditoria finalizada/);
  });

  it('o motivo de quem vai mal aponta o pior critério, com valor e média do grupo', () => {
    const r = avaliar({
      perfil: PERFIL_AUDITOR, finalizadas: 10, referencias,
      valores: { produtividade: 1000, acuracidade: 95, recontagens: 18, constancia: 90 },
    });
    assert.equal(r.criterios.find((c) => c.chave === 'recontagens').nota, 10);
    assert.match(motivoDe({ ...r, finalizadas: 10 }), /^Recontagens abaixo da média do grupo \(18,0% vs 5,0%\)$/);
  });

  it('gestor: critério sem dado (ex.: sem equipe avaliada) é ignorado', () => {
    const r = avaliar({
      perfil: PERFIL_GESTOR, finalizadas: 5,
      referencias: { cobertura: 80, ciclo: 10, resultado: 96, equipe: 75 },
      valores: { cobertura: 100, ciclo: 5, resultado: 99, equipe: null },
    });
    assert.equal(r.criterios.find((c) => c.chave === 'equipe').nota, null);
    assert.equal(r.nota, 100);
  });
});

describe('avaliacaoDesempenho — formatação', () => {
  it('formata por unidade', () => {
    assert.equal(formatarValor('pct', 96.04), '96,0%');
    assert.equal(formatarValor('dias', 1), '1 dia');
    assert.equal(formatarValor('dias', 11.4), '11 dias');
    assert.equal(formatarValor('nota', 78), 'nota 78');
    assert.equal(formatarValor('pct', null), '—');
  });
});
