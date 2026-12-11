import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import blindCountGuard, { ehProibido } from '../../../src/middlewares/blindCountGuard.js';
import {
  serializarItemCatalogo,
  serializarItemContado,
  serializarLeitura,
} from '../../../src/serializers/contagem.serializer.js';

/**
 * RN-07 — contagem cega.
 *
 * Estes testes existem porque o vazamento que importa não chega por decisão
 * consciente: chega no dia em que alguém acrescenta um campo a um serializador
 * compartilhado e ninguém lembra desta regra. A varredura é recursiva de
 * propósito — o campo proibido costuma aparecer aninhado, não na raiz.
 */

function executar(corpo) {
  const req = { originalUrl: '/api/v1/auditorias/1/contagem' };
  const enviados = [];
  const res = { json: (c) => enviados.push(c) };

  blindCountGuard(req, res, () => {});
  res.json(corpo);

  return { enviados };
}

/** Versão que captura o erro passado ao `next`. */
function executarCapturandoErro(corpo) {
  const req = { originalUrl: '/api/v1/auditorias/1/contagem' };
  let enviado = null;
  let erro = null;
  const res = { json: (c) => { enviado = c; } };

  blindCountGuard(req, res, (e) => { erro = e; });
  res.json(corpo);

  return { enviado, erro };
}

describe('ehProibido — catálogo de campos', () => {
  const proibidos = [
    'quantidade_snapshot',
    'quantidade_teorica_ajustada',
    'quantidade_contagem_1',
    'quantidade_contagem_2',
    'custo_unitario',
    'preco_venda',
    'divergencia_quantidade',
    'valor_divergencia_custo',
    'total_valor_custo',
    'total_quantidade',
    'acuracidade_sku',
  ];

  for (const campo of proibidos) {
    it(`bloqueia ${campo}`, () => assert.equal(ehProibido(campo), true));
  }

  const permitidos = [
    'quantidade',              // o que foi contado — o auditor precisa ver
    'quantidade_aplicada',     // efeito da leitura com fator de conversão
    'total_scans',
    'total_skus',              // denominador do progresso (RN-08)
    'skus_contados',
    'codigo_lido',
    'descricao',
  ];

  for (const campo of permitidos) {
    it(`permite ${campo}`, () => assert.equal(ehProibido(campo), false));
  }
});

describe('blindCountGuard — varredura da resposta', () => {
  it('deixa passar uma resposta limpa', () => {
    const corpo = {
      contagem: { id: '1', total_itens_previstos: 1163 },
      progresso: { skus_contados: 932, skus_esperados: 1163, percentual: 80.14 },
    };

    const { enviados } = executar(corpo);
    assert.equal(enviados.length, 1);
    assert.deepEqual(enviados[0], corpo);
  });

  it('barra campo proibido na raiz', () => {
    const { enviado, erro } = executarCapturandoErro({ custo_unitario: '10.00' });
    assert.equal(enviado, null, 'nada pode ser enviado');
    assert.equal(erro?.codigo, 'CONTAGEM_CEGA_VIOLADA');
  });

  it('barra campo proibido aninhado em objeto', () => {
    const { enviado, erro } = executarCapturandoErro({
      contagem: { id: '1', snapshot: { total_valor_custo: '99.90' } },
    });
    assert.equal(enviado, null);
    assert.ok(erro.detalhes.campos.includes('contagem.snapshot.total_valor_custo'));
  });

  it('barra campo proibido dentro de lista', () => {
    const { enviado, erro } = executarCapturandoErro({
      data: [
        { produto: { id: '1' }, quantidade: '4' },
        { produto: { id: '2' }, quantidade_snapshot: '12' },
      ],
    });
    assert.equal(enviado, null);
    assert.equal(erro?.codigo, 'CONTAGEM_CEGA_VIOLADA');
  });

  it('não trava em estrutura cíclica', () => {
    const corpo = { contagem: { id: '1' } };
    corpo.contagem.pai = corpo;

    const { enviados } = executar(corpo);
    assert.equal(enviados.length, 1);
  });
});

describe('serializadores cegos — a primeira linha de defesa', () => {
  const campos = (objeto) => {
    const encontrados = [];
    const visitar = (v) => {
      if (v === null || typeof v !== 'object') return;
      if (Array.isArray(v)) return v.forEach(visitar);
      for (const [chave, filho] of Object.entries(v)) {
        encontrados.push(chave);
        visitar(filho);
      }
    };
    visitar(objeto);
    return encontrados;
  };

  it('a leitura não carrega custo, preço nem quantidade esperada', () => {
    const saida = serializarLeitura({
      id: 1,
      client_uuid: 'u',
      codigo_lido: '789',
      tipo_entrada: 'SCANNER',
      quantidade: '1',
      fator_conversao: '12',
      quantidade_aplicada: '12',
      status: 'APLICADO',
      lido_em: '2026-08-25T12:00:00Z',
      registrado_em: '2026-08-25T12:00:01Z',
      produto_id: 7,
      codigo_produto: 'PERF-0001',
      descricao: 'Perfume',
      // Campos que existem na linha do banco e NÃO podem sair:
      custo_unitario: '54.40',
      preco_venda: '114.24',
      quantidade_snapshot: '10',
    });

    for (const campo of campos(saida)) {
      assert.equal(ehProibido(campo), false, `campo proibido vazou: ${campo}`);
    }
  });

  it('o item contado mostra o contado, nunca o esperado', () => {
    const saida = serializarItemContado({
      id: 1,
      produto_id: 7,
      codigo_produto: 'PERF-0001',
      descricao: 'Perfume',
      area_id: 3,
      quantidade: '8',
      total_scans: 8,
      esperado_nesta_contagem: false,
      quantidade_snapshot: '10',
      custo_unitario: '54.40',
    });

    assert.equal(saida.quantidade, '8');
    assert.equal(saida.inesperado, true);
    for (const campo of campos(saida)) {
      assert.equal(ehProibido(campo), false, `campo proibido vazou: ${campo}`);
    }
  });

  it('o catálogo offline não leva valor nenhum para o aparelho', () => {
    const saida = serializarItemCatalogo({
      id: 7,
      codigo_produto: 'PERF-0001',
      descricao: 'Perfume',
      unidade_medida: 'UN',
      codigos_barras: [{ codigo: '789', fator: '1' }],
      custo_unitario: '54.40',
      preco_venda: '114.24',
    });

    for (const campo of campos(saida)) {
      assert.equal(ehProibido(campo), false, `campo proibido vazou: ${campo}`);
    }
  });
});
