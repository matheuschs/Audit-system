import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CLASSIFICACAO, classificar, ehConforme, exigeRecontagem,
} from '../../../src/services/calculo/classificador.js';

/** RN-16 (classificação), RN-17 e RN-19 (quem volta para a próxima contagem). */

const classificarSimples = (teorica, final, extras = {}) =>
  classificar({ teorica, final, ...extras });

describe('RN-16 — classificação da divergência', () => {
  it('contado igual ao teórico é conforme', () => {
    const r = classificarSimples('10', '10');
    assert.equal(r.classificacao, CLASSIFICACAO.CONFORME);
    assert.equal(r.divergencia, '0');
  });

  it('contado a menos é falta, com divergência negativa', () => {
    const r = classificarSimples('10', '8');
    assert.equal(r.classificacao, CLASSIFICACAO.FALTA);
    assert.equal(r.divergencia, '-2');
  });

  it('contado a mais é sobra, com divergência positiva', () => {
    const r = classificarSimples('10', '13');
    assert.equal(r.classificacao, CLASSIFICACAO.SOBRA);
    assert.equal(r.divergencia, '3');
  });

  it('teórico positivo e nada encontrado é NÃO LOCALIZADO, não falta', () => {
    // Sumir por completo é achado de natureza diferente de faltar 2 unidades.
    const r = classificarSimples('10', '0');
    assert.equal(r.classificacao, CLASSIFICACAO.NAO_LOCALIZADO);
    assert.equal(r.divergencia, '-10');
  });

  it('teórico zero e algo encontrado é INESPERADO, não sobra', () => {
    const r = classificarSimples('0', '5');
    assert.equal(r.classificacao, CLASSIFICACAO.INESPERADO);
    assert.equal(r.divergencia, '5');
  });

  it('teórico zero e nada encontrado é conforme', () => {
    const r = classificarSimples('0', '0');
    assert.equal(r.classificacao, CLASSIFICACAO.CONFORME);
  });

  it('marca conforme após recontagem quando a recontagem resolveu', () => {
    const r = classificarSimples('10', '10', { conformeAposRecontagem: true });
    assert.equal(r.classificacao, CLASSIFICACAO.CONFORME_APOS_RECONTAGEM);
    assert.ok(ehConforme(r.classificacao));
  });

  it('compara por valor: 10 e 10.0000 não geram divergência', () => {
    assert.equal(classificarSimples('10.0000', '10').classificacao, CLASSIFICACAO.CONFORME);
  });
});

describe('RN-16 — divergência percentual', () => {
  it('calcula sobre a quantidade teórica', () => {
    assert.equal(classificarSimples('10', '8').divergencia_percentual, '-20.0000');
    assert.equal(classificarSimples('200', '210').divergencia_percentual, '5.0000');
  });

  it('sem teórico não há percentual — e não é zero', () => {
    // "Infinito por cento" não ajudaria ninguém a priorizar nada.
    assert.equal(classificarSimples('0', '5').divergencia_percentual, null);
  });

  it('trunca no limite da coluna em vez de derrubar o cálculo da auditoria', () => {
    const r = classificarSimples('0.0001', '1000');
    assert.equal(r.divergencia_percentual, '99999.9999');
  });
});

