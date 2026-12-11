import Component from '../../core/Component.js';
import { svgEl, ehNumeroValido, escalaLinear } from './svgUtil.js';

/**
 * Linha de tendência compacta — sem eixos, sem rótulos, sem grade.
 *
 * Feita para caber dentro de um cartão de métrica ou de uma célula de
 * tabela: `viewBox` sem `width`/`height` fixos, então o tamanho final é
 * inteiramente decidido pelo CSS do contêiner (`.sparkline`).
 *
 * `pontos`: number[] — `null`/`undefined` quebra a linha nesse ponto em vez
 * de interpolar por cima do buraco.
 *
 * `area` (opt-in, `false` por padrão — retrocompatível com todo consumidor
 * existente): preenche sob a linha, como no mockup. Não usa `segmentosPath`
 * de `svgUtil` (que devolve só a STRING do path) porque a área precisa dos
 * PONTOS do segmento para fechar o polígono nas duas pontas — por isso o
 * traçado é refeito aqui em vez de alterar `svgUtil`, que `LineChart` também
 * usa e não tem por que ganhar essa forma.
 */
export default class Sparkline extends Component {
  constructor(props) {
    super(props);
    this.pontos = props.pontos ?? [];
    this.largura = props.largura ?? 120;
    this.altura = props.altura ?? 32;
    this.cor = props.cor ?? 'var(--azul-500)';
    this.rotulo = props.rotulo ?? 'Tendência';
    this.area = props.area ?? false;
  }

  render() {
    const { pontos, largura, altura, cor, area } = this;

    const svg = svgEl('svg', {
      viewBox: `0 0 ${largura} ${altura}`,
      preserveAspectRatio: 'none',
      class: 'sparkline',
      role: 'img',
      'aria-label': this.rotulo,
    });

    const validos = pontos.filter(ehNumeroValido).map(Number);
    if (validos.length < 2) return svg;

    const min = Math.min(...validos);
    const max = Math.max(...validos);
    const passo = pontos.length > 1 ? largura / (pontos.length - 1) : 0;

    const xy = pontos.map((v, i) => (ehNumeroValido(v)
      ? { x: i * passo, y: escalaLinear(Number(v), min, max, altura - 2, 2) }
      : null));

    // Um segmento por trecho contínuo de pontos válidos — mesmo critério de
    // `segmentosPath`, mas guardando os PONTOS (não só a string) para a área
    // poder fechar o polígono descendo até a base.
    const segmentos = [];
    let atual = [];
    for (const p of xy) {
      if (!p) {
        if (atual.length > 1) segmentos.push(atual);
        atual = [];
        continue;
      }
      atual.push(p);
    }
    if (atual.length > 1) segmentos.push(atual);

    for (const seg of segmentos) {
      const linha = seg.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
        .join(' ');

      if (area) {
        const primeiro = seg[0];
        const ultimo = seg[seg.length - 1];
        svg.append(svgEl('path', {
          d: `${linha} L ${ultimo.x.toFixed(2)} ${altura} L ${primeiro.x.toFixed(2)} ${altura} Z`,
          fill: cor,
          'fill-opacity': 0.12,
          stroke: 'none',
        }));
      }

      svg.append(svgEl('path', {
        d: linha,
        fill: 'none',
        stroke: cor,
        'stroke-width': 2,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }));
    }

    return svg;
  }
}
