import test from 'node:test';
import assert from 'node:assert/strict';

import {
  auditoresDosItens, colunasDosItens, comSinal, filtrarItens, iniciais, rotuloDoSetor,
  visaoPorAuditor, visaoPorSetor,
} from '../src/pages/auditorias/mapeamentoVisoes.js';

const leitura = (usuario_id, auditor, area_id, coluna, linha, unidades) => (
  { usuario_id, auditor, area_id, coluna, linha, unidades });

// 3 SKUs: um bipado por duas pessoas em dois setores, um bipado por uma, e um que ninguém bipou.
const ITENS = [
  {
    sku: '100', descricao: 'Shampoo Hidratante', saldo_importado: 30, total_bipado: 28, divergencia: -2,
    leituras: [
      leitura('1', 'Ana Souza', 'a1', '2', 'A', 18),
      leitura('2', 'Bruno Lima', 'a2', '10', null, 10),
    ],
  },
  {
    sku: '200', descricao: 'Sabonete Líquido', saldo_importado: 12, total_bipado: 12, divergencia: 0,
    leituras: [leitura('1', 'Ana Souza', 'a1', '2', 'A', 12)],
  },
  {
    sku: '300', descricao: 'Sérum Facial', saldo_importado: 10, total_bipado: 0, divergencia: -10,
    leituras: [],
  },
];

test('só com divergência: tira o SKU conforme e não vira filtro de recorte (saldo e divergência continuam à vista)', () => {
  const r = filtrarItens(ITENS, { divergentes: true });
  assert.deepEqual(r.itens.map((i) => i.sku), ['100', '300']);
  assert.equal(r.parcial, false);
});

test('sem filtro, tudo aparece — inclusive o SKU que ninguém bipou — e o total é o da API', () => {
  const { itens, parcial } = filtrarItens(ITENS);
  assert.equal(parcial, false);
  assert.deepEqual(itens.map((i) => i.sku), ['100', '200', '300']);
  assert.equal(itens[0].total_bipado, 28);
});

test('a busca acha por SKU e por descrição, sem diferenciar maiúscula', () => {
  assert.deepEqual(filtrarItens(ITENS, { q: 'sérum' }).itens.map((i) => i.sku), ['300']);
  assert.deepEqual(filtrarItens(ITENS, { q: '200' }).itens.map((i) => i.sku), ['200']);
  assert.deepEqual(filtrarItens(ITENS, { q: 'SHAMPOO' }).itens.map((i) => i.sku), ['100']);
});

test('filtro de auditor vira recorte: só o que ele bipou, e o total passa a ser o dele', () => {
  const { itens, parcial } = filtrarItens(ITENS, { usuarioId: '2' });
  assert.equal(parcial, true);
  assert.deepEqual(itens.map((i) => i.sku), ['100'], 'SKU que ninguém bipou não entra num recorte');
  assert.equal(itens[0].total_bipado, 10);
  assert.deepEqual(itens[0].leituras.map((l) => l.auditor), ['Bruno Lima']);
});

test('filtro de coluna e de auditor se combinam', () => {
  assert.deepEqual(filtrarItens(ITENS, { coluna: 'S||2' }).itens.map((i) => i.sku), ['100', '200']);
  const { itens } = filtrarItens(ITENS, { usuarioId: '1', coluna: 'S||2' });
  assert.deepEqual(itens.map((i) => [i.sku, i.total_bipado]), [['100', 18], ['200', 12]]);
  assert.deepEqual(filtrarItens(ITENS, { usuarioId: '2', coluna: 'S||2' }).itens, []);
});

test('filtrar não altera os itens originais', () => {
  filtrarItens(ITENS, { usuarioId: '2' });
  assert.equal(ITENS[0].leituras.length, 2);
  assert.equal(ITENS[0].total_bipado, 28);
});

