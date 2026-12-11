import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  EVENTO,
  aproveitamento,
  calcularEtapas,
  calcularJornada,
  faseDoStatus,
  instanteConfiavel,
  intervalosDePausa,
  produtividade,
  rotularEvento,
  variacaoTempo,
} from '../../../src/services/calculo/jornada.js';

/**
 * Jornada do auditor — o núcleo de cálculo (Fase 9, seções 5 a 9).
 *
 * Os cenários que importam são os que a base de demonstração ainda não tem
 * em volume: pausa explícita, relógio de coletor errado, jornada de um
 * evento só. Testá-los como função pura é o que garante que o cálculo se
 * comporta quando a primeira loja tiver meses de histórico de verdade.
 */

const D = (iso) => new Date(iso);

/** Monta eventos [ [tipo, iso], ... ] no formato que `calcularJornada` espera. */
const eventos = (...pares) => pares.map(([tipo, iso, extra]) => ({
  tipo, instante: D(iso), area_id: null, produto_id: null, ...extra,
}));

describe('intervalosDePausa', () => {
  it('fecha um intervalo entre pausa e retomada', () => {
    const ev = eventos(
      [EVENTO.CONTAGEM_PAUSADA, '2026-01-01T09:00:00Z'],
      [EVENTO.CONTAGEM_RETOMADA, '2026-01-01T09:10:00Z'],
    );
    const [intervalo] = intervalosDePausa(ev, D('2026-01-01T10:00:00Z'));
    assert.equal(intervalo.inicio.toISOString(), '2026-01-01T09:00:00.000Z');
    assert.equal(intervalo.fim.toISOString(), '2026-01-01T09:10:00.000Z');
  });

  it('fecha no fim implícito quando não há retomada (contagem cancelada)', () => {
    const ev = eventos([EVENTO.CONTAGEM_PAUSADA, '2026-01-01T09:00:00Z']);
    const fimImplicito = D('2026-01-01T09:30:00Z');
    const [intervalo] = intervalosDePausa(ev, fimImplicito);
    assert.equal(intervalo.fim.getTime(), fimImplicito.getTime());
  });

  it('ignora uma segunda pausa consecutiva sem retomada entre elas', () => {
    const ev = eventos(
      [EVENTO.CONTAGEM_PAUSADA, '2026-01-01T09:00:00Z'],
      [EVENTO.CONTAGEM_PAUSADA, '2026-01-01T09:05:00Z'],
      [EVENTO.CONTAGEM_RETOMADA, '2026-01-01T09:10:00Z'],
    );
    const intervalos = intervalosDePausa(ev, null);
    assert.equal(intervalos.length, 1);
    assert.equal(intervalos[0].inicio.toISOString(), '2026-01-01T09:00:00.000Z');
  });
});

describe('calcularJornada', () => {
  it('devolve null sem evento nenhum — nunca zero', () => {
    assert.equal(calcularJornada([]), null);
  });

  it('um vão curto entre leituras conta como ativo', () => {
    const ev = eventos(
      [EVENTO.SCAN, '2026-01-01T09:00:00Z'],
      [EVENTO.SCAN, '2026-01-01T09:00:40Z'],
    );
    const j = calcularJornada(ev, { janelaInatividadeSeg: 600 });
    assert.equal(j.segundos_total, 40);
    assert.equal(j.segundos_ativo, 40);
    assert.equal(j.segundos_inativo, 0);
  });

  it('um vão maior que a janela conta como inativo', () => {
    const ev = eventos(
      [EVENTO.SCAN, '2026-01-01T09:00:00Z'],
      [EVENTO.SCAN, '2026-01-01T10:32:00Z'],
    );
    const j = calcularJornada(ev, { janelaInatividadeSeg: 600 });
    assert.equal(j.segundos_total, 92 * 60);
    assert.equal(j.segundos_inativo, 92 * 60);
    assert.equal(j.segundos_ativo, 0);
  });

  it('identidade total = ativo + inativo + pausa, sempre', () => {
    const ev = eventos(
      [EVENTO.SCAN, '2026-01-01T08:00:00Z'],
      [EVENTO.CONTAGEM_PAUSADA, '2026-01-01T08:20:00Z'],
      [EVENTO.CONTAGEM_RETOMADA, '2026-01-01T09:00:00Z'],
      [EVENTO.SCAN, '2026-01-01T09:05:00Z'],
      [EVENTO.SCAN, '2026-01-01T11:00:00Z'],
    );
    const j = calcularJornada(ev, { janelaInatividadeSeg: 600 });
    assert.equal(j.segundos_total, j.segundos_ativo + j.segundos_inativo + j.segundos_pausa);
  });

  it('uma pausa curta não conta como inatividade mesmo sendo menor que a janela', () => {
    // Vão de 3 minutos, todo ele dentro de uma pausa declarada. Sem tratar a
    // pausa à parte, isso pareceria "atividade dentro da janela".
    const ev = eventos(
      [EVENTO.CONTAGEM_PAUSADA, '2026-01-01T09:00:00Z'],
      [EVENTO.CONTAGEM_RETOMADA, '2026-01-01T09:03:00Z'],
    );
    const j = calcularJornada(ev, { janelaInatividadeSeg: 600 });
    assert.equal(j.segundos_pausa, 180);
    assert.equal(j.segundos_ativo, 0);
    assert.equal(j.segundos_inativo, 0);
  });

  it('um vão parcialmente coberto por pausa deixa o resto plausível como ativo', () => {
    // 40 min de vão, 35 min de pausa declarada -> sobram 5 min, dentro da
    // janela de 10 min -> ativo, não inativo.
    const ev = eventos(
      [EVENTO.SCAN, '2026-01-01T09:00:00Z'],
      [EVENTO.CONTAGEM_PAUSADA, '2026-01-01T09:05:00Z'],
      [EVENTO.CONTAGEM_RETOMADA, '2026-01-01T09:40:00Z'],
      [EVENTO.SCAN, '2026-01-01T09:40:00Z'],
    );
    const j = calcularJornada(ev, { janelaInatividadeSeg: 600 });
    assert.equal(j.segundos_pausa, 35 * 60);
    assert.equal(j.segundos_ativo, 5 * 60);
    assert.equal(j.segundos_inativo, 0);
  });

  it('evento único não fabrica duração', () => {
    const ev = eventos([EVENTO.SCAN, '2026-01-01T09:00:00Z']);
    const j = calcularJornada(ev);
    assert.equal(j.segundos_total, 0);
    assert.equal(j.segundos_ativo, 0);
  });

  it('a janela usada fica registrada no resultado (procedência do cálculo)', () => {
    const ev = eventos(
      [EVENTO.SCAN, '2026-01-01T09:00:00Z'],
      [EVENTO.SCAN, '2026-01-01T09:01:00Z'],
    );
    const j = calcularJornada(ev, { janelaInatividadeSeg: 300 });
    assert.equal(j.janela_inatividade_seg, 300);
  });
});

