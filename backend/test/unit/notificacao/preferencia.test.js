import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { montarEmail, montarTexto } from '../../../src/services/notificacao/templates/layoutEmail.js';

/**
 * A decisão de canal por preferência pessoal foi substituída pela regra
 * administrativa (`regraService.js`, testado em regraService.test.js e
 * notificacaoRegras.test.js) — decisão do usuário, não reabrir: a regra do
 * admin é absoluta, e a preferência pessoal não controla mais canal externo
 * nenhum. `preferenciaService` agora só oferece leitura ("o que eu recebo") a
 * partir das regras; sem lógica de cascata própria para testar aqui.
 */

describe('layout de e-mail', () => {
  const blocos = {
    intro: 'Foi identificada uma divergência <relevante>.',
    campos: [['Loja', 'Loja Centro'], ['Índice', '8,64%']],
    acao: { texto: 'Abrir auditoria', url: '/auditorias/42' },
    proximosPassos: 'Acesse & confira.',
  };

  it('produz HTML completo, responsivo e com a marca', () => {
    const html = montarEmail({ titulo: 'Divergência', prioridade: 'IMPORTANTE', blocos });
    assert.match(html, /<!doctype html>/i);
    assert.match(html, /max-width:600px/);
    assert.match(html, /#1B2B4B/, 'azul-marinho da empresa');
    assert.match(html, /#0B7A6B/, 'cor de destaque no botão de ação');
    assert.match(html, /Loja Centro/);
    assert.match(html, /Importante/);
  });

  it('escapa tudo que veio de fora — nada de HTML injetado no e-mail', () => {
    const html = montarEmail({ titulo: '<script>x</script>', prioridade: 'ATENCAO', blocos });
    assert.ok(!html.includes('<script>'), 'título com tag não pode virar tag');
    assert.match(html, /&lt;script&gt;/);
    assert.match(html, /&lt;relevante&gt;/);
    assert.match(html, /Acesse &amp; confira/);
  });

  it('rota relativa vira URL absoluta com FRONTEND_URL', () => {
    const html = montarEmail({ titulo: 'x', prioridade: 'ATENCAO', blocos });
    assert.match(html, /href="https?:\/\/[^"]+\/auditorias\/42"/);
  });

  it('a versão em texto tem os mesmos dados, sem tags', () => {
    const texto = montarTexto({ titulo: 'Divergência', blocos });
    assert.match(texto, /Loja: Loja Centro/);
    assert.match(texto, /Índice: 8,64%/);
    assert.match(texto, /Abrir auditoria: https?:\/\//);
    assert.ok(!/<(td|table|a |div|html)/i.test(texto), 'texto puro não carrega markup');
    assert.match(texto, /<relevante>/, 'e não escapa o que é texto do usuário');
  });
});
