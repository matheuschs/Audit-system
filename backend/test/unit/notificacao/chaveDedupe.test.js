import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  chaveDedupe, ocorrenciaDeJanela, ocorrenciaDeRegistro,
} from '../../../src/services/notificacao/chaveDedupe.js';
import { mascarar, paraEnvio } from '../../../src/services/notificacao/telefone.js';

describe('chaveDedupe', () => {
  const base = {
    tipoCodigo: 'AUDITORIA_FINALIZADA', entidadeTipo: 'auditoria', entidadeId: 42, usuarioId: 7,
  };

  it('mesmo fato, mesmo destinatário, mesma ocorrência → mesma chave', () => {
    const a = chaveDedupe({ ...base, ocorrencia: 'hist100' });
    const b = chaveDedupe({ ...base, ocorrencia: 'hist100' });
    assert.equal(a, b);
    assert.equal(a, 'AUDITORIA_FINALIZADA:auditoria:42:7:hist100');
  });

  it('muda com o destinatário — cada pessoa tem o próprio aviso', () => {
    assert.notEqual(
      chaveDedupe({ ...base, ocorrencia: 'hist100' }),
      chaveDedupe({ ...base, usuarioId: 8, ocorrencia: 'hist100' }),
    );
  });

  it('muda com a ocorrência — finalizar, reabrir e finalizar de novo são dois avisos', () => {
    assert.notEqual(
      chaveDedupe({ ...base, ocorrencia: 'hist100' }),
      chaveDedupe({ ...base, ocorrencia: 'hist200' }),
    );
  });

  it('sem entidade cai em "sistema:0", nunca em "undefined"', () => {
    const chave = chaveDedupe({ tipoCodigo: 'SISTEMA_ERRO_CRITICO', usuarioId: 1, ocorrencia: 'log9' });
    assert.equal(chave, 'SISTEMA_ERRO_CRITICO:sistema:0:1:log9');
  });

  it('nunca passa de 160 caracteres, e chaves longas diferentes continuam diferentes', () => {
    const longa = (n) => chaveDedupe({
      tipoCodigo: 'ESTOQUE_PRODUTOS_NAO_IDENTIFICADOS',
      entidadeTipo: 'x'.repeat(120),
      entidadeId: n,
      usuarioId: 1,
      ocorrencia: 'importacao999:skus',
    });
    assert.ok(longa(1).length <= 160);
    assert.notEqual(longa(1), longa(2));
    assert.match(longa(1), /^ESTOQUE_PRODUTOS_NAO_IDENTIFICADOS:h:[0-9a-f]{40}$/);
  });
});

describe('ocorrência', () => {
  it('de registro: tabela + id', () => {
    assert.equal(ocorrenciaDeRegistro('hist', 55), 'hist55');
  });

  it('de janela: dois instantes na mesma janela colidem; janelas diferentes não', () => {
    const umaHora = 3_600_000;
    const t0 = 1_700_000_000_000;
    // Janela de 24h: t0 e t0+1h caem no mesmo balde.
    assert.equal(ocorrenciaDeJanela(24, t0), ocorrenciaDeJanela(24, t0 + umaHora));
    // Mas t0 e t0+25h não.
    assert.notEqual(ocorrenciaDeJanela(24, t0), ocorrenciaDeJanela(24, t0 + 25 * umaHora));
  });

  it('de janela: intervalo inválido cai em 24h em vez de dividir por zero', () => {
    assert.equal(ocorrenciaDeJanela(0, 1_700_000_000_000), ocorrenciaDeJanela(24, 1_700_000_000_000));
    assert.equal(ocorrenciaDeJanela('abc', 1_700_000_000_000), ocorrenciaDeJanela(24, 1_700_000_000_000));
  });
});

describe('telefone para WhatsApp', () => {
  it('aceita os formatos que as pessoas realmente digitam', () => {
    assert.equal(paraEnvio('(85) 99999-8888'), '5585999998888');
    assert.equal(paraEnvio('85999998888'), '5585999998888');
    assert.equal(paraEnvio('+55 85 99999-8888'), '5585999998888');
    assert.equal(paraEnvio('55 85 9999-8888'), '558599998888');
    assert.equal(paraEnvio('8599998888'), '558599998888');
  });

  it('recusa o que não dá para completar sem inventar', () => {
    assert.equal(paraEnvio(''), null);
    assert.equal(paraEnvio(null), null);
    assert.equal(paraEnvio('1234'), null);
    assert.equal(paraEnvio('ramal 200'), null);
  });

  it('mascara para log: só os quatro últimos dígitos', () => {
    assert.equal(mascarar('(85) 99999-8888'), '***8888');
    assert.equal(mascarar('12'), '***');
  });
});
