import sessao from '../services/sessao.js';
import { rotaInicial } from '../services/inicio.js';

/**
 * Router baseado na History API.
 *
 * Rotas carregam a página por `import()` dinâmico: a tela de contagem não
 * baixa o código dos dashboards, e vice-versa. Em 3G dentro de um estoque,
 * isso é a diferença entre abrir e não abrir.
 */

export class Router {
  #rotas = [];
  #container;
  #paginaAtual = null;
  #aoMudar = [];

  constructor(container) {
    this.#container = container;
  }

  /**
   * @param {string} caminho  '/auditorias/:id/contagem'
   * @param {() => Promise<{default: any}>} carregar
   * @param {{ publica?: boolean, permissao?: string, perfil?: string, titulo?: string }} opcoes
   */
  registrar(caminho, carregar, opcoes = {}) {
    this.#rotas.push({ ...compilar(caminho), caminho, carregar, opcoes });
    return this;
  }

  aoMudar(fn) {
    this.#aoMudar.push(fn);
    return this;
  }

  iniciar() {
    window.addEventListener('popstate', () => this.resolver());
    // Delegação: qualquer <a data-rota> navega sem recarregar a página.
    document.addEventListener('click', (e) => {
      const link = e.target.closest('a[data-rota]');
      if (!link || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      this.navegar(link.getAttribute('href'));
    });
    return this.resolver();
  }

  navegar(url, { substituir = false } = {}) {
    if (url === location.pathname + location.search) return Promise.resolve();
    if (substituir) history.replaceState({}, '', url);
    else history.pushState({}, '', url);
    return this.resolver();
  }

  async resolver() {
    const caminho = location.pathname;
    const rota = this.#rotas.find((r) => r.padrao.test(caminho));

    if (!rota) return this.#renderizarErro(404, 'Página não encontrada.');

    if (!rota.opcoes.publica && !sessao.autenticado) {
      const destino = encodeURIComponent(caminho + location.search);
      return this.navegar(`/login?destino=${destino}`, { substituir: true });
    }

    if (rota.opcoes.publica && sessao.autenticado && caminho === '/login') {
      return this.navegar(rotaInicial(), { substituir: true });
    }

    // `permissao` aceita uma lista: basta ter QUALQUER uma delas. A API usa o
    // mesmo critério — a tela de divergências, por exemplo, abre tanto para
    // quem analisa quanto para quem só lê relatórios. Sem isso, a diretoria
    // veria um 403 numa rota que o servidor entregaria sem reclamar.
    const exigidas = rota.opcoes.permissao
      ? [rota.opcoes.permissao].flat()
      : [];
    if (exigidas.length && !exigidas.some((p) => sessao.pode(p))) {
      return this.#renderizarErro(403, 'Você não tem acesso a esta página.');
    }

    // `perfil` é mais estrito que `permissao`: `sessao.pode` libera qualquer
    // coisa para quem tem o perfil ADMIN (mesmo atalho do backend,
    // `permissaoService.temPermissao`/`ehAdmin`), e algumas telas — como
    // "Meu Desempenho" — precisam negar acesso mesmo ao ADMIN. Mesmo
    // mecanismo do `exigirPerfil` do backend, não um sistema novo.
    const perfisExigidos = rota.opcoes.perfil ? [rota.opcoes.perfil].flat() : [];
    if (perfisExigidos.length && !perfisExigidos.some((p) => sessao.temPerfil(p))) {
      return this.#renderizarErro(403, 'Você não tem acesso a esta página.');
    }

    const params = extrairParams(rota, caminho);
    const query = Object.fromEntries(new URLSearchParams(location.search));

    let modulo;
    try {
      modulo = await rota.carregar();
    } catch (erro) {
      console.error('[router] falha ao carregar página:', erro);
      return this.#renderizarErro(500, 'Não foi possível carregar esta página.');
    }

    this.#paginaAtual?.destroy?.();

    const Pagina = modulo.default;
    const pagina = new Pagina({ params, query, router: this });
    this.#paginaAtual = pagina;

    document.title = rota.opcoes.titulo ? `${rota.opcoes.titulo} · StockLens` : 'StockLens';

    this.#container.replaceChildren();
    pagina.mount(this.#container);

    for (const fn of this.#aoMudar) fn({ caminho, rota, params, query });
    window.scrollTo(0, 0);
    return pagina;
  }

  async #renderizarErro(status, mensagem) {
    this.#paginaAtual?.destroy?.();
    this.#paginaAtual = null;
    const { default: PaginaErro } = await import('../pages/erro/ErroPage.js');
    const pagina = new PaginaErro({ status, mensagem, router: this });
    this.#paginaAtual = pagina;
    this.#container.replaceChildren();
    pagina.mount(this.#container);
  }
}

/** '/auditorias/:id/contagem' → regex + nomes dos parâmetros. */
function compilar(caminho) {
  const nomes = [];
  const fonte = caminho
    .replace(/\/$/, '')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/:(\w+)/g, (_, nome) => {
      nomes.push(nome);
      return '([^/]+)';
    });
  return { padrao: new RegExp(`^${fonte || '/'}/?$`), nomes };
}

function extrairParams(rota, caminho) {
  const match = rota.padrao.exec(caminho);
  const params = {};
  rota.nomes.forEach((nome, i) => {
    params[nome] = decodeURIComponent(match[i + 1]);
  });
  return params;
}

export default Router;
