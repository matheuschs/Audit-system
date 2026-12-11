import Component from '../../core/Component.js';
import { el } from '../../utils/dom.js';
import { svgEl } from './svgUtil.js';

/**
 * Barras horizontais (padrão) ou verticais.
 *
 * Horizontal é o padrão porque a maioria dos usos aqui tem rótulos longos
 * (nome de motivo de divergência, nome de criticidade) — texto horizontal
 * cabe, texto vertical embaixo de uma barra fina não.
 *
 * `dados`: [{ rotulo, valor, cor?, detalhe?, valorTexto? }]. Sem `cor`, cai na
 * cor padrão — a distribuição por criticidade traz `cor_hex` da própria API
 * (já é uma cor real de configuração, não um token), o resto usa a paleta
 * padrão do app. `valorTexto` sobrepõe o rótulo do valor quando o número
 * plotado e o número lido diferem (ver nota no corpo).
 *
 * `aoClicar(dado, indice)` transforma cada barra em atalho para o detalhe
 * correspondente. Quando existe, a barra ganha alvo de clique próprio, foco
 * de teclado e `role="button"` — um `<rect>` clicável sem isso seria
 * inalcançável para quem navega por teclado.
 */
export default class BarChart extends Component {
  constructor(props) {
    super(props);
    this.dados = props.dados ?? [];
    this.orientacao = props.orientacao ?? 'horizontal';
    this.largura = props.largura ?? 480;
    this.alturaBarra = props.alturaBarra ?? 26;
    this.espacamento = props.espacamento ?? 10;
    this.formatoValor = props.formatoValor ?? ((v) => String(v));
    this.corPadrao = props.corPadrao ?? 'var(--azul-500)';
    this.margemRotulo = props.margemRotulo ?? 140;
    // Espaço reservado à direita da barra para o valor não ser cortado pelo
    // viewBox quando a barra é a maior do conjunto (larguraBarra == largPlot,
    // valor começaria a ~2px da borda) — achado real via captura de tela.
    this.margemValor = props.margemValor ?? 48;
    this.vazio = props.vazio ?? 'Sem dados para exibir.';
    this.aoClicar = props.aoClicar ?? null;
    // Truncamento do rótulo horizontal: por padrão, derivado de
    // `margemRotulo` (± 6.5px por caractere na fonte de 11px de
    // `.grafico__rotulo`), não um número fixo — um `margemRotulo` maior
    // (cartão mais largo) tinha o MESMO corte de 22 caracteres de um cartão
    // estreito, cortando nomes de loja bem antes da borda disponível
    // (achado real: "código — nome da loja" cortado mesmo com espaço de
    // sobra no cartão). `maxCaracteresRotulo` continua disponível para quem
    // quiser um valor exato em vez do derivado.
    this.maxCaracteresRotulo = props.maxCaracteresRotulo ?? Math.max(10, Math.floor(this.margemRotulo / 6.5));
    // Só usado em `orientacao: 'vertical'`. Padrão 220 é pensado pra um
    // cartão "quadrado"; num cartão largo e baixo (grade sem scroll,
    // 1366px — ~260×80px de proporção real) o viewBox quase quadrado força
    // `width:100%; height:auto` a pedir muito mais altura do que a linha do
    // grid tem, e o flexbox devolve uma fração ínfima dela (achado real:
    // 220 de viewBox virando 9px renderizados). Quem chama num contexto
    // baixo/largo pode passar um valor menor.
    this.alturaTotalVertical = props.alturaTotalVertical ?? 220;
  }

