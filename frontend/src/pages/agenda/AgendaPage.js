import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import Calendario from '../../components/ui/Calendario.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { icone } from '../../components/ui/icones.js';
import { anexar, el, limpar } from '../../utils/dom.js';
import { hojeLocal, intervaloDaVisao } from '../../utils/calendario.js';
import { mensagemDoErro } from '../../services/erros.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import agendaApi from '../../services/api/agendaApi.js';
import { renderKpis } from './renderKpis.js';
import { renderProximas } from './renderProximas.js';
import { filtrosAgenda } from './filtrosAgenda.js';
import { abrirModalEvento } from './modalEvento.js';

/**
 * Agenda de Auditorias (RN-42) — quando → onde → qual → quem → status das
 * auditorias programadas, num calendário mês/semana/lista mais os quatro
 * KPIs e a lista de "Próximas auditorias".
 *
 * Visível só para quem tem `agenda.visualizar` — todos os perfis desde 18/11/2026,
 * inclusive o AUDITOR. Sem a permissão não se chega aqui (nem pelo menu, nem digitando a URL: `core/router.js` barra antes de
 * montar a página, e o servidor devolveria 403 mesmo que o front falhasse).
 *
 * Duas fontes de dado, cada uma com seu próprio ritmo:
 *   - `/agenda/resumo` (KPIs + Próximas) — a verdade de AGORA, nunca
 *     recortada pelo período do calendário (RN-38);
 *   - `/agenda` (eventos da janela visível) — só o que a visão atual do
 *     calendário precisa, cacheado por `janela × filtros` para que voltar ao
 *     mesmo mês não refaça a mesma consulta.
 */

const FILTROS_VAZIOS = Object.freeze({
  loja_id: '', auditor_id: '', gestor_id: '', situacao: '', tipo: '',
});

export default class AgendaPage extends PaginaAutenticada {
  #corpo = null;
  #filtros = { ...FILTROS_VAZIOS };
  #opcoes = { lojas: [], regionais: [], auditores: [], gestores: [] };
  #resumo = null;
  #visao = 'mes';
  #dataFoco = hojeLocal();
  #cacheEventos = new Map();

  #calendario = null;
  #filtrosUI = null;
  #kpisEl = null;
  #proximasEl = null;

  get titulo() {
    return 'Agenda de Auditorias';
  }

  get subtitulo() {
    return 'Visualize e gerencie o cronograma das auditorias da empresa.';
  }

