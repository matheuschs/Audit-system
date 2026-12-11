import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { EVENTOS, definicao } from '../../../src/services/notificacao/catalogoEventos.js';
import {
  CANAL, EVENTOS_COM_EMAIL_PADRAO, canaisPadraoDe, dataHoraBR,
} from '../../../src/services/notificacao/catalogo/comuns.js';
import { montarEmail, montarTexto } from '../../../src/services/notificacao/templates/layoutEmail.js';
import { podarContexto } from '../../../src/services/notificacao/contextoSeguro.js';
import { urlAbsoluta } from '../../../src/services/notificacao/urlPublica.js';

/** Eventos prioritários que ganham e-mail — a lista do pedido, em chaves reais. */
const PRIORITARIOS = [...EVENTOS_COM_EMAIL_PADRAO];

const CTX = Object.freeze({
  auditoria: {
    id: 42, numero: 'AUD-2026-000042', status: 'AGUARDANDO_APROVACAO', tipo: 'GERAL',
    data_prevista: '2026-10-01', hora_inicio_prevista: '09:00:00', responsavel: 'Maria Gestora',
    finalizada_em: '2026-10-01T16:32:00Z',
  },
  loja: { id: 7, codigo: '17908', nome: 'Loja Centro', regional_id: 2 },
  autor: { id: 1, nome: 'João Auditor' },
  motivo: 'Parecer com <script>alert(1)</script> e & aspas "x"',
  dias: 2,
  etapa: 'Gestor',
  participante: { nome: 'Paulo', papel: 'AUDITOR' },
  recontagem: { numero: 2, itens: 37 },
  pendencias: { itens: 12 },
  item: { produto: 'Perfume X', codigo: 'SKU-1' },
  justificativa: { motivo: 'Erro de lançamento' },
  apuracao: {
    total: 428, divergentes: 37, indice_divergencia: 8.64, acuracidade_unidades: 87.04, valor_divergencia: 4321.5,
  },
  criticos: {
    itens: 2, valor: 9000,
    exemplos: [{ descricao: 'SKU-1 — Perfume X', detalhe: 'esperado 10, contado 3' }],
  },
});

function renderizar(codigo, ctx = CTX, nome = 'Paulo') {
  const evento = definicao(codigo);
  const blocos = evento.emailBlocos(ctx);
  const dados = {
    titulo: evento.titulo(ctx), prioridade: evento.prioridadePadrao, blocos,
    saudacao: `Olá, ${nome}.`, ocorridoEm: '01/10/2026 às 13:32',
  };
  return {
    evento, blocos, assunto: evento.emailAssunto(ctx),
    html: montarEmail(dados), texto: montarTexto(dados),
  };
}

describe('e-mail transacional — quais eventos têm e-mail por padrão', () => {
  // 14 até 18/11/2026; 8 eram de justificativa/aprovação e saíram com o fluxo.
  it('os 6 eventos prioritários existem no catálogo', () => {
    for (const codigo of PRIORITARIOS) assert.ok(definicao(codigo), codigo);
    assert.equal(PRIORITARIOS.length, 6);
  });

  it('eventos operacionais de auditoria/estoque NÃO nascem com e-mail', () => {
    const operacionais = [
      'AUDITORIA_CRIADA', 'AUDITORIA_AGENDADA', 'AUDITORIA_INICIADA', 'AUDITORIA_CONTAGEM_PAUSADA',
      'AUDITORIA_CONTAGEM_RETOMADA', 'AUDITORIA_CONTAGEM_FINALIZADA', 'AUDITORIA_SETOR_INICIADO',
      'AUDITORIA_SETOR_CONCLUIDO', 'AUDITORIA_SETORES_CONCLUIDOS', 'AUDITORIA_EM_ANALISE',
      'AUDITORIA_ETAPA_APROVADA', 'ESTOQUE_IMPORTACAO_CONCLUIDA',
    ];
    for (const codigo of operacionais) {
      assert.ok(
        !canaisPadraoDe(definicao(codigo)).includes(CANAL.EMAIL),
        `${codigo} não deveria ter e-mail por padrão`,
      );
    }
  });

  it('todo evento prioritário nasce com e-mail e sempre com a central', () => {
    for (const codigo of PRIORITARIOS) {
      const canais = canaisPadraoDe(definicao(codigo));
      assert.ok(canais.includes(CANAL.EMAIL), codigo);
      assert.ok(canais.includes(CANAL.CENTRAL), codigo);
    }
  });

  it('nenhum evento fora da lista tem e-mail em auditoria/estoque', () => {
    for (const e of EVENTOS) {
      if (!['AUDITORIA', 'ESTOQUE'].includes(e.categoria)) continue;
      if (EVENTOS_COM_EMAIL_PADRAO.has(e.codigo)) continue;
      assert.ok(!canaisPadraoDe(e).includes(CANAL.EMAIL), e.codigo);
    }
  });
});

