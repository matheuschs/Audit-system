import Component from '../../core/Component.js';
import { el } from '../../utils/dom.js';
import { botaoIcone } from './icones.js';
import { blocoSkeleton } from './Skeleton.js';
import {
  hojeLocal, intervaloDaVisao, rotuloDoIntervalo, somarDias, somarMeses,
} from '../../utils/calendario.js';
import { gradeMes, gradeSemana, listaCompleta, listaAgenda } from './calendarioGrades.js';

/**
 * Calendário de auditorias — mês/semana/dia, com fallback de lista em telas
 * estreitas (a grade de 7 colunas espreme demais abaixo de ~768px).
 *
 * Props: `{ visao, dataFoco, hoje, eventos, aoMudarIntervalo, aoClicarEvento, filtrosEl }`.
 * `aoMudarIntervalo({ visao, dataFoco, de, ate })` é chamado sempre que a
 * pessoa troca de visão, navega ou volta para "Hoje" — quem busca os dados
 * do novo intervalo é a página; este componente só desenha o que recebe.
 * `atualizar({ eventos, carregando })` é como a página devolve o resultado.
 * `filtrosEl` (opcional) é o botão "Filtros" pronto — entra na mesma linha
 * da toolbar, ao lado de Mês/Semana/Lista, para a barra inteira caber numa
 * linha só no desktop. O `Calendario` não sabe nada de filtro, só o encaixa.
 */

const VISOES = [
  { valor: 'mes', rotulo: 'Mês' },
  { valor: 'semana', rotulo: 'Semana' },
  { valor: 'lista', rotulo: 'Lista' },
];

const CONSULTA_MOBILE = '(max-width: 767px)';

export class Calendario extends Component {
  #corpo = null;
  #titulo = null;
  #botoesVisao = new Map();
  #mediaMobile = null;
  #mobile = false;

  render() {
    this.#mediaMobile = window.matchMedia(CONSULTA_MOBILE);
    this.#mobile = this.#mediaMobile.matches;
    this.ouvir(this.#mediaMobile, 'change', () => {
      const eraMobile = this.#mobile;
      this.#mobile = this.#mediaMobile.matches;
      if (eraMobile !== this.#mobile) this.#renderCorpo();
    });

    this.#titulo = el('h2', { class: 'calendario__titulo', 'aria-live': 'polite' },
      rotuloDoIntervalo(this.props.visao, this.props.dataFoco));

    const grupoVisoes = el(
      'div',
      { class: 'calendario__visoes', role: 'group', 'aria-label': 'Visualização do calendário' },
      VISOES.map((v) => {
        const botao = el('button', {
          class: 'chip-periodo', type: 'button',
          'aria-pressed': String(this.props.visao === v.valor),
          onclick: () => this.#mudarVisao(v.valor),
        }, v.rotulo);
        this.#botoesVisao.set(v.valor, botao);
        return botao;
      }),
    );

    const topo = el('div', { class: 'calendario__topo' }, [
      el('div', { class: 'calendario__navegacao' }, [
        botaoIcone({ nome: 'voltar', rotulo: 'Período anterior', onclick: () => this.#navegar(-1) }),
        el('button', {
          class: 'btn btn--secundario btn--pequeno', type: 'button', onclick: () => this.#hoje(),
        }, 'Hoje'),
        botaoIcone({ nome: 'avancar', rotulo: 'Próximo período', onclick: () => this.#navegar(1) }),
        this.#titulo,
      ]),
      el('div', { class: 'calendario__acoes' }, [grupoVisoes, this.props.filtrosEl ?? null].filter(Boolean)),
    ]);

    this.#corpo = el('div', { class: 'calendario__corpo' });
    this.#renderCorpo();

    return el('div', { class: 'calendario' }, [topo, this.#corpo]);
  }

  #mudarVisao(visao) {
    if (visao === this.props.visao) return;
    this.props.visao = visao;
    this.#sincronizarBotoes();
    this.#tituloAtualizar();
    this.#notificarIntervalo();
  }

  #navegar(direcao) {
    const { visao, dataFoco } = this.props;
    if (visao === 'mes' || visao === 'lista') this.props.dataFoco = somarMeses(dataFoco, direcao);
    else if (visao === 'semana') this.props.dataFoco = somarDias(dataFoco, direcao * 7);
    else this.props.dataFoco = somarDias(dataFoco, direcao);
    this.#tituloAtualizar();
    this.#notificarIntervalo();
  }

  #hoje() {
    this.props.dataFoco = hojeLocal();
    this.#tituloAtualizar();
    this.#notificarIntervalo();
  }

  #sincronizarBotoes() {
    for (const [v, botao] of this.#botoesVisao) botao.setAttribute('aria-pressed', String(v === this.props.visao));
  }

  #tituloAtualizar() {
    this.#titulo.textContent = rotuloDoIntervalo(this.props.visao, this.props.dataFoco);
  }

  #notificarIntervalo() {
    const { de, ate } = intervaloDaVisao(this.props.visao, this.props.dataFoco);
    this.props.aoMudarIntervalo({ visao: this.props.visao, dataFoco: this.props.dataFoco, de, ate });
  }

  /**
   * A página chama isto depois de buscar os dados do novo intervalo (ou para
   * mostrar o skeleton enquanto busca) — reconstrói só o CORPO, sem perder o
   * cabeçalho nem o foco de teclado na barra de navegação.
   */
  atualizar({ eventos, carregando } = {}) {
    if (eventos !== undefined) this.props.eventos = eventos;
    this.#renderCorpo({ carregando: Boolean(carregando) });
  }

  #renderCorpo({ carregando = false } = {}) {
    if (!this.#corpo) return;
    this.#corpo.replaceChildren();
    this.#corpo.setAttribute('aria-busy', String(carregando));

    if (carregando) {
      this.#corpo.append(blocoSkeleton({ altura: '24rem' }));
      return;
    }

    const { visao, dataFoco, hoje, eventos = [], aoClicarEvento } = this.props;
    const { de, ate } = intervaloDaVisao(visao, dataFoco);

    // A visão Lista é uma tabela operacional — já é "lista" na forma, então
    // não tem fallback mobile próprio: a mesma tabela serve nas duas larguras
    // (o `.tabela-wrapper` já rola de lado quando precisa, como em toda
    // outra tela do sistema).
    if (visao === 'lista') {
      this.#corpo.append(listaCompleta({ eventos, aoClicarEvento }));
      return;
    }

    if (this.#mobile) {
      this.#corpo.append(listaAgenda({ de, ate, eventos, aoClicarEvento }));
      return;
    }

    if (visao === 'mes') {
      this.#corpo.append(gradeMes({
        de,
        ate,
        dataFoco,
        hoje,
        eventos,
        aoClicarEvento,
        // "+N" abre a semana daquele dia — mais espaço por dia que a célula
        // do mês, sem inventar uma visão "Dia" que a Lista já substituiu.
        aoAbrirDia: (dia) => {
          this.props.dataFoco = dia;
          this.#mudarVisao('semana');
        },
      }));
    } else {
      this.#corpo.append(gradeSemana({ de, ate, hoje, eventos, aoClicarEvento }));
    }
  }
}

export default Calendario;
