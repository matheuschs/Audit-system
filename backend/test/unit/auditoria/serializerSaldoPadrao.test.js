import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { serializarAuditoria } from '../../../src/serializers/auditoria.serializer.js';

/**
 * Padrão seguro (RN-07): chamado sem opção explícita, o serializador não deixa
 * sair quantidade, custo nem preço do saldo. Quem decide mostrar é
 * `serializarAuditoriaPara`, que passa `incluirSaldo` por `podeVerSaldo`.
 */
describe('serializarAuditoria sem opção explícita', () => {
  const auditoria = {
    id: 1, loja_id: 1, status: 'EM_RECONTAGEM', snapshot_id: 9, total_skus: 3,
    total_quantidade: '120', total_valor_custo: '10.00', total_valor_venda: '20.00',
  };

  it('não inclui o saldo, só total_skus', () => {
    const { snapshot } = serializarAuditoria(auditoria);
    assert.equal(snapshot.total_skus, 3);
    assert.equal(snapshot.saldo_oculto, true);
    for (const campo of ['total_quantidade', 'total_valor_custo', 'total_valor_venda']) {
      assert.equal(campo in snapshot, false, `${campo} vazou`);
    }
  });

  it('só inclui o saldo quando pedido explicitamente', () => {
    const { snapshot } = serializarAuditoria(auditoria, { incluirSaldo: true });
    assert.equal(snapshot.total_quantidade, '120');
  });
});