describe('e-mail transacional — conteúdo dos templates', () => {
  for (const codigo of PRIORITARIOS) {
    it(`${codigo}: assunto, HTML, texto, CTA com link absoluto`, () => {
      const { assunto, html, texto, blocos } = renderizar(codigo);

      assert.ok(assunto.length > 0 && !/[\r\n]/.test(assunto));
      assert.ok(html.startsWith('<!doctype html>'));
      assert.ok(html.includes('Olá, Paulo.'));
      assert.ok(texto.includes('Olá, Paulo.'));
      assert.ok(blocos.acao?.texto, 'precisa de CTA');
      assert.match(urlAbsoluta(blocos.acao.url), /^https?:\/\/.+\/auditorias\/42/);
      assert.ok(texto.includes(urlAbsoluta(blocos.acao.url)), 'texto traz o link');
      assert.ok(!/undefined|null|NaN/.test(html), `${codigo}: valor vazio vazou no HTML`);
      assert.ok(!/undefined|null|NaN/.test(texto), `${codigo}: valor vazio vazou no texto`);
    });
  }

  it('assuntos seguem o padrão pedido', () => {
    assert.equal(
      renderizar('AUDITORIA_PARTICIPANTE_ADICIONADO').assunto,
      'Nova auditoria atribuída a você — 17908 | Loja Centro',
    );
    assert.equal(
      renderizar('AUDITORIA_RECONTAGEM_GERADA').assunto,
      'Recontagem solicitada — 17908 | Loja Centro',
    );
    assert.equal(
      renderizar('AUDITORIA_FINALIZADA').assunto,
      'Auditoria da loja 17908 finalizada — Loja Centro — acuracidade 87,04%',
    );
    assert.match(
      renderizar('ESTOQUE_INDICE_DIVERGENCIA_ALTO').assunto,
      /^\[Crítico\] Divergência \d+,\d{2}% \(limite \d+,\d{2}%\) — Loja Centro — auditoria da loja 17908$/,
    );
    assert.equal(
      renderizar('AUDITORIA_REABERTA').assunto,
      'Atenção: auditoria reaberta — 17908 | Loja Centro',
    );
  });

  it('texto de usuário é escapado no HTML (sem injeção)', () => {
    const { html } = renderizar('AUDITORIA_REABERTA');
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('&lt;script&gt;'));
  });

  it('campo sem dado é omitido, não vira "undefined", "null" ou "—"', () => {
    const ctx = {
      ...CTX,
      auditoria: { ...CTX.auditoria, responsavel: null, hora_inicio_prevista: null, tipo: null },
    };
    const { html, texto } = renderizar('AUDITORIA_PARTICIPANTE_ADICIONADO', ctx);
    assert.ok(!html.includes('Responsável'));
    assert.ok(!html.includes('Horário'));
    assert.ok(!texto.includes('Tipo de auditoria'));
    assert.ok(!/—\s*<\/td>/.test(html));
  });

  it('formatação pt-BR de data/hora', () => {
    const texto = dataHoraBR(new Date('2026-10-01T16:32:00Z'));
    assert.match(texto, /^\d{2}\/\d{2}\/2026 às \d{2}:\d{2}$/);
  });
});

