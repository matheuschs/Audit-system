import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { aoEscolherAuditores, conduzirSozinhoPorPadrao, nomesDosAuditores } from '../src/pages/auditorias/novaAuditoriaPassos.js';

describe('equipe da nova auditoria (RN-71)', () => {
  const usuarios = [{ id: '1', nome: 'Ana' }, { id: '2', nome: 'Bruno' }];

  it('quem conduz sozinho aparece como "Você", antes dos demais', () => {
    assert.equal(nomesDosAuditores({ auditores: ['2'] }, usuarios, { comigo: true }), 'Você, Bruno');
    assert.equal(nomesDosAuditores({ auditores: [] }, usuarios, { comigo: true }), 'Você');
  });

  it('sem conduzir sozinho, só os marcados', () => {
    assert.equal(nomesDosAuditores({ auditores: ['1', '2'] }, usuarios), 'Ana, Bruno');
    assert.equal(nomesDosAuditores({ auditores: [] }, usuarios), '');
  });
});

describe('padrão de "Eu mesmo conduzo a contagem" (RN-71)', () => {
  it('vem marcado só para quem pode contar', () => {
    assert.equal(conduzirSozinhoPorPadrao(true), true);
    assert.equal(conduzirSozinhoPorPadrao(false), false);
  });

  it('escolher o primeiro outro auditor desmarca; a pessoa pode remarcar, e novas escolhas não desmarcam de novo', () => {
    const estado = { auditores: [], conduzir_sozinho: true };
    aoEscolherAuditores(estado, ['2']);
    assert.deepEqual(estado.auditores, ['2']);
    assert.equal(estado.conduzir_sozinho, false);
    estado.conduzir_sozinho = true; // remarcou
    aoEscolherAuditores(estado, ['2', '3']);
    assert.equal(estado.conduzir_sozinho, true);
  });

  it('desfazer a escolha não mexe na caixa', () => {
    const estado = { auditores: ['2'], conduzir_sozinho: false };
    aoEscolherAuditores(estado, []);
    assert.equal(estado.conduzir_sozinho, false);
  });
});
