import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { podarContexto, podeVerDivergencia } from '../../../src/services/notificacao/contextoSeguro.js';
import { EVENTOS } from '../../../src/services/notificacao/catalogoEventos.js';

/**
 * Contagem cega aplicada ao CONTEÚDO das notificações (seções 12, 46 e 92 do
 * pedido). É o teste mais crítico desta entrega: garante que nenhum evento do
 * catálogo, ao ser renderizado em modo restrito, vaza saldo esperado,
 * divergência, custo, valor ou contagem anterior — nem no push, nem no
 * e-mail, nem no WhatsApp, nem em dados_evento.
 */

/** Contexto "máximo": todo campo sensível que qualquer template do catálogo
 * poderia usar, com valores sentinela fáceis de reconhecer se vazarem. */
const CONTEXTO_SENSIVEL = Object.freeze({
  auditoria: { id: 42, numero: 'AUD-2026-000042', status: 'EM_CONTAGEM', data_prevista: '2026-09-10' },
  loja: { id: 7, codigo: '17908', nome: 'Loja Centro', regional_id: 2 },
  autor: { id: 1, nome: 'Maria Gestora' },
  motivo: 'Motivo suficientemente longo para os testes de restrição.',
  dias: 3,
  apuracao: {
    total: 428, divergentes: 37, indice_divergencia: 8.64,
    valor_divergencia: 999999.99, quantidade_esperada: 12345, quantidade_teorica: 12345,
    quantidade_contagem_1: 100, divergencia_quantidade: 50, custo_unitario: 77.7,
  },
  criticos: { itens: 2, valor: 9000, exemplos: [{ quantidade_esperada: 10, custo: 5 }] },
  recontagem: { numero: 2, itens: 37 },
  pendencias: { itens: 12 },
  limite: 5,
  participante: { nome: 'João Silva', papel: 'AUDITOR' },
  participanteUsuarioId: 9,
  autorId: 1,
  setor: { id: 3, nome: 'Setor 03' },
  etapa: 'GESTOR',
  dataAnterior: '2026-09-01',
  importacao: {
    id: 3, arquivo: 'saldo.xlsx', total_linhas: 500, linhas_validas: 480,
    linhas_aviso: 5, total_erros: 20, produtos_desconhecidos: 4,
  },
  usuario: { id: 9, nome: 'João Silva', email: 'joao@exemplo.local' },
  vinculo: { acao: 'CONCEDIDO', perfil: 'AUDITOR', escopo: 'LOJA' },
  integracao: { nome: 'ERP', operacao: 'saldo', mensagem: 'timeout' },
  falha: { mensagem: 'arquivo corrompido' },
  envio: { id: 5, canal: 'EMAIL', destinatario: 'x@y', tentativas: 5, mensagem_erro: '502' },
  erro: { operacao: 'apuração', mensagem: 'falha grave', referencia: 'log#1' },
  dados: {
    quantidade_esperada: 12345, custo: 999, divergencia_quantidade: 50,
    valor_total_custo: 1000, quantidade_contagem_1: 77,
  },
});

/** Valores sentinela que NUNCA podem aparecer em texto renderizado em modo restrito. */
const VALORES_PROIBIDOS = ['999999.99', '999999,99', '12345', '77.7', '77,70'];

