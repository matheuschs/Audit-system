import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  Filtros,
  codificarCursor,
  decodificarCursor,
  montarPagina,
  normalizarLimite,
} from '../../../src/repositories/base/paginacao.js';
import { paraMilissegundos, expiraEm } from '../../../src/utils/duracao.js';

describe('paginacao — limite', () => {
  it('usa o padrão quando o valor é inválido', () => {
    assert.equal(normalizarLimite(undefined), 50);
    assert.equal(normalizarLimite('abc'), 50);
    assert.equal(normalizarLimite(0), 50);
    assert.equal(normalizarLimite(-5), 50);
  });

  it('trunca no teto para não permitir varredura da tabela inteira', () => {
    assert.equal(normalizarLimite(10_000), 200);
    assert.equal(normalizarLimite(75), 75);
  });
});

describe('paginacao — cursor', () => {
  it('codifica e decodifica preservando o valor', () => {
    const cursor = codificarCursor('4213');
    assert.notEqual(cursor, '4213'); // não expõe a chave interna na URL
    assert.equal(decodificarCursor(cursor), '4213');
  });

  it('cursor corrompido devolve null em vez de quebrar a listagem', () => {
    assert.equal(decodificarCursor('%%%nao-e-base64%%%'), null);
    assert.equal(decodificarCursor(''), null);
    assert.equal(decodificarCursor(undefined), null);
  });
});

describe('paginacao — montarPagina', () => {
  const linhas = (n) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1) }));

  it('detecta próxima página pela linha excedente, sem COUNT', () => {
    const pagina = montarPagina(linhas(11), 10);
    assert.equal(pagina.data.length, 10);
    assert.equal(pagina.meta.tem_mais, true);
    assert.equal(decodificarCursor(pagina.meta.cursor), '10');
  });

  it('última página não devolve cursor', () => {
    const pagina = montarPagina(linhas(4), 10);
    assert.equal(pagina.data.length, 4);
    assert.equal(pagina.meta.tem_mais, false);
    assert.equal(pagina.meta.cursor, null);
  });

  it('lista vazia não quebra', () => {
    const pagina = montarPagina([], 10);
    assert.deepEqual(pagina.data, []);
    assert.equal(pagina.meta.cursor, null);
  });
});

describe('paginacao — Filtros', () => {
  it('numera os placeholders na ordem em que os filtros entram', () => {
    const f = new Filtros();
    f.sempre('deleted_at IS NULL');
    f.seDefinido('ativo', 'status = ?');
    f.sempre('loja_id = ?', 17);
    assert.equal(f.where, 'WHERE deleted_at IS NULL AND status = $1 AND loja_id = $2');
    assert.deepEqual(f.parametros, ['ativo', 17]);
  });

  it('ignora filtros sem valor sem consumir placeholder', () => {
    const f = new Filtros();
    f.seDefinido(undefined, 'regional_id = ?');
    f.seDefinido('', 'cidade = ?');
    f.seDefinido(null, 'uf = ?');
    f.sempre('loja_id = ?', 9);
    assert.equal(f.where, 'WHERE loja_id = $1');
    assert.deepEqual(f.parametros, [9]);
  });

  it('suporta múltiplos placeholders numa mesma condição', () => {
    const f = new Filtros();
    f.sempre('(nome ILIKE ? OR email ILIKE ?)', '%ana%', '%ana%');
    assert.equal(f.where, 'WHERE (nome ILIKE $1 OR email ILIKE $2)');
  });

  it('acusa desalinhamento entre placeholders e valores', () => {
    const f = new Filtros();
    assert.throws(() => f.sempre('a = ? AND b = ?', 1), /placeholder/);
  });
});

describe('duracao', () => {
  it('converte os formatos usados nos tokens', () => {
    assert.equal(paraMilissegundos('15m'), 900_000);
    assert.equal(paraMilissegundos('8h'), 28_800_000);
    assert.equal(paraMilissegundos('30d'), 2_592_000_000);
    assert.equal(paraMilissegundos(1234), 1234);
  });

  it('rejeita formato inválido em vez de assumir zero', () => {
    assert.throws(() => paraMilissegundos('amanhã'), /Duração inválida/);
    assert.throws(() => paraMilissegundos('15x'), /Duração inválida/);
  });

  it('calcula a expiração a partir de uma referência', () => {
    const base = new Date('2026-08-20T08:00:00.000Z');
    assert.equal(expiraEm('8h', base).toISOString(), '2026-08-20T16:00:00.000Z');
  });
});
