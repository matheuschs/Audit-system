import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import catalogo, {
  CANAIS_POR_PRIORIDADE, CANAL, CATEGORIA, EVENTOS, EVENTOS_POLLED, MODO, ORIGEM, PRIORIDADE,
  canaisDe, definicao, existe,
} from '../../../src/services/notificacao/catalogoEventos.js';

/**
 * O catálogo é dado, e dado se confere: cada evento precisa ser completo e
 * consistente, e os templates precisam renderizar com um contexto vazio sem
 * explodir — porque é assim que um bug de template apareceria em produção: no
 * meio de uma transação de negócio, com um contexto que alguém montou pela
 * metade.
 */

const CATEGORIAS = Object.values(CATEGORIA);
const PRIORIDADES = Object.values(PRIORIDADE);
const ORIGENS = Object.values(ORIGEM);

/** Um contexto plausível, para os templates terem o que escrever. */
const CONTEXTO = {
  auditoria: { id: 42, numero: 'AUD-2026-000042', status: 'EM_CONTAGEM', data_prevista: '2026-09-10' },
  loja: { id: 7, codigo: '17908', nome: 'Loja Centro', regional_id: 2 },
  autor: { id: 1, nome: 'Maria Gestora' },
  motivo: 'Motivo suficientemente longo para os testes.',
  dias: 3,
  apuracao: { total: 428, divergentes: 37, indice_divergencia: 8.64, valor_divergencia: 12345.67 },
  criticos: { itens: 2, valor: 9000, exemplos: [] },
  recontagem: { numero: 2, itens: 37 },
  pendencias: { itens: 12 },
  limite: 5,
  participante: { nome: 'João Silva', papel: 'AUDITOR' },
  participanteUsuarioId: 9,
  autorId: 1,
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
  setor: { id: 3, nome: 'Setor 03' },
  etapa: 'GESTOR',
  dataAnterior: '2026-09-01',
};

describe('catálogo de eventos — integridade', () => {
  // 47 até 18/11/2026; 9 de justificativa/aprovação saíram com o fluxo.
  it('tem os 38 eventos do catálogo, com códigos únicos', () => {
    assert.equal(EVENTOS.length, 38);
    const codigos = new Set(EVENTOS.map((e) => e.codigo));
    assert.equal(codigos.size, EVENTOS.length, 'código repetido no catálogo');
  });

  it('todo evento declara categoria, prioridade e modo válidos', () => {
    for (const e of EVENTOS) {
      assert.ok(CATEGORIAS.includes(e.categoria), `${e.codigo}: categoria ${e.categoria}`);
      assert.ok(PRIORIDADES.includes(e.prioridadePadrao), `${e.codigo}: prioridade ${e.prioridadePadrao}`);
      assert.ok(Object.values(MODO).includes(e.modo), `${e.codigo}: modo ${e.modo}`);
      assert.equal(typeof e.obrigatorio, 'boolean', `${e.codigo}: obrigatorio`);
      assert.ok(e.descricao?.length > 10, `${e.codigo}: descrição curta demais`);
    }
  });

  it('o código começa com a categoria — quem lê o código sabe de onde veio', () => {
    for (const e of EVENTOS) {
      assert.ok(e.codigo.startsWith(`${e.categoria}_`), `${e.codigo} não começa com ${e.categoria}_`);
    }
  });

  it('todo evento tem ao menos um destinatário, e só de origens conhecidas', () => {
    for (const e of EVENTOS) {
      assert.ok(e.destinatarios.length >= 1, `${e.codigo}: sem destinatário`);
      for (const regra of e.destinatarios) {
        assert.ok(ORIGENS.includes(regra.origem), `${e.codigo}: origem ${regra.origem}`);
        if (regra.origem === ORIGEM.PARTICIPANTES) assert.ok(regra.papeis.length, `${e.codigo}: papéis`);
        if (regra.origem === ORIGEM.USUARIO_DO_CONTEXTO) assert.ok(regra.campo, `${e.codigo}: campo`);
      }
    }
  });

  it('eventos POLLED declaram como se detectam; SYNC não', () => {
    assert.equal(EVENTOS_POLLED.length, 3); // sem APROVACAO_PENDENTE e JUSTIFICATIVA_PENDENTE (18/11/2026)
    for (const e of EVENTOS) {
      if (e.modo === MODO.POLLED) {
        assert.ok(e.deteccao?.chaveDias, `${e.codigo}: chaveDias`);
        assert.ok(e.deteccao?.tipo, `${e.codigo}: tipo de detecção`);
      } else {
        assert.equal(e.deteccao, undefined, `${e.codigo}: SYNC com deteccao`);
      }
    }
  });

  it('todo evento CRITICA é obrigatório — ninguém silencia um alerta crítico', () => {
    for (const e of EVENTOS.filter((x) => x.prioridadePadrao === PRIORIDADE.CRITICA)) {
      assert.equal(e.obrigatorio, true, `${e.codigo} é crítico mas não obrigatório`);
    }
  });

  it('as regras de prazo da Fase 8 que sobraram continuam existindo, com prefixo de categoria', () => {
    for (const legado of ['AGENDADA_VENCIDA', 'CONTAGEM_PARADA']) {
      assert.ok(existe(`AUDITORIA_${legado}`), `AUDITORIA_${legado} sumiu do catálogo`);
    }
  });

  it('os eventos de justificativa e aprovação saíram do catálogo (18/11/2026)', () => {
    for (const codigo of ['AUDITORIA_JUSTIFICATIVA_REGISTRADA', 'AUDITORIA_APROVACAO_PENDENTE', 'AUDITORIA_DEVOLVIDA']) {
      assert.equal(existe(codigo), false, codigo);
    }
  });
});

