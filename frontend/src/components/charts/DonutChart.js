import Component from '../../core/Component.js';
import { el } from '../../utils/dom.js';
import { svgEl } from './svgUtil.js';

/**
 * Rosca de participação — usado na distribuição de classificação das
 * divergências (CONFORME / FALTA / SOBRA / ...).
 *
 * Cada fatia é um arco desenhado com o truque de `stroke-dasharray` sobre um
 * círculo (comprimento visível = fração × circunferência, deslocado pelo
 * acumulado das fatias anteriores) — não precisa de matemática de arco SVG
 * nem de biblioteca nenhuma.
 *
 * `dados`: [{ rotulo, valor, cor? }]
 *
 * `aoClicar(dado)` transforma a FATIA e a linha da legenda em atalho para a
 * lista correspondente. As duas, e não só a fatia: no celular a legenda é o
 * alvo confortável, a fatia é o alvo preciso.
 *
 * `legendaCompleta` mantém na LEGENDA as categorias de valor zero (que nunca
 * viram fatia — um arco de comprimento zero não existe). O padrão continua
 * sendo omiti-las: numa distribuição aberta, como a de motivos de divergência,
 * listar dezenas de zeros afogaria as que têm valor. Quando o conjunto é
 * FECHADO e conhecido (os quatro status de uma auditoria), some o contrário: a
 * categoria que aparece e desaparece conforme o período faz a legenda mudar de
 * tamanho a cada clique, e "0" informa mais que a ausência.
 */
export default class DonutChart extends Component {
  constructor(props) {
    super(props);
    const todos = props.dados ?? [];
    // Só entra no desenho o que tem valor; a legenda pode ver mais que o arco.
    this.dados = todos.filter((d) => Number(d.valor) > 0);
    this.dadosLegenda = props.legendaCompleta ? todos : this.dados;
    this.tamanho = props.tamanho ?? 200;
    this.espessura = props.espessura ?? 28;
    this.formatoValor = props.formatoValor ?? ((v) => String(v));
    this.vazio = props.vazio ?? 'Sem dados para exibir.';
    // Sem isto, o número central fica "solto" — 4.318 o quê? A legenda ao
    // lado já explica cada fatia, mas o total sozinho não se explica.
    this.rotuloTotal = props.rotuloTotal ?? '';
    this.aoClicar = props.aoClicar ?? null;
  }

  render() {
    if (!this.dados.length) return el('p', { class: 'texto-suave' }, this.vazio);

    const total = this.dados.reduce((soma, d) => soma + Number(d.valor), 0);
    const raio = (this.tamanho - this.espessura) / 2;
    const centro = this.tamanho / 2;
    const circunferencia = 2 * Math.PI * raio;

    const svg = svgEl('svg', {
      viewBox: `0 0 ${this.tamanho} ${this.tamanho}`,
      class: 'grafico-rosca__svg',
      role: 'img',
      'aria-label': 'Gráfico de participação',
    });

    let acumulado = 0;
    for (const d of this.dados) {
      const fracao = total > 0 ? Number(d.valor) / total : 0;
      const comprimento = fracao * circunferencia;
      const offset = -acumulado * circunferencia;
      const descricao = `${d.rotulo}: ${this.formatoValor(d.valor)} (${(fracao * 100).toFixed(1)}%)`;

      const fatia = svgEl('circle', {
        cx: centro, cy: centro, r: raio, fill: 'none',
        stroke: d.cor ?? 'var(--azul-500)', 'stroke-width': this.espessura,
        'stroke-dasharray': `${comprimento} ${Math.max(circunferencia - comprimento, 0)}`,
        'stroke-dashoffset': offset,
        transform: `rotate(-90 ${centro} ${centro})`,
        class: this.aoClicar ? 'grafico-rosca__fatia grafico-rosca__fatia--link' : 'grafico-rosca__fatia',
      }, svgEl('title', {}, descricao));

      if (this.aoClicar) {
        // A fatia não recebe foco de teclado: a linha da legenda logo abaixo
        // é o mesmo destino com um alvo maior e um nome legível. Dois nós
        // focáveis para o mesmo link só duplicariam a parada do Tab.
        fatia.addEventListener('click', () => this.aoClicar(d));
      }
      svg.append(fatia);

      acumulado += fracao;
    }

    svg.append(svgEl('text', {
      x: centro, y: this.rotuloTotal ? centro - 8 : centro,
      'text-anchor': 'middle', 'dominant-baseline': 'middle',
      class: 'grafico-rosca__total',
    }, this.formatoValor(total)));

    if (this.rotuloTotal) {
      svg.append(svgEl('text', {
        x: centro, y: centro + 14, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
        class: 'grafico-rosca__subtitulo',
      }, this.rotuloTotal));
    }

    const legenda = el('ul', { class: 'grafico__legenda grafico__legenda--lista', role: 'list' },
      this.dadosLegenda.map((d) => {
        const valor = Number(d.valor) || 0;
        const fracao = total > 0 ? valor / total : 0;
        const conteudo = [
          el('span', { class: 'grafico__legenda-cor', style: { background: d.cor ?? 'var(--azul-500)' } }),
          el('span', {}, d.rotulo),
          el('span', { class: 'sub' }, `${this.formatoValor(valor)} · ${(fracao * 100).toFixed(1)}%`),
        ];

        // Categoria zerada não vira atalho: levaria a uma lista vazia, e um
        // link que promete nada é pior que texto.
        if (!this.aoClicar || valor <= 0) {
          return el('li', { class: 'grafico__legenda-item' }, conteudo);
        }
        return el('li', {}, el('button', {
          type: 'button',
          class: 'grafico__legenda-item grafico__legenda-item--link',
          onclick: () => this.aoClicar(d),
        }, conteudo));
      }));

    return el('div', { class: 'grafico-rosca' }, [svg, legenda]);
  }
}
