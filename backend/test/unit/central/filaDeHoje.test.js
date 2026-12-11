import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { derivarFilaDeHoje } from '../../../src/services/central/prioridades.js';

/**
 * A fila de "Prioridades de hoje" — função pura, testada sem banco.
 *
 * É o que garante que as regras de urgência possam ser conferidas uma a uma:
 * quem entra na fila, com que severidade, em que ordem, e com quais ações.
 * As linhas abaixo têm a forma exata de `centralRepo.filaDeAuditorias`.
 */

const TODAS_PERMISSOES = {
  verAuditorias: true, analisar: true, iniciar: true, verLoja: true,
};

function linha(extra = {}) {
  return {
    id: 1,
    numero: 'AUD-2026-000001',
    status: 'EM_CONTAGEM',
    tipo: 'GERAL',
    loja_id: 10,
    codigo_loja: 'L010',
    nome_loja: 'Loja Centro',
    data_prevista: '2026-09-01',
    iniciada_em: null,
    dias_de_atraso: null,
    dias_em_andamento: null,
    nc_criticas: 0,
    nc_total: 0,
    tratativas_abertas: 0,
    ...extra,
  };
}

const derivar = (linhas, opcoes = {}) =>
  derivarFilaDeHoje(linhas, { permissoes: TODAS_PERMISSOES, ...opcoes });

describe('fila de hoje — etapas que esperam o Gestor', () => {
  it('cada etapa vira uma tarefa com o botão direto para a tela certa', () => {
    const itens = derivar([
      linha({ id: 1, status: 'CONTAGEM_FINALIZADA' }),
      linha({ id: 2, status: 'EM_ANALISE' }),
      linha({ id: 3, status: 'AGUARDANDO_APROVACAO' }), // dado antigo: também é "finalizar"
      linha({ id: 4, status: 'EM_CONTAGEM' }),
    ]);
    const porId = new Map(itens.map((i) => [i.auditoria.id, i]));
    assert.equal(porId.get(1).codigo, 'DECIDIR_RECONTAGEM');
    assert.equal(porId.get(1).acoes[0].href, '/auditorias/1/divergencias');
    assert.equal(porId.get(2).codigo, 'FINALIZAR_AUDITORIA');
    assert.equal(porId.get(2).acoes[0].href, '/auditorias/2/encerramento');
    assert.equal(porId.get(3).codigo, 'FINALIZAR_AUDITORIA');
    assert.equal(porId.has(4), false, 'em contagem sem atraso não é tarefa do Gestor');
  });

  it('sem permissão de analisar não oferece o botão de finalizar', () => {
    const [item] = derivar([linha({ id: 2, status: 'EM_ANALISE' })], {
      permissoes: { ...TODAS_PERMISSOES, analisar: false },
    });
    assert.ok(!item.acoes.some((a) => a.href.endsWith('/encerramento')));
  });
});

