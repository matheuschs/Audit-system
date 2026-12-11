import Component from '../../core/Component.js';
import { el } from '../../utils/dom.js';
import appStore from '../../core/store.js';
import sessao from '../../services/sessao.js';
import authApi from '../../services/api/authApi.js';
import push from '../../services/push.js';
import toast from '../ui/Toast.js';
import Logo from '../ui/Logo.js';
import { icone } from '../ui/icones.js';
import { mensagemDoErro } from '../../services/erros.js';
import { rotaInicial } from '../../services/inicio.js';
import { montarSinoNotificacoes } from '../notificacoes/SinoNotificacoes.js';
import centralApi from '../../services/api/centralApi.js';
import { montarNavegacao, itemAtivo } from './navegacao.js';

/**
 * Layout das páginas autenticadas.
 *
 * Páginas internas estendem `PaginaAutenticada` e implementam
 * `renderConteudo()`. O cabeçalho, a navegação e o indicador de conexão ficam
 * aqui, em um lugar só.
 *
 * Os itens de navegação são filtrados por permissão — não adianta mostrar um
 * link que vai devolver 403. A checagem no cliente é conveniência de interface;
 * a decisão real continua no servidor.
 */

/**
 * Contador do item "Prioridades de hoje".
 *
 * Fica no módulo, não na instância: cada navegação monta uma página nova (e
 * um shell novo), e buscar `/central/prioridades` a cada clique de menu
 * recalcularia a fila inteira no servidor sem necessidade. 60s de validade —
 * a fila é "a verdade de agora", mas não muda a cada segundo. Falha é
 * silenciosa: badge é conveniência, nunca motivo de erro na tela.
 */
const CONTADOR_VALIDADE_MS = 60_000;
const contadorPrioridades = { valor: null, em: 0, pendente: null };

function carregarContadorPrioridades() {
  const fresco = Date.now() - contadorPrioridades.em < CONTADOR_VALIDADE_MS;
  if (fresco) return Promise.resolve(contadorPrioridades.valor);
  if (!contadorPrioridades.pendente) {
    contadorPrioridades.pendente = centralApi.prioridades()
      .then((d) => {
        contadorPrioridades.valor = Number(d?.resumo?.total) || 0;
        contadorPrioridades.em = Date.now();
        return contadorPrioridades.valor;
      })
      .catch(() => null)
      .finally(() => { contadorPrioridades.pendente = null; });
  }
  return contadorPrioridades.pendente;
}