describe('e-mail transacional — contagem cega', () => {
  const PROIBIDOS = [
    'expected_quantity', 'theoretical_stock', 'previous_count', 'esperado', 'contado',
    'quantidade_esperada', 'quantidade_teorica', 'custo', 'financeiro',
  ];

  it('recontagem nunca carrega quantidade, saldo, divergência ou custo — nem para quem vê tudo', () => {
    const ctx = {
      ...CTX,
      apuracao: { ...CTX.apuracao, quantidade_esperada: 12345, custo_unitario: 77.7 },
    };
    for (const restrito of [false, true]) {
      const c = restrito ? podarContexto(ctx) : ctx;
      const { html, texto } = renderizar('AUDITORIA_RECONTAGEM_GERADA', c);
      const tudo = `${html}\n${texto}`.toLowerCase();
      for (const palavra of PROIBIDOS) assert.ok(!tudo.includes(palavra), palavra);
      for (const valor of ['12345', '77,7', '4.321', '8,64', '9.000']) {
        assert.ok(!tudo.includes(valor), `vazou ${valor}`);
      }
    }
  });

  it('divergência crítica para destinatário restrito traz o produto, mas nenhum número', () => {
    const { html, texto } = renderizar('ESTOQUE_DIVERGENCIA_CRITICA', podarContexto(CTX));
    const tudo = `${html}\n${texto}`;
    assert.ok(tudo.includes('SKU-1 — Perfume X'));
    assert.ok(!tudo.includes('esperado 10'));
    assert.ok(!tudo.includes('contado 3'));
    assert.ok(!/R\$/.test(tudo));
    assert.ok(!tudo.includes('Impacto'));
  });

  it('divergência crítica para quem pode ver traz quantidade e impacto', () => {
    const { html } = renderizar('ESTOQUE_DIVERGENCIA_CRITICA', CTX);
    assert.ok(html.includes('esperado 10, contado 3'));
    assert.ok(html.includes('Impacto'));
  });

  it('finalizada e encerramento: resultado consolidado some para destinatário restrito', () => {
    for (const codigo of ['AUDITORIA_FINALIZADA']) {
      const restrito = renderizar(codigo, podarContexto(CTX));
      const tudo = `${restrito.html}\n${restrito.texto}`;
      assert.ok(!/R\$/.test(tudo), codigo);
      assert.ok(!tudo.includes('8,64'), codigo);
      assert.ok(!tudo.includes('Divergências identificadas'), codigo);

      const completo = renderizar(codigo, CTX);
      assert.ok(/R\$/.test(completo.html), codigo);
    }
  });
});

describe('e-mail transacional — anti-spam dos eventos de atraso', () => {
  it('AUDITORIA_AGENDADA_VENCIDA é POLLED (uma janela de repetição, não um e-mail por varredura)', () => {
    assert.equal(definicao('AUDITORIA_AGENDADA_VENCIDA').modo, 'POLLED');
  });
});

describe('e-mail transacional — identidade e resumo', () => {
  it('traz logo, faixa de resumo e rodapé com o sistema de chamados', () => {
    const { html, texto } = renderizar('AUDITORIA_FINALIZADA');
    assert.match(html, /<img src="[^"]+\/assets\/brand\/email\/logo-branca\.png"/);
    assert.ok(html.includes('Acuracidade (unidades)') && html.includes('87,04%'), 'faixa de resumo com a acuracidade em unidades');
    assert.ok(html.includes('17908 — Loja Centro'), 'faixa com código e nome da loja');
    assert.ok(html.includes('https://example.com'));
    assert.ok(texto.includes('https://example.com'));
    assert.ok(!html.includes('Preferências de notificação'), 'preferência pessoal não existe mais');
  });

  it('destinatário restrito recebe assunto e resumo sem número de divergência', () => {
    const restrito = { ...CTX, restrito: true };
    const { assunto, html } = renderizar('AUDITORIA_FINALIZADA', restrito);
    assert.equal(assunto, 'Auditoria da loja 17908 finalizada — Loja Centro');
    assert.ok(!html.includes('Índice de divergência'));
  });
});