describe('catálogo de eventos — templates', () => {
  it('todo template renderiza com contexto completo e produz texto não vazio', () => {
    for (const e of EVENTOS) {
      assert.ok(e.titulo(CONTEXTO).length > 3, `${e.codigo}: título`);
      assert.ok(e.resumo(CONTEXTO).length > 3, `${e.codigo}: resumo`);
      assert.ok(e.whatsapp(CONTEXTO).length > 3, `${e.codigo}: whatsapp`);
      assert.ok(e.emailAssunto(CONTEXTO).length > 3, `${e.codigo}: assunto`);
      assert.ok(typeof e.emailBlocos(CONTEXTO).intro === 'string', `${e.codigo}: intro do e-mail`);
      assert.ok(typeof e.url(CONTEXTO) === 'string', `${e.codigo}: url`);
      assert.ok(e.entidade(CONTEXTO)?.tipo, `${e.codigo}: entidade`);
    }
  });

  it('todo template sobrevive a um contexto VAZIO — um hook mal montado não derruba a transação', () => {
    for (const e of EVENTOS) {
      assert.doesNotThrow(() => {
        e.titulo({}); e.resumo({}); e.whatsapp({}); e.emailAssunto({}); e.emailBlocos({});
        e.url({}); e.entidade({});
      }, `${e.codigo} lançou com contexto vazio`);
    }
  });

  it('WhatsApp é curto: nenhuma mensagem passa de 400 caracteres', () => {
    for (const e of EVENTOS) {
      const texto = e.whatsapp(CONTEXTO);
      assert.ok(texto.length <= 400, `${e.codigo}: WhatsApp com ${texto.length} caracteres`);
    }
  });

  it('eventos de auditoria apontam para a própria auditoria', () => {
    for (const e of EVENTOS.filter((x) => x.categoria === CATEGORIA.AUDITORIA)) {
      assert.match(e.url(CONTEXTO), /^\/auditorias\/42/, `${e.codigo}: url`);
      assert.deepEqual(e.entidade(CONTEXTO), { tipo: 'auditoria', id: 42 });
    }
  });

  it('o exemplo do pedido: divergência de estoque cita loja, índice e número da auditoria', () => {
    const e = definicao('ESTOQUE_DIVERGENCIA_RELEVANTE');
    const zap = e.whatsapp(CONTEXTO);
    assert.match(zap, /Loja Centro/);
    assert.match(zap, /8,64%/);
    assert.match(zap, /loja 17908/);
    const campos = Object.fromEntries(e.emailBlocos(CONTEXTO).campos);
    assert.equal(campos['Produtos analisados'], '428');
    assert.equal(campos['Produtos com divergência'], '37');
    assert.equal(campos['Índice de divergência'], '8,64%');
  });
});

describe('prioridade → canais', () => {
  it('CENTRAL está em toda prioridade, sempre', () => {
    for (const p of PRIORIDADES) {
      assert.ok(CANAIS_POR_PRIORIDADE[p].sempre.includes(CANAL.CENTRAL), p);
    }
  });

  it('WhatsApp só a partir de IMPORTANTE — evento simples não vira mensagem no celular', () => {
    assert.ok(!CANAIS_POR_PRIORIDADE.INFORMATIVA.sempre.includes(CANAL.WHATSAPP));
    assert.ok(!CANAIS_POR_PRIORIDADE.ATENCAO.sempre.includes(CANAL.WHATSAPP));
    assert.ok(CANAIS_POR_PRIORIDADE.IMPORTANTE.sempre.includes(CANAL.WHATSAPP));
    assert.ok(CANAIS_POR_PRIORIDADE.CRITICA.sempre.includes(CANAL.WHATSAPP));
  });

  it('INFORMATIVA não manda e-mail por padrão, mas deixa a porta aberta', () => {
    const { sempre, opcionais } = CANAIS_POR_PRIORIDADE.INFORMATIVA;
    assert.ok(!sempre.includes(CANAL.EMAIL));
    assert.ok(opcionais.includes(CANAL.EMAIL));
  });

  it('canaisDe() resolve pela prioridade do evento', () => {
    assert.deepEqual(canaisDe(definicao('AUDITORIA_CRIADA')), CANAIS_POR_PRIORIDADE.INFORMATIVA);
    assert.deepEqual(canaisDe(definicao('AUDITORIA_REABERTA')), CANAIS_POR_PRIORIDADE.CRITICA);
  });
});

describe('definicao()', () => {
  it('lança para código desconhecido — bug de chamada não vira silêncio', () => {
    assert.throws(() => definicao('NAO_EXISTE'), /desconhecido/);
    assert.equal(existe('NAO_EXISTE'), false);
  });

  it('o objeto default expõe o mesmo que os exports nomeados', () => {
    assert.equal(catalogo.EVENTOS, EVENTOS);
    assert.equal(catalogo.definicao, definicao);
  });
});

describe('Admin como destinatário de auditoria agendada e finalizada (02/12/2026)', () => {
  // As regras da tela só liberam canais para quem o catálogo já lista como destinatário.
  // Sem o Admin na lista, "Admin recebe e-mail" nunca produzia nenhum envio.
  for (const codigo of ['AUDITORIA_AGENDADA', 'AUDITORIA_FINALIZADA']) {
    it(`${codigo} inclui o perfil ADMIN entre os destinatários`, () => {
      const evento = EVENTOS.find((e) => e.codigo === codigo);
      assert.ok(evento.destinatarios.some((r) => r.perfil === 'ADMIN'), codigo);
    });
  }
});
