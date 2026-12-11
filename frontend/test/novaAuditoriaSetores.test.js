import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nomesRepetidos, pendenciaDeSetores } from '../src/pages/auditorias/novaAuditoriaSetores.js';

// Setores livres (03/11/2026): opcionais no cadastro, sem auditor por setor.

test('setores são opcionais: sem nenhum não há pendência', () => {
  assert.equal(pendenciaDeSetores({ setores: [] }), null);
});

test('setor não precisa de auditor no cadastro', () => {
  assert.equal(pendenciaDeSetores({ setores: [{ nome: '1' }, { nome: 'Corredor 2 · prateleira A' }] }), null);
});

test('o nome é livre: qualquer caractere e qualquer tamanho', () => {
  const longo = `Corredor A/${'x'.repeat(300)} — vitrine #3 (fundo) 日本`;
  assert.equal(pendenciaDeSetores({ setores: [{ nome: longo }, { nome: '3' }] }), null);
});

test('repetição ignora maiúsculas e espaços repetidos; nomes diferentes não repetem', () => {
  assert.deepEqual([...nomesRepetidos([{ nome: 'Vitrine' }, { nome: ' vitrine ' }, { nome: 'Depósito' }])], ['vitrine']);
  assert.match(pendenciaDeSetores({ setores: [{ nome: 'Corredor  3' }, { nome: 'corredor 3' }] }), /repetidos/);
  assert.equal(nomesRepetidos([{ nome: 'Corredor 3 A' }, { nome: 'Corredor 3 B' }]).size, 0);
});

test('rotuloSetor mostra o nome exatamente como foi digitado; caixa leva "Caixa"', async () => {
  const { rotuloSetor } = await import('../src/utils/setores.js');
  assert.equal(rotuloSetor({ nome: '3' }), '3');
  assert.equal(rotuloSetor({ nome: 'Corredor 3 · prateleira A' }), 'Corredor 3 · prateleira A');
  assert.equal(rotuloSetor({ nome: 'CX-7', tipo: 'CAIXA' }), 'Caixa CX-7');
  // dado antigo que ainda traga linha/rack separados: anexa, sem perder informação
  assert.equal(rotuloSetor({ nome: 'Coluna 3', linha: 'A', rack: 2 }), 'Rack 2 · Coluna 3 · Linha A');
});
