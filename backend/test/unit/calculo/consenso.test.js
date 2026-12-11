import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CONSENSO, resolverContagens } from '../../../src/services/calculo/consenso.js';

/**
 * RN-18 e RN-20 — qual contagem vale.
 *
 * É a decisão que separa "o auditor errou" de "o estoque está errado". Cada
 * caso aqui corresponde a uma linha da tabela da RN-18 ou da RN-20, e o nome
 * do teste diz qual.
 */

const contar = (...quantidades) =>
  quantidades.map((quantidade, i) => ({ numero: i + 1, quantidade }));

describe('uma contagem só', () => {
  it('o valor contado é o final', () => {
    const r = resolverContagens({ teorica: '10', contagens: contar('8') });

    assert.equal(r.quantidade_final, '8');
    assert.equal(r.contagem_final_numero, 1);
    assert.equal(r.consenso, CONSENSO.UNANIME);
    assert.equal(r.exige_terceira, false);
    assert.equal(r.requer_validacao_manual, false);
  });

  it('produto nunca contado vale zero encontrado, não "sem informação"', () => {
    // É exatamente o item do saldo que ninguém bipou — o não localizado.
    const r = resolverContagens({ teorica: '10', contagens: contar(null) });

    assert.equal(r.quantidade_final, '0');
    assert.equal(r.contagem_final_numero, null);
    assert.equal(r.consenso, null);
  });
});

describe('RN-18 — resultado da recontagem', () => {
  it('2ª bate com o sistema ⇒ conforme após recontagem (a 1ª errou)', () => {
    const r = resolverContagens({ teorica: '10', contagens: contar('8', '10') });

    assert.equal(r.quantidade_final, '10');
    assert.equal(r.contagem_final_numero, 2);
    assert.equal(r.consenso, CONSENSO.UNANIME);
    assert.equal(r.conforme_apos_recontagem, true);
    assert.equal(r.exige_terceira, false);
  });

  it('2ª bate com a 1ª ⇒ divergência confirmada, sem terceira contagem', () => {
    const r = resolverContagens({ teorica: '10', contagens: contar('8', '8') });

    assert.equal(r.quantidade_final, '8');
    assert.equal(r.consenso, CONSENSO.UNANIME);
    assert.equal(r.conforme_apos_recontagem, false, 'não bateu com o sistema');
    assert.equal(r.exige_terceira, false);
  });

  it('2ª difere da 1ª e do sistema ⇒ sem consenso, dispara a terceira', () => {
    const r = resolverContagens({ teorica: '10', contagens: contar('8', '9') });

    assert.equal(r.consenso, CONSENSO.SEM_CONSENSO);
    assert.equal(r.exige_terceira, true);
    assert.equal(r.quantidade_final, '9', 'a 2ª fica como provisória');
    assert.equal(
      r.requer_validacao_manual, false,
      'ainda há uma terceira contagem pela frente — não é impasse',
    );
  });

  it('a igualdade é de valor, não de texto', () => {
    const r = resolverContagens({
      teorica: '10.0000',
      contagens: [{ numero: 1, quantidade: '8' }, { numero: 2, quantidade: '10.00' }],
    });
    assert.equal(r.conforme_apos_recontagem, true);
  });

  it('item fora do escopo da recontagem fica com a primeira contagem', () => {
    // Conforme não volta para a 2ª rodada: a ausência de valor é escopo,
    // não zero contado.
    const r = resolverContagens({ teorica: '10', contagens: contar('10', null) });

    assert.equal(r.quantidade_final, '10');
    assert.equal(r.contagem_final_numero, 1);
    assert.equal(r.consenso, CONSENSO.UNANIME);
  });
});

describe('RN-20 — valor final com três contagens', () => {
  it('duas iguais entre as três ⇒ maioria, e vence o valor repetido', () => {
    const r = resolverContagens({ teorica: '10', contagens: contar('8', '9', '8') });

    assert.equal(r.quantidade_final, '8');
    assert.equal(r.consenso, CONSENSO.MAIORIA);
    assert.equal(r.requer_validacao_manual, false);
    assert.equal(r.contagem_final_numero, 3, 'a confirmação mais recente do valor vencedor');
  });

  it('1ª e 2ª iguais, 3ª diferente ⇒ maioria com o valor das duas primeiras', () => {
    const r = resolverContagens({ teorica: '10', contagens: contar('8', '8', '7') });

    assert.equal(r.quantidade_final, '8');
    assert.equal(r.consenso, CONSENSO.MAIORIA);
    assert.equal(r.contagem_final_numero, 2);
  });

  it('as três iguais ⇒ unânime', () => {
    const r = resolverContagens({ teorica: '10', contagens: contar('8', '8', '8') });

    assert.equal(r.consenso, CONSENSO.UNANIME);
    assert.equal(r.quantidade_final, '8');
  });

  it('as três diferentes ⇒ prevalece a 3ª E exige validação manual', () => {
    const r = resolverContagens({ teorica: '10', contagens: contar('8', '9', '7') });

    assert.equal(r.quantidade_final, '7');
    assert.equal(r.contagem_final_numero, 3);
    assert.equal(r.consenso, CONSENSO.SEM_CONSENSO);
    assert.equal(
      r.requer_validacao_manual, true,
      'sem consenso após a terceira, um gestor precisa confirmar (RN-20)',
    );
  });

  it('maioria que bate com o sistema ⇒ conforme após recontagem', () => {
    const r = resolverContagens({ teorica: '10', contagens: contar('8', '10', '10') });

    assert.equal(r.quantidade_final, '10');
    assert.equal(r.consenso, CONSENSO.MAIORIA);
    assert.equal(r.conforme_apos_recontagem, true);
  });

  it('sem consenso não vira conforme, mesmo que a 3ª bata com o sistema', () => {
    // A 3ª ser igual ao sistema já forma maioria com ele? Não: o sistema não
    // é contagem. Duas contagens diferentes e uma terceira igual à teórica
    // continuam sendo três contagens distintas entre si.
    const r = resolverContagens({ teorica: '10', contagens: contar('8', '9', '10') });

    assert.equal(r.consenso, CONSENSO.SEM_CONSENSO);
    assert.equal(r.requer_validacao_manual, true);
    assert.equal(r.conforme_apos_recontagem, false);
  });
});