  /**
   * A faixa inteira da linha vira o alvo, não só o retângulo colorido: uma
   * barra de valor baixo tem 2px de largura, e mirar 2px no celular não é
   * uma interação, é um teste de pontaria.
   */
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
    return this.orientacao === 'vertical' ? this.#renderVertical() : this.#renderHorizontal();
  }

  /**
   * Barra HORIZONTAL redesenhada na largura real do contêiner (1 unidade do
   * viewBox = 1px). Sem isto o SVG de 480 unidades escalava para a largura
   * do card e a fonte do rótulo encolhia junto — num card de ~250px o texto
   * de 11px saía com ~6px (achado na validação visual do redesign). A
   * margem do rótulo acompanha, limitada a 45% da largura, para a barra
   * nunca sumir em card estreito.
   */
  aoMontar() {
    if (this.orientacao === 'vertical' || !this.dados.length) return;
    const margemOriginal = this.margemRotulo;
    const caracteresOriginais = this.maxCaracteresRotulo;
    const ajustar = () => {
      const pai = this.elemento?.parentElement;
      if (!pai || !this.elemento.isConnected) return;
      const largura = Math.round(pai.getBoundingClientRect().width);
      if (largura < 160 || largura === this.largura) return;
      this.largura = largura;
      this.margemRotulo = Math.min(margemOriginal, Math.round(largura * 0.45));
      this.maxCaracteresRotulo = Math.min(caracteresOriginais, Math.max(10, Math.floor(this.margemRotulo / 6.5)));
      const novo = this.render();
      this.elemento.replaceWith(novo);
      this.elemento = novo;
    };
    ajustar();
    const pai = this.elemento?.parentElement;
    if (!pai) return;
    const observador = new ResizeObserver(() => ajustar());
    observador.observe(pai);
    this.aoDestruir(() => observador.disconnect());
  }

  #renderHorizontal() {
    const max = Math.max(...this.dados.map((d) => Number(d.valor) || 0), 1);
    const n = this.dados.length;
    const altura = n * (this.alturaBarra + this.espacamento) + this.espacamento;
    const largPlot = this.largura - this.margemRotulo - this.margemValor;

    const svg = svgEl('svg', {
      viewBox: `0 0 ${this.largura} ${altura}`,
      class: 'grafico-barras__svg',
      role: 'img',
      'aria-label': 'Gráfico de barras',
    });

    this.dados.forEach((d, i) => {
      const valor = Number(d.valor) || 0;
      const larguraBarra = max > 0 ? (valor / max) * largPlot : 0;
      const yTopo = this.espacamento + i * (this.alturaBarra + this.espacamento);
      const yMeio = yTopo + this.alturaBarra / 2;
      // `valorTexto` existe para o caso em que o número plotado e o número
      // LIDO não são a mesma coisa: "sem dado" precisa desenhar barra zero e
      // escrever "—", porque escrever "0s" afirmaria que a tarefa foi
      // instantânea.
      const texto = d.valorTexto ?? this.formatoValor(valor);
      const descricao = `${d.rotulo}: ${texto}${d.detalhe ? ` — ${d.detalhe}` : ''}`;

      const grupo = svgEl('g', { class: 'grafico-barra' });

      // Trilho de fundo: dá noção de escala (quanto falta para o máximo) e
      // serve de alvo de clique com a linha inteira.
      grupo.append(svgEl('rect', {
        x: this.margemRotulo, y: yTopo, width: largPlot, height: this.alturaBarra,
        rx: 3, fill: 'var(--surface-2)', class: 'grafico-barra__trilho',
      }));

      grupo.append(svgEl('text', {
        x: this.margemRotulo - 8, y: yMeio, 'text-anchor': 'end', 'dominant-baseline': 'middle',
        class: 'grafico__rotulo',
      }, truncar(d.rotulo, this.maxCaracteresRotulo)));

      grupo.append(svgEl('rect', {
        x: this.margemRotulo, y: yTopo, width: Math.max(larguraBarra, 2), height: this.alturaBarra,
        rx: 3, fill: d.cor ?? this.corPadrao, class: 'grafico-barra__valor',
      }, svgEl('title', {}, descricao)));

      grupo.append(svgEl('text', {
        x: this.margemRotulo + larguraBarra + 6, y: yMeio, 'dominant-baseline': 'middle',
        class: 'grafico__valor',
      }, texto));

      // Alvo transparente por cima de tudo: o clique não muda conforme a
      // pessoa acerte o texto, o trilho ou a barra.
      grupo.append(svgEl('rect', {
        x: 0, y: yTopo, width: this.largura, height: this.alturaBarra,
        fill: 'transparent', class: 'grafico-barra__alvo',
      }, svgEl('title', {}, descricao)));

      svg.append(this.#tornarClicavel(grupo, d, i, descricao));
    });

    return svg;
  }

  #renderVertical() {
    const max = Math.max(...this.dados.map((d) => Number(d.valor) || 0), 1);
    const n = this.dados.length;
    const alturaTotal = this.alturaTotalVertical;
    const margemBaixo = 40;
    const margemCima = 20;
    const altPlot = alturaTotal - margemBaixo - margemCima;
    const passo = this.largura / n;
    const larguraBarra = Math.max(16, passo - this.espacamento);

    const svg = svgEl('svg', {
      viewBox: `0 0 ${this.largura} ${alturaTotal}`,
      class: 'grafico-barras__svg',
      role: 'img',
      'aria-label': 'Gráfico de barras',
    });

    this.dados.forEach((d, i) => {
      const valor = Number(d.valor) || 0;
      const alturaBarra = max > 0 ? (valor / max) * altPlot : 0;
      const xCentro = i * passo + passo / 2;
      const xBarra = xCentro - larguraBarra / 2;
      const yTopo = margemCima + (altPlot - alturaBarra);
      // `valorTexto` existe para o caso em que o número plotado e o número
      // LIDO não são a mesma coisa: "sem dado" precisa desenhar barra zero e
      // escrever "—", porque escrever "0s" afirmaria que a tarefa foi
      // instantânea.
      const texto = d.valorTexto ?? this.formatoValor(valor);
      const descricao = `${d.rotulo}: ${texto}${d.detalhe ? ` — ${d.detalhe}` : ''}`;

      const grupo = svgEl('g', { class: 'grafico-barra' });

      grupo.append(svgEl('rect', {
        x: xBarra, y: yTopo, width: larguraBarra, height: Math.max(alturaBarra, 1),
        rx: 3, fill: d.cor ?? this.corPadrao, class: 'grafico-barra__valor',
      }, svgEl('title', {}, descricao)));

      grupo.append(svgEl('text', {
        x: xCentro, y: margemCima + altPlot + 16, 'text-anchor': 'middle', class: 'grafico__rotulo',
      }, truncar(d.rotulo, 10)));

      grupo.append(svgEl('text', {
        x: xCentro, y: yTopo - 4, 'text-anchor': 'middle', class: 'grafico__valor',
      }, texto));

      grupo.append(svgEl('rect', {
        x: xBarra, y: margemCima, width: larguraBarra, height: altPlot,
        fill: 'transparent', class: 'grafico-barra__alvo',
      }, svgEl('title', {}, descricao)));

      svg.append(this.#tornarClicavel(grupo, d, i, descricao));
    });

    return svg;
  }
}

function truncar(texto, tamanho) {
  const s = String(texto ?? '');
  return s.length > tamanho ? `${s.slice(0, tamanho - 1)}…` : s;
}
