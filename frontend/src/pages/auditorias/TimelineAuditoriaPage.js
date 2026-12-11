import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { icone } from '../../components/ui/icones.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { el, limpar } from '../../utils/dom.js';
import { data as formatarData } from '../../utils/format.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import { timelineAuditoria, filtrarEventos } from '../../components/encerramento/TimelineAuditoria.js';

/**
 * Timeline e replay da auditoria (Fase 9, seções 11 e 12; redesenhada na T35).
 *
 * Cada linha é um evento REAL já gravado pelo sistema (leitura, pausa,
 * aprovação, transição de fase) — nada aqui é reconstruído ou simulado.
 * "Replay" (seção 12) não tenta reproduzir cada clique da interface, só a
 * linha do tempo operacional: por isso navegar pelos eventos é apenas
 * destacar um item de cada vez nesta mesma lista, não uma animação da tela
 * de contagem.
 *
 * O acesso segue a mesma regra de "Ver divergências" (RN-07): só quem já
 * pode ler o resultado apurado, nunca o próprio auditor durante a contagem
 * cega — a rota (`GET /auditorias/:id/jornada/timeline`) recusa antes disso.
 *
 * A lista completa e os filtros (por tipo de evento e por área) são o mesmo
 * componente validado no mockup (`/mockups/timeline`) — só os dados deixam
 * de ser simulados.
 */

const HORA = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export default class TimelineAuditoriaPage extends PaginaAutenticada {
  #corpo = null;
  #eventos = [];
  #indiceAtual = 0;
  #filtro = { tipo: null, area: null };

  get titulo() {
    return 'Timeline da Auditoria';
  }

  get subtitulo() {
    return 'Sequência cronológica de eventos reais — replay da jornada, seções 11 e 12.';
  }

  /** Voltar em destaque (azul cheio): a Timeline é uma tela de consulta, e a saída precisa ser óbvia. */
  get acoes() {
    return [
      el('a', {
        class: 'btn btn--primario',
        href: `/auditorias/${this.props.params.id}`,
        'data-rota': '',
      }, [icone('voltar', { tamanho: 18 }), 'Voltar à auditoria']),
    ];
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha fa-pagina' }, [
      el('section', { class: 'cartao' }, [blocoSkeleton({ altura: '4rem' })]),
      el('section', { class: 'cartao' }, [blocoSkeleton({ altura: '20rem' })]),
    ]);
    return this.#corpo;
  }

  async aoMontar() {
    try {
      const resposta = await auditorias.timeline(this.props.params.id);
      this.#eventos = resposta.eventos;
      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(
        el('section', { class: 'cartao' }, [
          el('p', { class: 'login__erro', role: 'alert' },
            mensagemDoErro(erro, 'Não foi possível carregar a timeline desta auditoria.')),
        ]),
      );
    }
  }

  #renderizar() {
    limpar(this.#corpo);

    if (!this.#eventos.length) {
      this.#corpo.append(el('section', { class: 'cartao' }, [
        el('h2', { class: 'cartao__titulo' }, 'Sem eventos registrados'),
        el('div', { class: 'estado-vazio-cartao' }, [
          icone('vazio', { tamanho: 32, classe: 'estado-vazio-cartao__icone' }),
          el('p', {}, 'Esta auditoria ainda não tem eventos de contagem ou tratativa registrados.'),
        ]),
      ]));
      return;
    }

    this.#corpo.append(this.#renderReplay(), this.#renderLista());
  }

  // --- 1. replay: um evento por vez, com navegação --------------------------------

  #renderReplay() {
    const container = el('section', { class: 'cartao' });
    this.#pintarReplay(container);
    return container;
  }

  #pintarReplay(container) {
    const evento = this.#eventos[this.#indiceAtual];

    container.replaceChildren(
      el('div', { class: 'cartao__cabecalho' }, [
        el('h2', { class: 'cartao__titulo' }, 'Replay'),
        el('span', { class: 'campo-dica' },
          `Evento ${this.#indiceAtual + 1} de ${this.#eventos.length}`),
      ]),
      el('div', { class: 'insight insight--neutro' }, [
        icone('historico', { tamanho: 20, classe: 'insight__icone' }),
        el('div', {}, [
          el('p', {}, [
            el('strong', {}, HORA.format(new Date(evento.instante))),
            ` · ${formatarData(evento.instante)} · `,
            evento.usuario_nome ?? 'Sistema',
          ]),
          el('p', {}, evento.rotulo),
          evento.relogio_ajustado
            ? el('p', { class: 'campo-dica' },
              'Relógio do dispositivo fora do esperado — horário ajustado para o do servidor.')
            : null,
        ]),
      ]),
      el('div', { class: 'barra-acoes', style: { marginTop: 'var(--e-4)' } }, [
        el('button', {
          class: 'btn btn--secundario btn--pequeno', type: 'button',
          disabled: this.#indiceAtual === 0,
          onclick: () => this.#irPara(this.#indiceAtual - 1),
        }, [icone('voltar', { tamanho: 16 }), ' Anterior']),
        el('button', {
          class: 'btn btn--secundario btn--pequeno', type: 'button',
          disabled: this.#indiceAtual === this.#eventos.length - 1,
          onclick: () => this.#irPara(this.#indiceAtual + 1),
        }, ['Próximo ', icone('avancar', { tamanho: 16 })]),
      ]),
    );
  }

  #irPara(indice) {
    this.#indiceAtual = Math.max(0, Math.min(this.#eventos.length - 1, indice));
    this.#pintarReplay(this.#corpo.querySelector('.cartao'));
    this.#atualizarLista();
  }

  // --- 2. a lista completa, filtrável -----------------------------------------------

  #renderLista() {
    const container = el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, `Todos os eventos (${this.#eventos.length})`),
    ]);
    this.#pintarLista(container);
    return container;
  }

  #pintarLista(container) {
    const anterior = container.querySelector('.pilha');
    const corpo = timelineAuditoria({
      eventos: this.#eventos,
      eventosFiltrados: filtrarEventos(this.#eventos, this.#filtro),
      filtro: this.#filtro,
      indiceAtual: this.#indiceAtual,
      aoFiltrar: (novo) => { this.#filtro = novo; this.#atualizarLista(); },
      aoSelecionar: (indice) => this.#irPara(indice),
    });
    if (anterior) anterior.replaceWith(corpo);
    else container.append(corpo);
  }

  #atualizarLista() {
    const container = [...this.#corpo.querySelectorAll('.cartao')].at(-1);
    if (container) this.#pintarLista(container);
  }
}
