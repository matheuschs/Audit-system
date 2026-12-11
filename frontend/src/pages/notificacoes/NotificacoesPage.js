import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { el, anexar, limpar } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { relativo } from '../../utils/format.js';
import toast from '../../components/ui/Toast.js';
import { mensagemDoErro } from '../../services/erros.js';
import notificacaoApi from '../../services/api/notificacaoApi.js';
import { notificarMudanca } from '../../services/notificacoesBus.js';
import {
  ABAS, CONTADOR_DA_ABA, ICONE_CATEGORIA, ROTULO_PRIORIDADE, COR_PRIORIDADE,
} from '../../components/notificacoes/comuns.js';

/**
 * Central de notificações — a lista completa, por trás do "Ver todas" do sino.
 *
 * Mesmo padrão de tela das demais páginas com filtro (`CentralPage`,
 * Prioridades): esqueleto no primeiro render, filtro em pill-chip (não um
 * tablist ARIA — nenhuma tela do projeto usa um), erro com retentativa.
 *
 * As abas não são sete listas diferentes: são sete RECORTES da mesma consulta
 * (`aba` no querystring), e os contadores vêm todos juntos de
 * `GET /notificacoes/contador` — a mesma chamada que o sino usa, para os dois
 * lugares nunca mostrarem números que se contradizem.
 */
export default class NotificacoesPage extends PaginaAutenticada {
  #corpo = null;
  #aba = 'NAO_LIDAS';
  #contadores = null;
  #itens = [];
  #offset = 0;
  #temMais = false;
  #carregandoMais = false;

  get titulo() {
    return 'Notificações';
  }

  get subtitulo() {
    return 'Os avisos endereçados a você — auditorias, estoque, usuários e sistema.';
  }

  get acoes() {
    return [
      el('button', {
        class: 'btn btn--secundario', type: 'button',
        onclick: (evento) => this.#marcarTodasLidas(evento.currentTarget),
      }, 'Marcar todas como lidas'),
    ];
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha notificacoes-pagina' }, this.#renderSkeleton());
    return this.#corpo;
  }

