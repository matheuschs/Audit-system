import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { enderecoDeTeste } from '../../../src/services/notificacao/enderecoDeTeste.js';

describe('enderecoDeTeste', () => {
  it('reconhece os domínios que os testes e a demonstração usam', () => {
    for (const email of [
      'desemp.dcfeea58@exemplo.local', 'a@local.test', 'x@EXEMPLO.LOCAL', 'y@loja.invalid',
      'z@example.com', 'w@example.org', 'v@algo.example', 'u@localhost', 'Nome <n@exemplo.local>',
    ]) assert.equal(enderecoDeTeste(email), true, email);
  });

  it('não confunde endereço real com teste', () => {
    for (const email of [
      'ti@corp-demo.com.br', 'maria@gmail.com', 'a@localidade.com.br', 'a@testes.com', 'a@meu-example.com.br',
      '', null, undefined, 'sem-arroba',
    ]) assert.equal(enderecoDeTeste(email), false, String(email));
  });
});

describe('trava no driver de e-mail real', () => {
  it('descarta endereço de teste sem chamar o provedor e envia o real', async () => {
    const { comTravaDeEnderecoDeTeste } = await import('../../../src/services/notificacao/emailDriver.js');
    const chamadas = [];
    const real = { enviar: async (m) => { chamadas.push(m.destinatario); return { id_externo: 'x' }; } };
    const driver = comTravaDeEnderecoDeTeste(real);

    const descartado = await driver.enviar({ destinatario: 'u@exemplo.local' });
    assert.ok(descartado.descartar);
    assert.equal(descartado.motivoCodigo, 'SEM_CONTATO');
    assert.deepEqual(chamadas, []);

    const enviado = await driver.enviar({ destinatario: 'ti@corp-demo.com.br' });
    assert.equal(enviado.id_externo, 'x');
    assert.deepEqual(chamadas, ['ti@corp-demo.com.br']);
  });
});
