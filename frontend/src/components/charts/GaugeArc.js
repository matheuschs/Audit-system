import Component from '../../core/Component.js';
import { svgEl } from './svgUtil.js';

/**
 * Arco de progresso 0-100% — mesma técnica de `stroke-dasharray` que
 * `DonutChart.js` já usa para fatias de participação, só que para um único
 * valor. Pensado para caber pequeno dentro de um cartão de KPI (as duas
 * métricas de acuracidade já são 0-100%, sem precisar de dado novo).
 */
export default class GaugeArc extends Component {
  constructor(props) {
    super(props);
    this.valor = Math.max(0, Math.min(100, Number(props.valor) || 0));
    this.tamanho = props.tamanho ?? 44;
    this.espessura = props.espessura ?? 5;
    this.cor = props.cor ?? 'var(--azul-500)';
    this.rotulo = props.rotulo ?? `${this.valor}%`;
  }

  render() {
    const raio = (this.tamanho - this.espessura) / 2;
    const centro = this.tamanho / 2;
    const circunferencia = 2 * Math.PI * raio;
    const comprimento = (this.valor / 100) * circunferencia;

    return svgEl('svg', {
      viewBox: `0 0 ${this.tamanho} ${this.tamanho}`,
      width: this.tamanho,
      height: this.tamanho,
      class: 'grafico-arco',
      role: 'img',
      'aria-label': this.rotulo,
    }, [
      svgEl('circle', {
        cx: centro, cy: centro, r: raio, fill: 'none',
        stroke: 'var(--linha)', 'stroke-width': this.espessura,
      }),
      svgEl('circle', {
        cx: centro, cy: centro, r: raio, fill: 'none',
        stroke: this.cor, 'stroke-width': this.espessura, 'stroke-linecap': 'round',
        'stroke-dasharray': `${comprimento} ${Math.max(circunferencia - comprimento, 0)}`,
        transform: `rotate(-90 ${centro} ${centro})`,
      }),
    ]);
  }
}