describe('instanteConfiavel (relógio do coletor vs. do servidor)', () => {
  it('usa o relógio do dispositivo quando é plausível', () => {
    const { instante, ajustado } = instanteConfiavel({
      lidoEm: D('2026-01-01T09:00:00Z'),
      registradoEm: D('2026-01-01T09:00:05Z'),
      limiteInferior: D('2026-01-01T08:00:00Z'),
      toleranciaSeg: 900,
    });
    assert.equal(instante.toISOString(), '2026-01-01T09:00:00.000Z');
    assert.equal(ajustado, false);
  });

  it('substitui pelo relógio do servidor quando o dispositivo está muito à frente', () => {
    const { instante, ajustado } = instanteConfiavel({
      lidoEm: D('2026-01-01T12:00:00Z'), // 3h à frente
      registradoEm: D('2026-01-01T09:00:00Z'),
      limiteInferior: D('2026-01-01T08:00:00Z'),
      toleranciaSeg: 900,
    });
    assert.equal(instante.toISOString(), '2026-01-01T09:00:00.000Z');
    assert.equal(ajustado, true);
  });

  it('substitui quando o dispositivo aponta para antes do início da auditoria', () => {
    const { instante, ajustado } = instanteConfiavel({
      lidoEm: D('2025-01-01T00:00:00Z'), // relógio com a data errada
      registradoEm: D('2026-01-01T09:00:00Z'),
      limiteInferior: D('2026-01-01T08:00:00Z'),
      toleranciaSeg: 900,
    });
    assert.equal(instante.toISOString(), '2026-01-01T09:00:00.000Z');
    assert.equal(ajustado, true);
  });

  it('sem relógio de dispositivo, usa o do servidor sem marcar ajuste', () => {
    const { instante, ajustado } = instanteConfiavel({
      lidoEm: null,
      registradoEm: D('2026-01-01T09:00:00Z'),
      limiteInferior: null,
      toleranciaSeg: 900,
    });
    assert.equal(instante.toISOString(), '2026-01-01T09:00:00.000Z');
    assert.equal(ajustado, false);
  });
});

describe('faseDoStatus', () => {
  it('mapeia um status conhecido', () => {
    assert.equal(faseDoStatus('EM_CONTAGEM').chave, 'CONTAGEM');
    assert.equal(faseDoStatus('EM_RECONTAGEM').chave, 'CONTAGEM');
    assert.equal(faseDoStatus('AGUARDANDO_APROVACAO').chave, 'APROVACAO');
  });

  it('devolve null para status desconhecido, sem inventar fase', () => {
    assert.equal(faseDoStatus('ALGO_QUE_NAO_EXISTE'), null);
  });
});