  get acoes() {
    const botoes = [
      el('button', {
        class: 'btn btn--secundario', type: 'button',
        onclick: (evento) => this.#atualizar(evento.currentTarget),
      }, [icone('atualizar', { tamanho: 16 }), ' Atualizar']),
    ];
    if (sessao.pode('auditoria.criar')) {
      botoes.push(
        el('a', { class: 'btn btn--destaque', href: '/auditorias/nova', 'data-rota': '' }, 'Nova auditoria'),
      );
    }
    return botoes;
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'agenda-pagina' }, this.#renderSkeleton());
    return this.#corpo;
  }

  /** Esqueleto com a FORMA final: KPIs compactos, calendário + lateral. */
  #renderSkeleton() {
    const cartao = (altura) => el('section', { class: 'cartao' }, blocoSkeleton({ altura }));
    const linhaMetricas = el('div', { class: 'metricas metricas--principal metricas--compactas' },
      Array.from({ length: 4 }, () => el('div', { class: 'metrica' }, [
        blocoSkeleton({ altura: '.7rem', largura: '60%' }),
        blocoSkeleton({ altura: '1.6rem', largura: '75%' }),
      ])));

    return el('div', { class: 'agenda-pagina', 'aria-busy': 'true' }, [
      linhaMetricas,
      el('div', { class: 'agenda-pagina__corpo' }, [cartao('26rem'), cartao('16rem')]),
    ]);
  }

  async aoMontar() {
    await this.#carregarInicial();

    // Sem isto, um zoom do navegador mudado DEPOIS da carga inicial (ou uma
    // janela redimensionada) nunca reajusta `--agenda-cabecalho-h` — a régua
    // do grid sem rolagem (`agenda.css`) ficava presa à medição antiga.
    // Mesma técnica de `CentralPage.js#aoMontar` (debounce 120ms).
    let pendente = null;
    this.ouvir(window, 'resize', () => {
      clearTimeout(pendente);
      pendente = setTimeout(() => this.#medirCabecalho(), 120);
    });
  }

  /**
   * Altura real do cabeçalho da PÁGINA (título + subtítulo + ações), para o
   * grid sem rolagem (`agenda.css`, ≥1280px) saber quanto espaço sobrou —
   * mesma técnica de `DashboardPage#medirCabecalho` (`indicadores.css`).
   */
  #medirCabecalho() {
    const cabecalho = document.querySelector('.pagina-cabecalho');
    if (!cabecalho) return;
    const estilo = getComputedStyle(cabecalho);
    const altura = cabecalho.getBoundingClientRect().height + parseFloat(estilo.marginBottom || '0');
    document.documentElement.style.setProperty('--agenda-cabecalho-h', `${Math.ceil(altura)}px`);
  }

  #filtrosAtivos() {
    return Object.fromEntries(Object.entries(this.#filtros).filter(([, v]) => v));
  }

  #chaveCache(de, ate) {
    return `${de}|${ate}|${JSON.stringify(this.#filtrosAtivos())}`;
  }

  async #buscarEventos(de, ate) {
    const chave = this.#chaveCache(de, ate);
    if (this.#cacheEventos.has(chave)) return this.#cacheEventos.get(chave);

    const resposta = await agendaApi.eventos({ ...this.#filtrosAtivos(), de, ate });
    this.#cacheEventos.set(chave, resposta.eventos);
    return resposta.eventos;
  }

  async #carregarInicial() {
    try {
      const opcoesPromise = agendaApi.opcoes().catch(() => null);
      const { de, ate } = intervaloDaVisao(this.#visao, this.#dataFoco);
      const [resumo, eventos] = await Promise.all([
        agendaApi.resumo(this.#filtrosAtivos()),
        this.#buscarEventos(de, ate),
      ]);

      this.#resumo = resumo;
      const opcoes = await opcoesPromise;
      if (opcoes) this.#opcoes = opcoes;

      this.#renderizar(eventos);
      this.#medirCabecalho();
    } catch (erro) {
      this.#renderErro(erro);
    }
  }

  /**
   * Erro de carga não pode deixar a tela em branco sem explicação: a causa
   * mais provável é o próprio recorte de filtro que a pessoa escolheu.
   */
  #renderErro(erro) {
    limpar(this.#corpo);
    this.#corpo.append(
      el('section', { class: 'cartao central-erro' }, [
        icone('alerta', { tamanho: 32, classe: 'central-erro__icone' }),
        el('div', {}, [
          el('h2', { class: 'cartao__titulo' }, 'Não foi possível carregar a Agenda'),
          el('p', { class: 'texto-suave' },
            mensagemDoErro(erro, 'Tente novamente em alguns instantes.')),
        ]),
        el('button', {
          class: 'btn btn--primario', type: 'button', onclick: () => this.#carregarInicial(),
        }, 'Tentar novamente'),
      ]),
    );
  }

  #renderizar(eventosIniciais) {
    limpar(this.#corpo);

    const aoClicarEvento = (evento) => abrirModalEvento(evento, { router: this.props.router });

    this.#filtrosUI = filtrosAgenda({
      filtros: this.#filtros,
      opcoes: this.#opcoes,
      aoAplicar: (chave, valor) => this.#aplicarFiltro(chave, valor),
      aoLimpar: () => this.#limparFiltros(),
    });

    this.#calendario = this.filho(new Calendario({
      visao: this.#visao,
      dataFoco: this.#dataFoco,
      hoje: this.#resumo.hoje,
      eventos: eventosIniciais,
      aoMudarIntervalo: (intervalo) => this.#aoMudarIntervalo(intervalo),
      aoClicarEvento,
      filtrosEl: this.#filtrosUI.elemento,
    }));

    this.#kpisEl = renderKpis(this.#resumo.kpis, {
      aoFiltrarSituacao: (situacao) => this.#filtrarPorSituacao(situacao),
    });
    this.#proximasEl = renderProximas(this.#resumo.proximas, {
      aoClicarEvento, aoNavegar: (rota) => this.props.router.navegar(rota),
    });

    const colunaCalendario = el('div', { class: 'agenda-pagina__calendario' });
    this.#calendario.mount(colunaCalendario);

    anexar(this.#corpo, [
      this.#kpisEl,
      el('div', { class: 'agenda-pagina__corpo' }, [
        colunaCalendario,
        el('div', { class: 'agenda-pagina__lateral' }, [this.#proximasEl]),
      ]),
    ]);
  }

  /** Recalcula só os KPIs e a lista de "Próximas" — nunca todo o corpo da página. */
  #atualizarResumoNaTela() {
    const aoClicarEvento = (evento) => abrirModalEvento(evento, { router: this.props.router });

    const novoKpis = renderKpis(this.#resumo.kpis, {
      aoFiltrarSituacao: (situacao) => this.#filtrarPorSituacao(situacao),
    });
    this.#kpisEl.replaceWith(novoKpis);
    this.#kpisEl = novoKpis;

    const novaProximas = renderProximas(this.#resumo.proximas, {
      aoClicarEvento, aoNavegar: (rota) => this.props.router.navegar(rota),
    });
    this.#proximasEl.replaceWith(novaProximas);
    this.#proximasEl = novaProximas;
  }

  /** Chamado pelo `Calendario` ao trocar de visão, navegar ou voltar para "Hoje". */
  async #aoMudarIntervalo({ visao, dataFoco, de, ate }) {
    this.#visao = visao;
    this.#dataFoco = dataFoco;
    this.#calendario.atualizar({ carregando: true });

    try {
      const eventos = await this.#buscarEventos(de, ate);
      this.#calendario.atualizar({ eventos, carregando: false });
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível carregar as auditorias do período.'));
      this.#calendario.atualizar({ eventos: [], carregando: false });
    }
  }

  async #aplicarFiltro(chave, valor) {
    this.#filtros[chave] = valor;
    this.#filtrosUI.atualizar();
    // Um filtro novo invalida qualquer página já cacheada por período.
    this.#cacheEventos.clear();

    const { de, ate } = intervaloDaVisao(this.#visao, this.#dataFoco);
    this.#calendario.atualizar({ carregando: true });

    try {
      const eventosPromise = this.#buscarEventos(de, ate);
      // `situacao` não entra nos KPIs/"Próximas" (RN-38 — contadores e
      // próximas ignoram esse filtro de propósito): refazer o resumo por
      // causa dela seria uma consulta a mais sem efeito nenhum na tela.
      const resumoPromise = chave === 'situacao' ? null : agendaApi.resumo(this.#filtrosAtivos());

      const [eventos, resumo] = await Promise.all([eventosPromise, resumoPromise]);
      this.#calendario.atualizar({ eventos, carregando: false });
      if (resumo) {
        this.#resumo = resumo;
        this.#atualizarResumoNaTela();
      }
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível aplicar o filtro.'));
      this.#calendario.atualizar({ eventos: [], carregando: false });
    }
  }

  /** Atalho dos cartões "Em andamento"/"Atrasadas" — mesmo caminho do seletor de situação. */
  #filtrarPorSituacao(situacao) {
    this.#filtrosUI.campos.situacao.definir(situacao);
    this.#aplicarFiltro('situacao', situacao);
  }

  #limparFiltros() {
    // Mutação em lugar: `filtrosAgenda`/`barraFiltros` fecham sobre esta
    // referência — trocá-la por um objeto novo deixaria a contagem de
    // filtros ativos lendo o estado antigo.
    Object.assign(this.#filtros, FILTROS_VAZIOS);
    for (const campo of Object.values(this.#filtrosUI.campos)) campo.definir('');
    this.#filtrosUI.atualizar();
    this.#cacheEventos.clear();
    this.#recarregarResumoEEventos('Não foi possível recarregar a agenda.');
  }

  async #atualizar(botao) {
    botao.disabled = true;
    this.#cacheEventos.clear();
    try {
      await this.#recarregarResumoEEventos('Não foi possível atualizar a agenda.');
      toast.sucesso('Agenda atualizada.');
    } finally {
      botao.disabled = false;
    }
  }

  async #recarregarResumoEEventos(mensagemDeErro) {
    const { de, ate } = intervaloDaVisao(this.#visao, this.#dataFoco);
    this.#calendario.atualizar({ carregando: true });

    try {
      const [resumo, eventos] = await Promise.all([
        agendaApi.resumo(this.#filtrosAtivos()),
        this.#buscarEventos(de, ate),
      ]);
      this.#resumo = resumo;
      this.#atualizarResumoNaTela();
      this.#calendario.atualizar({ eventos, carregando: false });
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, mensagemDeErro));
      this.#calendario.atualizar({ eventos: [], carregando: false });
    }
  }
}
