import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { semAutor } from '../../../src/services/notificacao/destinatarioService.js';

describe('semAutor — quem provocou o fato', () => {
  it('por padrão não avisa quem fez, se houver outros destinatários', () => {
    assert.deepEqual([...semAutor(new Set(['1', '2', '3']), '2')], ['1', '3']);
    assert.deepEqual([...semAutor(new Set(['1', '2']), 2)], ['1'], 'id numérico também');
  });

  it('com notificacao.avisar_autor ligado, o autor também recebe', () => {
    assert.deepEqual([...semAutor(new Set(['1', '2', '3']), '2', true)], ['1', '2', '3']);
  });

  it('se o autor é o único destinatário, é avisado mesmo assim', () => {
    assert.deepEqual([...semAutor(new Set(['2']), '2')], ['2']);
  });

  it('sem autor no contexto, nada muda', () => {
    assert.deepEqual([...semAutor(new Set(['1', '2']), null)], ['1', '2']);
  });
});
