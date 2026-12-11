import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CAMPOS, resolverColunas } from '../../../src/services/cadastro/importacao/colunasLoja.js';

/**
 * A planilha-modelo de lojas escreve o RÓTULO de cada campo no cabeçalho
 * ("Ativa (sim/não)", "Responsável da loja *"…). Reimportar o próprio modelo
 * tem de reconhecer todas as colunas — antes, as de sim/não eram ignoradas
 * em silêncio porque o rótulo não estava entre os sinônimos.
 */
describe('importação de lojas — cabeçalho da planilha-modelo', () => {
  it('reconhece todas as colunas escritas pelo modelo (com e sem asterisco)', () => {
    const cabecalho = Object.values(CAMPOS).map((def) => (def.obrigatorio ? `${def.rotulo} *` : def.rotulo));
    const { mapa, faltando, ignoradas } = resolverColunas(cabecalho);
    assert.deepEqual(ignoradas, []);
    assert.deepEqual(faltando, []);
    assert.equal(mapa.size, cabecalho.length);
    assert.deepEqual([...mapa.values()], Object.keys(CAMPOS));
  });

  it('o responsável da loja é o nome do líder, aceito por vários cabeçalhos', () => {
    for (const cabecalho of ['Responsável da loja', 'Líder responsável', 'lider_responsavel', 'Responsável']) {
      const { mapa } = resolverColunas(['Código da loja', cabecalho]);
      assert.equal(mapa.get(1), 'lider_responsavel', cabecalho);
    }
  });
});
