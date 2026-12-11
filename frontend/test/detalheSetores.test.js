import { test } from 'node:test';
import assert from 'node:assert/strict';

import { acaoDoSetor, percentualDoSetor } from '../src/pages/auditorias/detalheSetoresRegras.js';

test('percentual do setor vem do servidor e não passa de 100', () => {
  assert.equal(percentualDoSetor(null), null);
  assert.equal(percentualDoSetor({ total_previsto: 0, total_contado: 0 }), null);
  assert.equal(percentualDoSetor({ total_previsto: 8, total_contado: 2 }), 25);
  assert.equal(percentualDoSetor({ total_previsto: 4, total_contado: 9 }), 100);
});

test('acaoDoSetor: setores livres só sugerem quem conta, antes do início', () => {
  const pode = (p) => p === 'auditoria.equipe';
  const setor = { status: 'PENDENTE', auditores: [{ status: 'PENDENTE' }] };
  assert.equal(acaoDoSetor({ status: 'AGENDADA', setores_livres: true }, setor, pode), 'definir');
  assert.equal(acaoDoSetor({ status: 'EM_CONTAGEM', setores_livres: true }, setor, pode), null);
  assert.equal(acaoDoSetor({ status: 'AGENDADA' }, setor, () => false), null);
  assert.equal(acaoDoSetor({ status: 'AGENDADA' }, { ...setor, padrao: true }, pode), null);
});

test('acaoDoSetor: modelo atribuído antigo mantém a troca depois do início', () => {
  const pode = (p) => p === 'auditoria.equipe';
  const setor = { status: 'PENDENTE', auditores: [{ status: 'PENDENTE' }] };
  assert.equal(acaoDoSetor({ status: 'EM_CONTAGEM' }, setor, pode), 'trocar');
  assert.equal(acaoDoSetor({ status: 'EM_CONTAGEM' }, { ...setor, status: 'CONCLUIDA' }, pode), null);
  assert.equal(acaoDoSetor({ status: 'CONTAGEM_FINALIZADA' }, setor, pode), null);
});