describe('RN-16 — tolerância', () => {
  it('sem tolerância configurada, uma unidade já é divergência', () => {
    assert.equal(classificarSimples('10', '9').classificacao, CLASSIFICACAO.FALTA);
  });

  it('diferença dentro da tolerância de quantidade vira conforme', () => {
    const r = classificarSimples('10', '9', { toleranciaQuantidade: '1' });
    assert.equal(r.classificacao, CLASSIFICACAO.CONFORME);
    assert.equal(r.dentro_da_tolerancia, true);
  });

  it('o valor real da diferença continua gravado mesmo dentro da tolerância', () => {
    // É o que permite auditar a própria tolerância depois.
    const r = classificarSimples('10', '9', { toleranciaQuantidade: '1' });
    assert.equal(r.divergencia, '-1');
    assert.equal(r.divergencia_percentual, '-10.0000');
  });

  it('a tolerância é inclusiva na fronteira e exclusiva além dela', () => {
    assert.equal(
      classificarSimples('10', '8', { toleranciaQuantidade: '2' }).classificacao,
      CLASSIFICACAO.CONFORME,
    );
    assert.equal(
      classificarSimples('10', '7', { toleranciaQuantidade: '2' }).classificacao,
      CLASSIFICACAO.FALTA,
    );
  });

  it('tolerância percentual acomoda item de saldo alto', () => {
    // 1% de 1000 = 10 unidades.
    assert.equal(
      classificarSimples('1000', '992', { toleranciaPercentual: '1' }).classificacao,
      CLASSIFICACAO.CONFORME,
    );
    assert.equal(
      classificarSimples('1000', '985', { toleranciaPercentual: '1' }).classificacao,
      CLASSIFICACAO.FALTA,
    );
  });

  it('as duas tolerâncias são alternativas: basta uma acomodar', () => {
    const r = classificarSimples('10', '9', {
      toleranciaQuantidade: '1',
      toleranciaPercentual: '0.1',   // 0,01 unidade — não acomodaria sozinha
    });
    assert.equal(r.classificacao, CLASSIFICACAO.CONFORME);
  });

  it('com tolerância, um item que sumiu inteiro também é conforme', () => {
    // Decisão explícita de ordem: a tolerância vem antes dos casos
    // particulares. Com o padrão (zero) este caminho não é usado.
    const r = classificarSimples('2', '0', { toleranciaQuantidade: '2' });
    assert.equal(r.classificacao, CLASSIFICACAO.CONFORME);
    assert.equal(r.divergencia, '-2');
  });
});

describe('RN-17 e RN-19 — quem volta para a próxima contagem', () => {
  it('depois da 1ª contagem, tudo que não é conforme volta', () => {
    for (const classificacao of [
      CLASSIFICACAO.FALTA, CLASSIFICACAO.SOBRA,
      CLASSIFICACAO.NAO_LOCALIZADO, CLASSIFICACAO.INESPERADO,
    ]) {
      assert.equal(exigeRecontagem({ classificacao, rodada: 1 }), true, classificacao);
    }
  });

  it('conforme não volta, em rodada nenhuma', () => {
    for (const rodada of [1, 2, 3]) {
      assert.equal(exigeRecontagem({ classificacao: CLASSIFICACAO.CONFORME, rodada }), false);
      assert.equal(
        exigeRecontagem({ classificacao: CLASSIFICACAO.CONFORME_APOS_RECONTAGEM, rodada }),
        false,
      );
    }
  });

  it('depois da 2ª, divergência confirmada NÃO volta sozinha', () => {
    // A segunda contagem já cumpriu o papel de separar erro de divergência.
    assert.equal(
      exigeRecontagem({ classificacao: CLASSIFICACAO.FALTA, rodada: 2 }),
      false,
    );
  });

  it('depois da 2ª, sem consenso volta (RN-19)', () => {
    assert.equal(
      exigeRecontagem({ classificacao: CLASSIFICACAO.FALTA, rodada: 2, semConsenso: true }),
      true,
    );
  });

  it('depois da 2ª, faixa que exige terceira contagem faz voltar', () => {
    assert.equal(
      exigeRecontagem({
        classificacao: CLASSIFICACAO.FALTA, rodada: 2, faixaExigeTerceira: true,
      }),
      true,
    );
  });

  it('produto marcado como crítico volta na terceira rodada', () => {
    assert.equal(
      exigeRecontagem({ classificacao: CLASSIFICACAO.SOBRA, rodada: 2, produtoCritico: true }),
      true,
    );
  });

  it('pedido do gestor vence tudo, inclusive item conforme', () => {
    assert.equal(
      exigeRecontagem({
        classificacao: CLASSIFICACAO.CONFORME, rodada: 3, solicitadaPeloGestor: true,
      }),
      true,
    );
  });
});
