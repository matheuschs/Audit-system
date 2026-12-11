import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import colunas, { resolverColunas, aplicarMapeamentoManual } from '../../../src/services/usuario/importacao/colunasUsuario.js';

describe('resolverColunas — sinônimos em PT-BR', () => {
  it('reconhece as colunas do briefing (seção 12 do pedido)', () => {
    const cabecalho = ['Nome Completo', 'E-mail Corporativo', 'Celular', 'Cargo Atual', 'Regional', 'Loja'];
    const { mapa, faltando } = resolverColunas(cabecalho);

    assert.equal(mapa.get(0), 'nome');
    assert.equal(mapa.get(1), 'email');
    assert.equal(mapa.get(2), 'telefone');
    assert.equal(mapa.get(3), 'cargo');
    assert.equal(mapa.get(4), 'regional');
    assert.equal(mapa.get(5), 'unidade');
    assert.deepEqual(faltando, []);
  });

  it('acusa a ausência de colunas obrigatórias', () => {
    const { faltando } = resolverColunas(['Telefone', 'Cargo']);
    assert.deepEqual(faltando, ['nome', 'email']);
  });

  it('nunca lê uma coluna de senha — só sinaliza como proibida', () => {
    const { mapa, proibidas } = resolverColunas(['Nome', 'E-mail', 'Senha']);
    assert.deepEqual(proibidas, ['Senha']);
    assert.equal([...mapa.values()].includes('senha'), false);
  });

  it('ignora colunas desconhecidas sem quebrar o mapeamento', () => {
    const { ignoradas, faltando } = resolverColunas(['Nome', 'E-mail', 'Data de nascimento']);
    assert.deepEqual(ignoradas, ['Data de nascimento']);
    assert.deepEqual(faltando, []);
  });

  it('não depende da ordem das colunas (seção 13 do pedido)', () => {
    const a = resolverColunas(['E-mail', 'Nome']);
    const b = resolverColunas(['Nome', 'E-mail']);
    assert.deepEqual([...a.mapa.entries()].sort(), [[0, 'email'], [1, 'nome']]);
    assert.deepEqual([...b.mapa.entries()].sort(), [[0, 'nome'], [1, 'email']]);
  });
});

describe('aplicarMapeamentoManual — edição na tela de mapeamento', () => {
  it('aceita mapeamento por índice', () => {
    const cabecalho = ['Coluna X', 'Coluna Y'];
    const { mapa, faltando } = aplicarMapeamentoManual(cabecalho, { 0: 'email', 1: 'nome' });
    assert.equal(mapa.get(0), 'email');
    assert.equal(mapa.get(1), 'nome');
    assert.deepEqual(faltando, []);
  });

  it('acusa campo obrigatório não mapeado manualmente', () => {
    const cabecalho = ['Coluna X'];
    const { faltando } = aplicarMapeamentoManual(cabecalho, { 0: 'nome' });
    assert.deepEqual(faltando, ['email']);
  });

  it('ignora um campo do sistema desconhecido', () => {
    const cabecalho = ['Coluna X'];
    const { mapa } = aplicarMapeamentoManual(cabecalho, { 0: 'campo_inexistente' });
    assert.equal(mapa.size, 0);
  });
});

describe('export default', () => {
  it('expõe as mesmas funções', () => {
    assert.equal(typeof colunas.resolverColunas, 'function');
    assert.equal(typeof colunas.aplicarMapeamentoManual, 'function');
  });
});