describe('calcularEtapas', () => {
  it('particiona os eventos por chave e calcula cada grupo isoladamente', () => {
    const ev = [
      { tipo: EVENTO.SCAN, instante: D('2026-01-01T09:00:00Z'), area_id: 1, produto_id: 10 },
      { tipo: EVENTO.SCAN, instante: D('2026-01-01T09:00:30Z'), area_id: 1, produto_id: 11 },
      { tipo: EVENTO.SCAN, instante: D('2026-01-01T10:00:00Z'), area_id: 2, produto_id: 12 },
      { tipo: EVENTO.SCAN, instante: D('2026-01-01T10:00:20Z'), area_id: 2, produto_id: 12 },
    ];
    const etapas = calcularEtapas(ev, {
      janelaInatividadeSeg: 600,
      chaveDe: (e) => e.area_id,
      rotuloDe: (chave) => `Área ${chave}`,
      ordemDe: (chave) => Number(chave),
    });

    assert.equal(etapas.length, 2);
    assert.equal(etapas[0].chave, '1');
    assert.equal(etapas[0].produtos_distintos, 2);
    assert.equal(etapas[1].chave, '2');
    // Produto 12 repetido conta como 1 produto distinto, mas 2 eventos.
    assert.equal(etapas[1].produtos_distintos, 1);
    assert.equal(etapas[1].eventos, 2);
  });

  it('descarta eventos cuja chave é null (evento sem área, em auditoria sem área)', () => {
    const ev = [{ tipo: EVENTO.SCAN, instante: D('2026-01-01T09:00:00Z'), area_id: null }];
    const etapas = calcularEtapas(ev, {
      janelaInatividadeSeg: 600,
      chaveDe: (e) => e.area_id,
      rotuloDe: (c) => c,
      ordemDe: () => 0,
    });
    assert.equal(etapas.length, 0);
  });
});

describe('produtividade', () => {
  it('itens por hora de tempo ativo', () => {
    const segundosAtivos = 2 * 3600 + 31 * 60; // 2h31min
    const esperado = (84 / segundosAtivos) * 3600;
    assert.ok(Math.abs(produtividade(84, segundosAtivos) - esperado) < 1e-9);
  });

  it('null sem tempo ativo — nunca divide por zero', () => {
    assert.equal(produtividade(10, 0), null);
    assert.equal(produtividade(10, null), null);
  });

  it('zero itens em tempo ativo positivo é 0, não null', () => {
    assert.equal(produtividade(0, 3600), 0);
  });
});

describe('aproveitamento', () => {
  it('fração do tempo total que foi ativo', () => {
    assert.equal(aproveitamento({ segundos_total: 100, segundos_ativo: 60 }), 0.6);
  });

  it('null sem tempo total', () => {
    assert.equal(aproveitamento({ segundos_total: 0, segundos_ativo: 0 }), null);
  });
});

describe('variacaoTempo', () => {
  it('positivo quando o real superou o esperado', () => {
    assert.equal(variacaoTempo(9000, 12000), (12000 - 9000) / 9000);
  });

  it('null sem um dos dois lados — não classifica na ausência de dado', () => {
    assert.equal(variacaoTempo(null, 12000), null);
    assert.equal(variacaoTempo(9000, null), null);
    assert.equal(variacaoTempo(0, 12000), null);
  });
});

describe('rotularEvento (timeline, seções 11 e 12)', () => {
  it('rotula um SCAN sem inventar nome de produto quando o contexto não traz um', () => {
    assert.equal(rotularEvento({ tipo: EVENTO.SCAN }), 'Leu um produto');
  });

  it('usa o nome do produto quando o contexto o fornece', () => {
    const texto = rotularEvento({ tipo: EVENTO.SCAN }, { produtoNome: 'Arroz 5kg' });
    assert.match(texto, /Arroz 5kg/);
  });

  it('rotula pausa e retomada de contagem', () => {
    assert.equal(rotularEvento({ tipo: EVENTO.CONTAGEM_PAUSADA }), 'Contagem pausada');
    assert.equal(rotularEvento({ tipo: EVENTO.CONTAGEM_RETOMADA }), 'Contagem retomada');
  });

  it('rotula conclusão de área com o nome da área', () => {
    const texto = rotularEvento({ tipo: EVENTO.AREA_CONCLUIDA }, { areaNome: 'Depósito' });
    assert.match(texto, /Depósito/);
  });

  it('rotula uma decisão de aprovação usando status_novo como a decisão', () => {
    const texto = rotularEvento({ tipo: EVENTO.APROVACAO, status_novo: 'DEVOLVIDA' });
    assert.match(texto, /devolvida/);
  });

  it('rotula transição de status com o rótulo em português, não o código bruto', () => {
    const texto = rotularEvento({ tipo: EVENTO.STATUS_ALTERADO, status_novo: 'EM_ANALISE' });
    assert.match(texto, /Em análise/);
    assert.doesNotMatch(texto, /EM_ANALISE/);
  });

  it('um status desconhecido não quebra — usa o próprio código como rótulo', () => {
    const texto = rotularEvento({ tipo: EVENTO.STATUS_ALTERADO, status_novo: 'ALGO_NOVO' });
    assert.match(texto, /ALGO_NOVO/);
  });
});
