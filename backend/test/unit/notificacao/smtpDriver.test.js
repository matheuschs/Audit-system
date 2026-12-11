import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

/**
 * Driver SMTP com transporte mockado — nenhum e-mail real sai.
 *
 * O ambiente precisa estar definido ANTES de importar o driver (`env` é
 * congelado na primeira importação; cada arquivo de teste roda no seu próprio
 * processo).
 */
process.env.MAIL_HOST = 'smtp.teste.local';
process.env.MAIL_FROM = 'auditoria@teste.local';
process.env.MAIL_FROM_NAME = 'StockLens';

let driver;
let redefinir;

function transporteFalso({ erro } = {}) {
  const enviados = [];
  return {
    enviados,
    async sendMail(mensagem) {
      if (erro) throw erro;
      enviados.push(mensagem);
      return { messageId: '<id-1@teste>' };
    },
  };
}

describe('smtpDriver', () => {
  before(async () => {
    const modulo = await import('../../../src/services/notificacao/drivers/smtpDriver.js');
    driver = modulo.default;
    redefinir = modulo._redefinirTransporte;
  });

  it('envia HTML e texto, com remetente vindo do ambiente', async () => {
    const t = transporteFalso();
    redefinir(t);

    const r = await driver.enviar({
      destinatario: 'paulo@teste.local', assunto: 'Assunto', corpo: '<p>oi</p>', texto: 'oi',
    });

    assert.equal(r.id_externo, '<id-1@teste>');
    assert.equal(t.enviados.length, 1);
    const [m] = t.enviados;
    assert.equal(m.html, '<p>oi</p>');
    assert.equal(m.text, 'oi');
    assert.equal(m.to, 'paulo@teste.local');
    assert.deepEqual(m.from, {
      name: 'StockLens', address: 'auditoria@teste.local',
    });
  });

  it('assunto com quebra de linha não vira injeção de header', async () => {
    const t = transporteFalso();
    redefinir(t);

    await driver.enviar({
      destinatario: 'a@b.c', assunto: 'Linha 1\r\nBcc: alguem@mal.com', corpo: 'x',
    });

    assert.ok(!/[\r\n]/.test(t.enviados[0].subject));
  });

  it('rejeição 5xx do servidor é erro permanente (sem retry)', async () => {
    redefinir(transporteFalso({ erro: Object.assign(new Error('550 User unknown'), { responseCode: 550 }) }));
    await assert.rejects(
      () => driver.enviar({ destinatario: 'x@y.z', assunto: 'a', corpo: 'b' }),
      (erro) => erro.permanente === true,
    );
  });

  it('indisponibilidade (timeout/4xx) entra no retry', async () => {
    redefinir(transporteFalso({ erro: Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }) }));
    await assert.rejects(
      () => driver.enviar({ destinatario: 'x@y.z', assunto: 'a', corpo: 'b' }),
      (erro) => erro.permanente === false,
    );

    redefinir(transporteFalso({ erro: Object.assign(new Error('421 try later'), { responseCode: 421 }) }));
    await assert.rejects(
      () => driver.enviar({ destinatario: 'x@y.z', assunto: 'a', corpo: 'b' }),
      (erro) => erro.permanente === false,
    );
  });

  it('a mensagem de erro nunca carrega a senha', async () => {
    process.env.MAIL_PASSWORD = 'segredo-que-nao-pode-vazar';
    redefinir(transporteFalso({ erro: new Error('falha qualquer') }));
    await assert.rejects(
      () => driver.enviar({ destinatario: 'x@y.z', assunto: 'a', corpo: 'b' }),
      (erro) => !erro.message.includes('segredo-que-nao-pode-vazar'),
    );
  });
});
