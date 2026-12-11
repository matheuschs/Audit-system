import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { definicao } from '../../../src/services/notificacao/catalogoEventos.js';
import { montarEmail, montarTexto } from '../../../src/services/notificacao/templates/layoutEmail.js';
import { podarContexto } from '../../../src/services/notificacao/contextoSeguro.js';

const CTX = Object.freeze({
  auditoria: { id: 42, numero: 'AUD-2026-000042', status: 'FINALIZADA', tipo: 'GERAL', data_prevista: '2026-09-10' },
  loja: { id: 7, codigo: '17908', nome: 'Loja Centro', regional_id: 2 },
  autor: { id: 3, nome: 'Ana Souza' },
  apuracao: { total: 1065, divergentes: 92, indice_divergencia: 8.64, valor_divergencia: 2845.9 },
  relatorio: {
    acuracidade_unidades: 96.4,
    skus: 1065, skus_divergentes: 92, skus_conformes: 973, skus_falta: 61, skus_sobra: 31, skus_criticos: 7,
    unidades_esperadas: 12480, unidades_contadas: 12402, unidades_falta: 214, unidades_sobra: 136,
    valor_falta: 1912.4, valor_sobra: 933.5,
    categorias: [{ categoria: 'Bebidas', skus_divergentes: 28, valor: 1102.3 }],
    maiores: [{ codigo: '7891000100103', descricao: 'Leite integral 1 L', esperado: 240, contado: 198, valor: 189 }],
    execucao: { auditores: ['Ana Souza', 'Carlos Lima'], setores: 14, segundos_ativo: 24000, ajustes: 3 },
  },
});

const evento = definicao('AUDITORIA_FINALIZADA');
const montar = (ctx) => {
  const blocos = evento.emailBlocos(ctx);
  const dados = { titulo: evento.titulo(ctx), prioridade: evento.prioridadePadrao, blocos, saudacao: 'Olá.' };
  return { blocos, html: montarEmail(dados), texto: montarTexto(dados) };
};

describe('e-mail de auditoria finalizada — relatório do resultado', () => {
  it('traz resumo, seções e execução para quem vê divergência', () => {
    const { blocos, html, texto } = montar(CTX);
    assert.deepEqual(blocos.resumo.map(([r]) => r), ['Acuracidade (unidades)', 'SKUs divergentes', 'Impacto financeiro']);
    assert.match(html, /96,40%/);
    assert.match(html, /92 de 1\.065/);
    assert.match(html, /Resultado da contagem/);
    assert.match(html, /Leite integral 1 L/);
    assert.match(html, /−42/, 'diferença do item (198 − 240)');
    assert.match(html, /6h40min/);
    assert.match(texto, /RESULTADO DA CONTAGEM/);
    assert.match(texto, /Bebidas/);
  });

  it('anexa o PDF da auditoria', () => {
    assert.deepEqual(evento.anexoEmail(CTX), { tipo: 'RELATORIO_AUDITORIA', auditoria_id: 42 });
  });

  it('contagem cega: quem não pode ver divergência recebe o e-mail simples, sem números nem anexo', () => {
    const ctx = podarContexto(CTX);
    const { html, texto } = montar(ctx);
    assert.equal(evento.anexoEmail(ctx), null);
    assert.doesNotMatch(html, /Resultado da contagem|Leite integral|96,40|1\.912/);
    assert.doesNotMatch(texto, /Bebidas|Leite integral/);
    assert.match(html, /17908/);
  });

  it('sem o relatório no contexto (auditoria antiga), cai no e-mail simples', () => {
    const { relatorio, ...resto } = CTX;
    const { html } = montar(resto);
    assert.doesNotMatch(html, /Resultado da contagem/);
    assert.equal(evento.anexoEmail(resto), null);
  });
});