describe('contextoSeguro — poda', () => {
  it('remove chaves proibidas por nome exato e por prefixo, recursivamente', () => {
    const podado = podarContexto(CONTEXTO_SENSIVEL);
    assert.equal(podado.apuracao.quantidade_esperada, undefined);
    assert.equal(podado.apuracao.quantidade_teorica, undefined);
    assert.equal(podado.apuracao.custo_unitario, undefined);
    assert.equal(podado.apuracao.divergencia_quantidade, undefined);
    assert.equal(podado.apuracao.quantidade_contagem_1, undefined);
    assert.equal(podado.criticos.exemplos[0].quantidade_esperada, undefined);
    assert.equal(podado.criticos.exemplos[0].custo, undefined);
    assert.equal(podado.dados.quantidade_esperada, undefined);
    assert.equal(podado.dados.custo, undefined);
  });

  it('preserva campos não sensíveis intactos (loja, auditoria, autor...)', () => {
    const podado = podarContexto(CONTEXTO_SENSIVEL);
    assert.equal(podado.loja.nome, 'Loja Centro');
    assert.equal(podado.auditoria.numero, 'AUD-2026-000042');
    assert.equal(podado.autor.nome, 'Maria Gestora');
    assert.equal(podado.apuracao.total, 428); // não é proibido: não vaza saldo/valor
  });

  it('marca restrito: true, para os templates trocarem o texto por versão neutra', () => {
    assert.equal(podarContexto(CONTEXTO_SENSIVEL).restrito, true);
  });

  it('não lança com contexto vazio ou com arrays/ciclos', () => {
    assert.doesNotThrow(() => podarContexto({}));
    const comCiclo = { a: 1 };
    comCiclo.self = comCiclo;
    assert.doesNotThrow(() => podarContexto(comCiclo));
  });
});

describe('contextoSeguro — podeVerDivergencia', () => {
  it('AUDITOR vê (tem auditoria.recalcular desde 23/11/2026, RN-58: conduz a auditoria como o gestor)', () => {
    assert.equal(podeVerDivergencia({ perfis: ['AUDITOR'] }), true);
    assert.equal(podeVerDivergencia({ permissoes: ['auditoria.listar'] }), false); // sem a permissão, não vê
  });

  it('GESTOR_LOJA não vê', () => {
    assert.equal(podeVerDivergencia({ perfis: ['GESTOR_LOJA'] }), false);
  });

  it('ADMIN e GESTOR_AUDITORIA veem', () => {
    assert.equal(podeVerDivergencia({ perfis: ['ADMIN'] }), true);
    assert.equal(podeVerDivergencia({ perfis: ['GESTOR_AUDITORIA'] }), true);
  });

  it('DIRETORIA não vê (só leitura de indicadores, não de análise)', () => {
    assert.equal(podeVerDivergencia({ perfis: ['DIRETORIA'] }), false);
  });

  it('múltiplos perfis: basta um deles dar visibilidade', () => {
    assert.equal(podeVerDivergencia({ perfis: ['AUDITOR', 'ADMIN'] }), true);
  });

  it('sem perfis nem permissões, o lado seguro é negar', () => {
    assert.equal(podeVerDivergencia({}), false);
    assert.equal(podeVerDivergencia(), false);
  });

  it('lista de permissões explícita tem prioridade sobre perfis', () => {
    assert.equal(
      podeVerDivergencia({ perfis: ['AUDITOR'], permissoes: ['auditoria.recalcular'] }),
      true,
    );
  });
});

describe('contextoSeguro — nenhum evento do catálogo vaza dado sensível em modo restrito', () => {
  it('push, e-mail (assunto+html+texto) e WhatsApp nunca contêm valores sentinela', () => {
    const restrito = podarContexto(CONTEXTO_SENSIVEL);

    for (const evento of EVENTOS) {
      const textos = [
        evento.titulo(restrito),
        evento.resumo(restrito),
        evento.whatsapp?.(restrito) ?? '',
        evento.emailAssunto?.(restrito) ?? '',
        JSON.stringify(evento.emailBlocos?.(restrito) ?? {}),
      ].join('\n');

      for (const proibido of VALORES_PROIBIDOS) {
        assert.ok(
          !textos.includes(proibido),
          `${evento.codigo}: vazou valor sensível "${proibido}" em modo restrito`,
        );
      }
    }
  });

  it('dados_evento também é podado antes de gravar na notificação', () => {
    const restrito = podarContexto(CONTEXTO_SENSIVEL);
    assert.equal(restrito.dados.quantidade_esperada, undefined);
    assert.equal(restrito.dados.custo, undefined);
    assert.equal(restrito.dados.divergencia_quantidade, undefined);
    assert.equal(restrito.dados.quantidade_contagem_1, undefined);
  });
});