describe('fila de hoje — quem entra e com que severidade', () => {
  it('atraso além do prazo de alerta é crítico; abaixo dele, alto', () => {
    const itens = derivar([
      linha({ id: 1, dias_de_atraso: 5 }),
      linha({ id: 2, dias_de_atraso: 1 }),
    ], { diasAlerta: 3 });

    const porId = new Map(itens.map((i) => [i.auditoria.id, i]));
    assert.equal(porId.get(1).severidade, 'critico');
    assert.equal(porId.get(2).severidade, 'alto');
    assert.equal(porId.get(1).metrica, '5 dias em atraso');
    assert.equal(porId.get(2).metrica, '1 dia em atraso', 'singular quando é um dia só');
  });

  it('auditoria iniciada e parada além do esperado entra como "em andamento há muito tempo"', () => {
    const [item] = derivar([
      linha({ dias_de_atraso: -2, iniciada_em: '2026-08-20T10:00:00Z', dias_em_andamento: 12 }),
    ], { diasParado: 7 });

    assert.equal(item.codigo, 'AUDITORIA_PARADA');
    assert.equal(item.severidade, 'alto');
    assert.match(item.detalhe, /Acima dos 7 dias/);
  });

  it('atraso vence "parada": uma auditoria não aparece por dois motivos de prazo', () => {
    const itens = derivar([
      linha({ dias_de_atraso: 4, iniciada_em: '2026-08-20T10:00:00Z', dias_em_andamento: 20 }),
    ]);

    assert.equal(itens.length, 1, 'a fila é de ações, não de sintomas');
    assert.equal(itens[0].codigo, 'AUDITORIA_ATRASADA');
  });

  it('prevista para hoje pede início; prevista para depois do alerta fica fora', () => {
    const itens = derivar([
      linha({ id: 1, dias_de_atraso: 0 }),
      linha({ id: 2, dias_de_atraso: -2 }),
      linha({ id: 3, dias_de_atraso: -30 }),
    ], { diasAlerta: 3 });

    const codigos = new Map(itens.map((i) => [i.auditoria.id, i.codigo]));
    assert.equal(codigos.get(1), 'AUDITORIA_PARA_HOJE');
    assert.equal(codigos.get(2), 'AUDITORIA_PROXIMA');
    assert.equal(codigos.get(3), undefined, 'daqui a 30 dias não é prioridade de hoje');
  });

  it('divergência crítica gera um SEGUNDO item — é outra ação, em outra tela', () => {
    const itens = derivar([
      linha({ dias_de_atraso: 2, nc_criticas: 3, nc_total: 15 }),
    ]);

    assert.equal(itens.length, 2);
    const divergencia = itens.find((i) => i.codigo === 'DIVERGENCIA_CRITICA');
    assert.equal(divergencia.severidade, 'critico');
    assert.equal(divergencia.metrica, '3 produtos críticos');
    assert.match(divergencia.detalhe, /15 produtos divergentes/);
    assert.equal(
      divergencia.acoes[0].href, '/auditorias/1/divergencias',
      'o item de divergência aponta para a tela de divergências, não para a auditoria',
    );
  });

  it('auditoria no prazo e sem divergência crítica não entra na fila', () => {
    assert.deepEqual(derivar([linha({ dias_de_atraso: -10 })]), []);
  });
});

describe('fila de hoje — ordem e cortes', () => {
  it('ordena por urgência: divergência crítica antes do atraso mais antigo', () => {
    const itens = derivar([
      linha({ id: 1, dias_de_atraso: 9 }),
      linha({ id: 2, dias_de_atraso: -1, nc_criticas: 1, nc_total: 1 }),
    ]);

    assert.equal(itens[0].codigo, 'DIVERGENCIA_CRITICA');
    assert.equal(itens[1].codigo, 'AUDITORIA_ATRASADA');
  });

  it('nenhum motivo ocupa a fila inteira', () => {
    // 20 atrasadas e uma divergência crítica de peso menor que as piores
    // atrasadas: sem o corte por motivo, a divergência ficaria fora.
    const linhas = Array.from({ length: 20 }, (_, i) =>
      linha({ id: i + 1, loja_id: i + 1, dias_de_atraso: 40 - i }));
    linhas.push(linha({ id: 99, dias_de_atraso: -1, nc_criticas: 1, nc_total: 1 }));

    const itens = derivar(linhas);
    const atrasadas = itens.filter((i) => i.codigo === 'AUDITORIA_ATRASADA');

    assert.ok(atrasadas.length <= 8, 'um motivo só não pode empurrar os outros para fora');
    assert.ok(
      itens.some((i) => i.codigo === 'DIVERGENCIA_CRITICA'),
      'a divergência crítica sobrevive ao mar de atrasadas',
    );
  });
});

describe('fila de hoje — ações respeitam a permissão', () => {
  it('sem "auditoria.iniciar" não existe o atalho de iniciar', () => {
    const [item] = derivarFilaDeHoje([linha({ dias_de_atraso: 0 })], {
      permissoes: { ...TODAS_PERMISSOES, iniciar: false },
    });

    const rotulos = item.acoes.map((a) => a.rotulo);
    assert.ok(!rotulos.includes('Abrir para iniciar'));
    assert.ok(rotulos.includes('Ver auditoria'), 'a leitura continua disponível');
  });

  it('sem nenhuma permissão de navegação, o item vem sem botão nenhum', () => {
    const [item] = derivarFilaDeHoje([linha({ dias_de_atraso: 3 })], {
      permissoes: { verAuditorias: false, analisar: false, iniciar: false, verLoja: false },
    });

    assert.deepEqual(item.acoes, [], 'melhor sem botão que com um botão que dá 403');
    assert.equal(item.titulo, 'Auditoria atrasada — Loja Centro', 'o item em si continua visível');
  });

  it('não repete o mesmo destino com dois nomes', () => {
    const [item] = derivar([linha({ dias_de_atraso: 4 })]);
    const destinos = item.acoes.map((a) => a.href);
    assert.equal(new Set(destinos).size, destinos.length);
  });
});