const reduzirMovimento = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class PaginaAutenticada extends Component {
  /** @abstract @returns {HTMLElement} */
  renderConteudo() {
    throw new Error(`${this.constructor.name} precisa implementar renderConteudo()`);
  }

  /** Título exibido no topo do conteúdo. */
  get titulo() {
    return '';
  }

  get subtitulo() {
    return null;
  }

  /** Ações do cabeçalho da página (botões à direita do título). */
  get acoes() {
    return [];
  }

  render() {
    const indicadorConexao = el('span', { class: 'conexao', hidden: appStore.get('online') }, [
      el('span', { class: 'conexao__ponto' }),
      'Sem conexão',
    ]);

    this.aoDestruir(
      appStore.observar('online', (online) => {
        indicadorConexao.hidden = online;
      }),
    );

    const nav = this.#navegacao();

    // Hambúrguer só aparece abaixo de 1024px (CSS): ali a barra lateral vira
    // drawer sobre o conteúdo, em vez da antiga barra inferior rolável.
    const botaoMenu = el('button', {
      class: 'shell__menu-botao',
      type: 'button',
      'aria-label': 'Abrir menu',
      'aria-controls': 'shell-nav',
      'aria-expanded': 'false',
      onclick: () => this.#abrirDrawer(true),
    }, icone('menu', { tamanho: 22 }));
    this.#botaoMenu = botaoMenu;

    const veu = el('div', { class: 'shell__veu', hidden: true, onclick: () => this.#abrirDrawer(false) });
    this.#veu = veu;
    this.#configurarDrawer();

    return el('div', { class: 'shell' }, [
      el('a', { class: 'pular-para-conteudo', href: '#conteudo' }, 'Pular para o conteúdo'),
      el('header', { class: 'shell__topo' }, [
        botaoMenu,
        // A marca leva à "casa" do perfil: Central para quem enxerga
        // indicadores de rede, Meu Desempenho para o Auditor, `/dashboard`
        // para os demais (ver `services/inicio.js`). Só o símbolo — a topbar compacta não comporta a principal
        // acima do tamanho mínimo; o nome do sistema vem ao lado, em texto.
        el('a', { class: 'shell__marca', href: rotaInicial(), 'data-rota': '', 'aria-label': 'StockLens — início' }, [
          Logo.montarSimbolo(el('span', { class: 'shell__sigla', 'aria-hidden': 'true' })),
          el('span', { class: 'shell__nome', 'aria-hidden': 'true' }, [
            el('span', { class: 'shell__nome-marca' }, 'Stock'),
            'Lens',
          ]),
        ]),
        indicadorConexao,
        montarSinoNotificacoes(this),
        this.#menuUsuario(),
      ]),

      nav,
      veu,

      el('main', { class: 'shell__conteudo', id: 'conteudo', tabindex: '-1' }, [
        this.titulo
          ? el('div', { class: 'pagina-cabecalho' }, [
              el('div', {}, [
                el('h1', { class: 'pagina-titulo' }, this.titulo),
                // Sempre presente (oculto via `hidden` se vazio): páginas cujo
                // subtítulo só é conhecido depois de um carregamento assíncrono
                // atualizam este nó diretamente via querySelector('.pagina-sub') —
                // se o elemento não existir no mount inicial, a atualização vira
                // um no-op silencioso.
                el('p', { class: 'pagina-sub', hidden: !this.subtitulo }, this.subtitulo || ''),
              ]),
              this.acoes.length ? el('div', { class: 'pagina-acoes' }, this.acoes) : null,
            ])
          : null,
        this.renderConteudo(),
      ]),
    ]);
  }

  #botaoMenu = null;
  #veu = null;
  #nav = null;

  /**
   * Barra lateral plana (regras em `navegacao.js`).
   *
   * Um único `<nav>` com TODOS os destinos visíveis de uma vez: os atalhos
   * no topo e, abaixo, cada grupo como uma seção com título em caixa alta
   * (Operação, Cadastros, ...). Nada abre, nada substitui nada — quem olha
   * a barra enxerga o sistema inteiro e chega em qualquer tela com um
   * clique. Deep link e reload só marcam o item ativo.
   */
  #navegacao() {
    const navegacao = montarNavegacao(sessao);
    const ativo = itemAtivo(navegacao.itens, location.pathname);

    const link = (item) => {
      const badge = item.contador === 'prioridades' ? this.#badgePrioridades() : null;
      return el('a', {
        class: 'navitem',
        href: item.href,
        'data-rota': '',
        'aria-current': item === ativo ? 'page' : null,
      }, [
        icone(item.icone, { tamanho: 18, classe: 'navitem__icone' }),
        el('span', { class: 'navitem__rotulo' }, item.rotulo),
        badge,
      ]);
    };

    const secoes = navegacao.plana
      ? [el('div', { class: 'sidenav__lista' }, navegacao.itens.map(link))]
      : [
          navegacao.atalhos.length
            ? el('div', { class: 'sidenav__lista' }, navegacao.atalhos.map(link))
            : null,
          ...navegacao.grupos.map((g) => el('section', {
            class: 'sidenav__secao',
            'aria-labelledby': `sidenav-grupo-${g.id}`,
          }, [
            el('p', { class: 'sidenav__titulo', id: `sidenav-grupo-${g.id}` }, g.rotulo),
            el('div', { class: 'sidenav__lista' }, g.itens.map(link)),
          ])),
        ];

    const nav = el('nav', {
      class: 'shell__nav sidenav', id: 'shell-nav', 'aria-label': 'Navegação principal',
    }, el('div', { class: 'sidenav__painel' }, secoes));
    this.#nav = nav;
    return nav;
  }

  /**
   * Badge compacto e NEUTRO — o item não fica vermelho por ter pendência
   * (a severidade é assunto da própria tela). Zero ou erro: não aparece.
   */
  #badgePrioridades() {
    const badge = el('span', { class: 'navitem__badge', hidden: true });
    const aplicar = (valor) => {
      const mostrar = Number.isFinite(valor) && valor > 0;
      badge.hidden = !mostrar;
      badge.textContent = mostrar ? (valor > 99 ? '99+' : String(valor)) : '';
      badge.setAttribute('aria-label', mostrar ? `${valor} pendentes` : '');
    };
    aplicar(contadorPrioridades.valor);
    carregarContadorPrioridades().then(aplicar);
    return badge;
  }

  /** Drawer da barra lateral (< 1024px). */
  #abrirDrawer(abrir) {
    const nav = this.#nav;
    if (!nav) return;
    nav.classList.toggle('sidenav--aberta', abrir);
    this.#veu.hidden = !abrir;
    this.#botaoMenu.setAttribute('aria-expanded', String(abrir));
    document.body.classList.toggle('sem-rolagem', abrir);
    if (abrir) {
      nav.querySelector('a, button')?.focus();
    } else if (nav.contains(document.activeElement)) {
      this.#botaoMenu.focus();
    }
  }

  #configurarDrawer() {
    const fecharSeAberto = () => {
      if (this.#nav?.classList.contains('sidenav--aberta')) this.#abrirDrawer(false);
    };
    this.ouvir(document, 'keydown', (e) => {
      if (e.key === 'Escape') fecharSeAberto();
      // Prende o foco dentro do drawer aberto (Tab/Shift+Tab circulam).
      if (e.key === 'Tab' && this.#nav?.classList.contains('sidenav--aberta')) {
        const focaveis = [...this.#nav.querySelectorAll('a, button')].filter((n) => n.offsetParent);
        if (!focaveis.length) return;
        const primeiro = focaveis[0];
        const ultimo = focaveis[focaveis.length - 1];
        if (e.shiftKey && document.activeElement === primeiro) { e.preventDefault(); ultimo.focus(); }
        else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primeiro.focus(); }
      }
    });
    // Navegar por um link do drawer fecha o drawer.
    this.ouvir(this.#nav, 'click', (e) => {
      if (e.target.closest('a[data-rota]')) fecharSeAberto();
    });
    this.aoDestruir(() => document.body.classList.remove('sem-rolagem'));
  }

  #menuUsuario() {
    const usuario = appStore.get('usuario');
    const iniciais = (usuario?.nome ?? '?')
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0])
      .join('')
      .toUpperCase();

    const itemNotificacoes = push.suportado() ? this.#itemNotificacoes() : null;

    const menu = el('div', { class: 'menu-usuario__lista', hidden: true, role: 'menu' }, [
      el('div', { class: 'menu-usuario__cabecalho' }, [
        el('strong', {}, usuario?.nome ?? ''),
        el('span', {}, usuario?.email ?? ''),
      ]),
      el(
        'a',
        { class: 'menu-usuario__item', href: '/trocar-senha', 'data-rota': '', role: 'menuitem' },
        'Alterar senha',
      ),
      el(
        'a',
        {
          class: 'menu-usuario__item', href: '/preferencias-notificacoes',
          'data-rota': '', role: 'menuitem',
        },
        'Preferências de notificação',
      ),
      sessao.pode('notificacao.regras_gerenciar')
        ? el(
            'a',
            {
              class: 'menu-usuario__item', href: '/notificacoes/regras',
              'data-rota': '', role: 'menuitem',
            },
            'Regras de envio',
          )
        : null,
      sessao.pode('notificacao.regras_gerenciar')
        ? el(
            'a',
            {
              class: 'menu-usuario__item', href: '/notificacoes/envios',
              'data-rota': '', role: 'menuitem',
            },
            'Envios de notificação',
          )
        : null,
      itemNotificacoes,
      el(
        'button',
        {
          class: 'menu-usuario__item menu-usuario__item--perigo',
          type: 'button',
          role: 'menuitem',
          onclick: () => this.#sair(),
        },
        'Sair',
      ),
    ]);

    const botao = el(
      'button',
      {
        class: 'menu-usuario__botao',
        type: 'button',
        'aria-haspopup': 'true',
        'aria-expanded': 'false',
        onclick: (e) => {
          e.stopPropagation();
          const abrindo = menu.hidden;
          menu.hidden = !abrindo;
          botao.setAttribute('aria-expanded', String(abrindo));
          if (abrindo) menu.querySelector('[role="menuitem"]')?.focus();
        },
      },
      iniciais,
    );

    // Fecha ao clicar fora ou ao pressionar Esc.
    this.ouvir(document, 'click', () => {
      menu.hidden = true;
      botao.setAttribute('aria-expanded', 'false');
    });
    this.ouvir(document, 'keydown', (e) => {
      if (e.key === 'Escape') menu.hidden = true;
    });
    // Setas navegam entre os itens do menu — role="menu" pede isso do
    // teclado, o Esc sozinho (acima) não bastava.
    this.ouvir(menu, 'keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const itens = [...menu.querySelectorAll('[role="menuitem"]')];
      const atual = itens.indexOf(document.activeElement);
      const proximo = e.key === 'ArrowDown'
        ? itens[(atual + 1) % itens.length]
        : itens[(atual - 1 + itens.length) % itens.length];
      proximo?.focus();
    });

    return el('div', { class: 'menu-usuario', onclick: (e) => e.stopPropagation() }, [botao, menu]);
  }

  async #sair() {
    await authApi.logout();
    this.props.router.navegar('/login', { substituir: true });
  }

  /**
   * Estado inicial ("Notificações…") é só o rótulo até `push.estaInscrito()`
   * responder — evita travar a abertura do menu numa promise, o item já
   * aparece e se corrige sozinho um instante depois.
   */
  #itemNotificacoes() {
    const botao = el(
      'button',
      { class: 'menu-usuario__item', type: 'button', role: 'menuitem' },
      'Notificações…',
    );
    botao.onclick = () => this.#alternarNotificacoes(botao);

    push.estaInscrito().then((inscrito) => {
      botao.dataset.inscrito = String(inscrito);
      botao.textContent = inscrito ? 'Desativar notificações' : 'Ativar notificações';
    });

    return botao;
  }

  async #alternarNotificacoes(botao) {
    botao.disabled = true;
    try {
      if (botao.dataset.inscrito === 'true') {
        await push.desativar();
        botao.dataset.inscrito = 'false';
        botao.textContent = 'Ativar notificações';
        toast.sucesso('Notificações desativadas.');
      } else {
        await push.ativar();
        botao.dataset.inscrito = 'true';
        botao.textContent = 'Desativar notificações';
        toast.sucesso('Notificações ativadas neste dispositivo.');
      }
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível alterar as notificações.'));
    } finally {
      botao.disabled = false;
    }
  }
}

export default PaginaAutenticada;