  #renderSkeleton() {
    return el('div', { class: 'pilha', 'aria-busy': 'true' }, [
      el('div', { class: 'notificacoes-abas' },
        Array.from({ length: 4 }, () => blocoSkeleton({ altura: '2.25rem', largura: '7rem' }))),
      el('div', { class: 'cartao' }, [
        blocoSkeleton({ altura: '3.5rem' }),
        blocoSkeleton({ altura: '3.5rem' }),
        blocoSkeleton({ altura: '3.5rem' }),
      ]),
    ]);
  }

  async aoMontar() {
    // Uma aba pode chegar por querystring (o sino ainda não linka assim, mas
    // uma URL compartilhada — "olha as críticas" — pode).
    const abaInicial = ABAS.find((a) => a.chave === this.props.query?.aba)?.chave;
    if (abaInicial) this.#aba = abaInicial;
    await this.#carregar();
  }

  async #carregar() {
    this.#offset = 0;
    try {
      const [contadores, pagina] = await Promise.all([
        notificacaoApi.contador(),
        notificacaoApi.listar({ aba: this.#aba, limite: 20, offset: 0 }),
      ]);
      this.#contadores = contadores;
      this.#itens = pagina.data;
      this.#temMais = pagina.data.length < pagina.total;
      this.#offset = pagina.data.length;
      this.#renderizar();
    } catch (erro) {
      this.#renderErro(erro);
    }
  }

  async #carregarMais() {
    if (this.#carregandoMais || !this.#temMais) return;
    this.#carregandoMais = true;
    try {
      const pagina = await notificacaoApi.listar({
        aba: this.#aba, limite: 20, offset: this.#offset,
      });
      this.#itens = [...this.#itens, ...pagina.data];
      this.#offset += pagina.data.length;
      this.#temMais = this.#itens.length < pagina.total;
      this.#renderizar();
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível carregar mais notificações.'));
    } finally {
      this.#carregandoMais = false;
    }
  }

  #renderErro(erro) {
    limpar(this.#corpo);
    anexar(this.#corpo, [
      el('section', { class: 'cartao central-erro' }, [
        icone('alerta', { tamanho: 32, classe: 'central-erro__icone' }),
        el('div', {}, [
          el('h2', { class: 'cartao__titulo' }, 'Não foi possível carregar as notificações'),
          el('p', { class: 'texto-suave' },
            mensagemDoErro(erro, 'Tente novamente em alguns instantes.')),
        ]),
        el('button', {
          class: 'btn btn--primario', type: 'button', onclick: () => this.#carregar(),
        }, 'Tentar novamente'),
      ]),
    ]);
  }

  #trocarAba(chave) {
    if (chave === this.#aba) return;
    this.#aba = chave;
    history.replaceState({}, '', `/notificacoes?aba=${chave}`);
    limpar(this.#corpo);
    anexar(this.#corpo, this.#renderSkeleton());
    this.#carregar();
  }

  #renderAbas() {
    return el('div', { class: 'notificacoes-abas', role: 'group', 'aria-label': 'Filtrar notificações' },
      ABAS.map((aba) => {
        const contador = this.#contadores?.[CONTADOR_DA_ABA[aba.chave]] ?? 0;
        return el('button', {
          class: 'selo-filtro',
          type: 'button',
          'aria-pressed': String(aba.chave === this.#aba),
          onclick: () => this.#trocarAba(aba.chave),
        }, [
          el('span', {}, aba.rotulo),
          contador > 0 ? el('strong', {}, String(contador)) : null,
        ]);
      }));
  }

  async #marcarLida(item, cartao) {
    if (item.lida) return;
    try {
      await notificacaoApi.marcarLida(item.id);
      notificarMudanca();
      item.lida = true;
      cartao.classList.remove('notificacao-item--nao-lida');
      cartao.querySelector('.notificacao-item__ponto')?.remove();
      // Os contadores de abas dependem de leitura; a forma barata de
      // mantê-los corretos sem outra viagem ao servidor é decrementar na hora.
      if (this.#contadores) {
        this.#contadores.nao_lidas = Math.max(0, (this.#contadores.nao_lidas ?? 1) - 1);
        this.#contadores.lidas = (this.#contadores.lidas ?? 0) + 1;
      }
    } catch {
      // Falha em marcar como lida não deve impedir a navegação para a
      // entidade — o clique continua levando para onde a pessoa queria ir.
    }
  }

  async #marcarTodasLidas(botao) {
    botao.disabled = true;
    try {
      await notificacaoApi.marcarTodasLidas();
      notificarMudanca();
      toast.sucesso('Todas as notificações foram marcadas como lidas.');
      await this.#carregar();
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível marcar as notificações como lidas.'));
    } finally {
      botao.disabled = false;
    }
  }

  #abrir(item, cartao) {
    this.#marcarLida(item, cartao);
    if (item.url) this.props.router.navegar(item.url);
  }

  #renderItem(item) {
    const cartao = el('button', {
      class: [
        'notificacao-item',
        item.lida ? null : 'notificacao-item--nao-lida',
      ].filter(Boolean).join(' '),
      type: 'button',
    }, [
      el('span', { class: `notificacao-item__icone notificacao-item__icone--${COR_PRIORIDADE[item.prioridade]}` }, [
        icone(ICONE_CATEGORIA[item.categoria] ?? 'notificacao', { tamanho: 20 }),
      ]),
      el('span', { class: 'notificacao-item__corpo' }, [
        el('span', { class: 'notificacao-item__topo' }, [
          el('strong', {}, item.titulo),
          el('span', { class: `selo selo--${COR_PRIORIDADE[item.prioridade]}` },
            ROTULO_PRIORIDADE[item.prioridade]),
        ]),
        el('span', { class: 'notificacao-item__resumo' }, item.resumo),
        el('span', { class: 'notificacao-item__quando' }, relativo(item.created_at)),
      ]),
      item.lida ? null : el('span', { class: 'notificacao-item__ponto', 'aria-hidden': 'true' }),
    ]);
    cartao.onclick = () => this.#abrir(item, cartao);
    return cartao;
  }

  #renderizar() {
    limpar(this.#corpo);

    const lista = this.#itens.length
      ? el('div', { class: 'notificacoes-lista' }, this.#itens.map((item) => this.#renderItem(item)))
      : el('div', { class: 'cartao notificacoes-vazio' }, [
          icone('vazio', { tamanho: 32, classe: 'estado-vazio-cartao__icone' }),
          el('p', {}, this.#mensagemVazia()),
        ]);

    anexar(this.#corpo, [
      this.#renderAbas(),
      lista,
      this.#temMais
        ? el('button', {
            class: 'btn btn--secundario btn--bloco', type: 'button',
            onclick: (e) => this.#clicarCarregarMais(e.currentTarget),
          }, 'Carregar mais')
        : null,
    ]);
  }

  async #clicarCarregarMais(botao) {
    botao.disabled = true;
    botao.textContent = 'Carregando…';
    await this.#carregarMais();
    // O próprio #renderizar() substitui o botão; nada a restaurar se ele
    // ainda existir (última página, por exemplo, ele simplesmente some).
  }

  #mensagemVazia() {
    const rotulos = {
      NAO_LIDAS: 'Você não tem notificações não lidas.',
      LIDAS: 'Nenhuma notificação lida ainda.',
      TODAS: 'Nenhuma notificação por aqui ainda.',
      CRITICAS: 'Nenhuma notificação crítica.',
      AUDITORIAS: 'Nenhuma notificação de auditoria.',
      ESTOQUE: 'Nenhuma notificação de estoque.',
      USUARIOS: 'Nenhuma notificação de usuários.',
      SISTEMA: 'Nenhuma notificação de sistema.',
    };
    return rotulos[this.#aba] ?? 'Nada por aqui.';
  }
}
