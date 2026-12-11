import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listarTudo } from '../src/services/api/listagemCompleta.js';

/** API falsa com paginação por cursor, no contrato de `montarPagina`. */
function apiFalsa(total, { falharNaChamada = null } = {}) {
  const todos = Array.from({ length: total }, (_, i) => ({ id: String(i + 1) }));
  const chamadas = [];
  const listar = async (params) => {
    chamadas.push({ ...params });
    if (falharNaChamada === chamadas.length) throw new Error('rede caiu');
    const inicio = params.cursor ? Number(params.cursor) : 0;
    const limite = params.limit;
    const fatia = todos.slice(inicio, inicio + limite);
    const fim = inicio + limite;
    return {
      data: fatia,
      meta: { limit: limite, cursor: fim < total ? String(fim) : null, tem_mais: fim < total },
    };
  };
  return { listar, chamadas };
}

test('pagina até tem_mais ser falso, sem teto de 200', async () => {
  const api = apiFalsa(618);
  const lista = await listarTudo(api.listar, { status: 'ATIVA' });
  assert.equal(lista.length, 618);
  assert.equal(api.chamadas.length, 4);
  assert.ok(api.chamadas.every((c) => c.status === 'ATIVA' && c.limit === 200));
  assert.equal(api.chamadas[0].cursor, undefined);
});

test('uma página só quando cabe: uma chamada', async () => {
  const api = apiFalsa(12);
  assert.equal((await listarTudo(api.listar)).length, 12);
  assert.equal(api.chamadas.length, 1);
});

test('não duplica registros repetidos entre páginas', async () => {
  const paginas = [
    { data: [{ id: '1' }, { id: '2' }], meta: { cursor: 'a', tem_mais: true } },
    { data: [{ id: '2' }, { id: '3' }], meta: { cursor: null, tem_mais: false } },
  ];
  const lista = await listarTudo(async () => paginas.shift());
  assert.deepEqual(lista.map((r) => r.id), ['1', '2', '3']);
});

test('busca no servidor: repassa q e continua paginando', async () => {
  const api = apiFalsa(250);
  await listarTudo(api.listar, { q: 'qa' });
  assert.ok(api.chamadas.every((c) => c.q === 'qa'));
  assert.equal(api.chamadas.length, 2);
});

test('erro no meio da paginação rejeita, sem devolver lista parcial', async () => {
  const api = apiFalsa(618, { falharNaChamada: 3 });
  await assert.rejects(() => listarTudo(api.listar), /rede caiu/);
});

test('cursor que não avança não vira laço infinito', async () => {
  const lista = await listarTudo(async () => ({ data: [{ id: '1' }], meta: { cursor: 'x', tem_mais: true } }));
  assert.deepEqual(lista.map((r) => r.id), ['1']);
});