test('por setor: soma por setor, diz quem bipou, e ordena a coluna 2 antes da 10', () => {
  const setores = visaoPorSetor(ITENS);
  assert.deepEqual(setores.map((s) => [s.coluna, s.linha, s.skus, s.unidades]), [
    ['2', 'A', 2, 30],
    ['10', null, 1, 10],
  ]);
  assert.deepEqual(setores[0].pessoas, [{ usuario_id: '1', auditor: 'Ana Souza', unidades: 30 }]);
});

test('por auditor: setores por onde passou, SKUs distintos e unidades', () => {
  const pessoas = visaoPorAuditor(ITENS);
  assert.deepEqual(pessoas.map((p) => [p.auditor, p.skus, p.unidades]), [
    ['Ana Souza', 2, 30],
    ['Bruno Lima', 1, 10],
  ]);
  assert.deepEqual(pessoas[0].setores.map((s) => [s.coluna, s.linha, s.unidades]), [['2', 'A', 30]]);
});

test('as listas dos filtros vêm das leituras, ordenadas', () => {
  assert.deepEqual(auditoresDosItens(ITENS).map((a) => a.auditor), ['Ana Souza', 'Bruno Lima']);
  assert.deepEqual(colunasDosItens(ITENS).map((c) => c.coluna), ['2', '10']);
});

test('somar não carrega erro de ponto flutuante', () => {
  const itens = [{
    sku: '1', descricao: 'x', leituras: [
      leitura('1', 'Ana', 'a', '1', null, 0.1), leitura('2', 'Bia', 'a', '1', null, 0.2),
    ],
  }];
  assert.equal(visaoPorSetor(itens)[0].unidades, 0.3);
});

test('rótulo do setor: o nome como foi digitado (24/11/2026); linha antiga é anexada', () => {
  assert.equal(rotuloDoSetor({ coluna: 'Corredor 3 · prateleira B', linha: null }, true), 'Corredor 3 · prateleira B');
  assert.equal(rotuloDoSetor({ coluna: 'Mercearia', linha: null }, false), 'Mercearia');
  assert.equal(rotuloDoSetor({ coluna: 'Coluna 3', linha: 'B' }, true), 'Coluna 3 · Linha B');
  assert.equal(rotuloDoSetor({ coluna: 'Coluna 3', linha: 'B' }, true, { curto: true }), 'Coluna 3 · B');
});

test('sinal da divergência e iniciais', () => {
  assert.equal(comSinal(4), '+4');
  assert.equal(comSinal(-2), '−2');
  assert.equal(comSinal(0), '0');
  assert.equal(comSinal(-1234.5), '−1.234,5');
  assert.equal(iniciais('Ana Souza Lima'), 'AS');
  assert.equal(iniciais('  Bruno  '), 'B');
});

test('caixa e rack não se misturam com a coluna de mesmo número', () => {
  const itens = [{
    sku: '1', descricao: 'Item', leituras: [
      { usuario_id: '1', auditor: 'Ana', area_id: 'a', coluna: '5', linha: null, rack: null, tipo: 'SETOR', unidades: 1 },
      { usuario_id: '1', auditor: 'Ana', area_id: 'b', coluna: '5', linha: null, rack: null, tipo: 'CAIXA', unidades: 2 },
      { usuario_id: '1', auditor: 'Ana', area_id: 'c', coluna: '5', linha: 'A', rack: 2, tipo: 'SETOR', unidades: 3 },
    ],
  }];
  const opcoes = colunasDosItens(itens);
  assert.equal(opcoes.length, 3, 'coluna 5, rack 2 coluna 5 e caixa 5 são três opções');
  const caixa = opcoes.find((o) => o.tipo === 'CAIXA');
  assert.deepEqual(filtrarItens(itens, { coluna: caixa.chave }).itens[0].leituras.map((l) => l.area_id), ['b']);
  assert.equal(rotuloDoSetor({ coluna: '5', tipo: 'CAIXA' }, true), 'Caixa 5');
  assert.equal(rotuloDoSetor({ coluna: 'Coluna 5', linha: 'A', rack: 2, tipo: 'SETOR' }, true), 'Rack 2 · Coluna 5 · Linha A');
});
