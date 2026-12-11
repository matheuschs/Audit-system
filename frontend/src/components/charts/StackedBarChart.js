import Component from '../../core/Component.js';
import { el } from '../../utils/dom.js';
import { svgEl } from './svgUtil.js';

/**
 * Barras verticais empilhadas — evolução da divergência financeira (faltas +
 * sobras por período). Mesma geometria vertical de `BarChart#renderVertical`
 * (largura/altura/margens), porque o eixo aqui é sempre tempo: não faz
 * sentido reaproveitar a variante horizontal.
 *
 * `dados`: [{ rotulo, segmentos: [{ nome, valor, cor }] }]. Cada segmento
 * empilha de baixo para cima, na ORDEM em que aparece no array — quem chama
 * decide a ordem visual (ex.: falta embaixo, sobra em cima).
 *
 * `aoClicar(dado, indice)` funciona como em `BarChart`: a barra inteira
 * (todos os segmentos + o trilho transparente por cima) é o alvo, não cada
 * segmento isolado — clicar num mês leva para o detalhe daquele mês, não de
 * uma fatia dele.
 */
export default class StackedBarChart extends Component {
  constructor(props) {
    super(props);
    this.dados = props.dados ?? [];
    this.largura = props.largura ?? 480;
    this.formatoValor = props.formatoValor ?? ((v) => String(v));
    this.vazio = props.vazio ?? 'Sem dados para exibir.';
    this.aoClicar = props.aoClicar ?? null;
  }

  #tornarClicavel(alvo, dado, indice, descricao) {
    if (!this.aoClicar) return alvo;

    alvo.setAttribute('class', `${alvo.getAttribute('class') ?? ''} grafico-barra--link`.trim());
    alvo.setAttribute('role', 'button');
    alvo.setAttribute('tabindex', '0');
    alvo.setAttribute('aria-label', descricao);
    alvo.addEventListener('click', () => this.aoClicar(dado, indice));
    alvo.addEventListener('keydown', (evento) => {
      if (evento.key !== 'Enter' && evento.key !== ' ') return;
      evento.preventDefault();
      this.aoClicar(dado, indice);
    });
    return alvo;
  }

  render() {
    if (!this.dados.length) return el('p', { class: 'texto-suave' }, this.vazio);

    const totais = this.dados.map((d) => d.segmentos.reduce((s, seg) => s + (Number(seg.valor) || 0), 0));
    const max = Math.max(...totais, 1);
    const n = this.dados.length;
    const alturaTotal = 220;
    const margemBaixo = 40;
    const margemCima = 20;
    const altPlot = alturaTotal - margemBaixo - margemCima;
    const passo = this.largura / n;
    const larguraBarra = Math.max(16, passo - 10);

    const svg = svgEl('svg', {
      viewBox: `0 0 ${this.largura} ${alturaTotal}`,
      class: 'grafico-barras__svg',
      role: 'img',
      'aria-label': 'Gráfico de barras empilhadas',
    });

    this.dados.forEach((dado, i) => {
      const total = totais[i];
      const xCentro = i * passo + passo / 2;
      const xBarra = xCentro - larguraBarra / 2;
      const descricaoTotal = `${dado.rotulo}: ${this.formatoValor(total)}`;

      const grupo = svgEl('g', { class: 'grafico-barra' });

      let yAcumulado = margemCima + altPlot;
      for (const seg of dado.segmentos) {
        const valor = Number(seg.valor) || 0;
        const altura = max > 0 ? (valor / max) * altPlot : 0;
        const yTopo = yAcumulado - altura;
        const descricaoSegmento = `${dado.rotulo} — ${seg.nome}: ${this.formatoValor(valor)}`;

        grupo.append(svgEl('rect', {
          x: xBarra, y: yTopo, width: larguraBarra, height: Math.max(altura, valor > 0 ? 1 : 0),
          fill: seg.cor, class: 'grafico-barra__valor',
        }, svgEl('title', {}, descricaoSegmento)));

        yAcumulado = yTopo;
      }

      grupo.append(svgEl('text', {
        x: xCentro, y: margemCima + altPlot + 16, 'text-anchor': 'middle', class: 'grafico__rotulo',
      }, truncar(dado.rotulo, 10)));

      grupo.append(svgEl('text', {
        x: xCentro, y: yAcumulado - 4, 'text-anchor': 'middle', class: 'grafico__valor',
      }, this.formatoValor(total)));

      grupo.append(svgEl('rect', {
        x: xBarra, y: margemCima, width: larguraBarra, height: altPlot,
        fill: 'transparent', class: 'grafico-barra__alvo',
      }, svgEl('title', {}, descricaoTotal)));

      svg.append(this.#tornarClicavel(grupo, dado, i, descricaoTotal));
    });

    return svg;
  }
}

function truncar(texto, tamanho) {
  const s = String(texto ?? '');
  return s.length > tamanho ? `${s.slice(0, tamanho - 1)}…` : s;
}
