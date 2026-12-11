import Component from '../../core/Component.js';
import { el } from '../../utils/dom.js';
import { svgEl, ehNumeroValido, segmentosPath, escalaLinear } from './svgUtil.js';

/**
 * Gráfico de linha com eixos.
 *
 * Cada série pode ter buracos (`null`): a linha quebra no ponto, não
 * interpola por cima — a `tendencia`, por exemplo, só existe a partir da
 * segunda auditoria finalizada.
 *
 * `series`: [{ nome, cor?, tracejado?, valores: (number|null)[], formato? }]
 *
 * ## Interação (opcional, ligada por `interativo`)
 *
 * Passar o mouse ou tocar mostra uma guia vertical e um balão com TODOS os
 * valores daquele ponto. Isso não é enfeite: um gráfico de 90 pontos sem
 * leitura de valor obriga a pessoa a estimar a olho, e estimar a olho é
 * exatamente o que um painel de auditoria não pode pedir.
 *
 * A detecção é por POSIÇÃO no eixo X, não por acerto no ponto desenhado
 * (raio de 3px seria um alvo impossível no celular): qualquer toque na faixa
 * vertical do ponto o seleciona. `pointer*` cobre mouse, toque e caneta com
 * um caminho de código só.
 *
 * `aoClicar(indice)` transforma o ponto em atalho — é como o Dashboard leva
 * do gráfico para a lista que o explica.
 */
export default class LineChart extends Component {
  #svgParaCorrigir = null;
  #textosParaCorrigir = null;

  constructor(props) {
    super(props);
    this.rotulosX = props.rotulosX ?? [];
    this.series = props.series ?? [];
    this.largura = props.largura ?? 640;
    this.altura = props.altura ?? 280;
    this.formatoY = props.formatoY ?? ((v) => String(v));
    this.rotuloVazio = props.rotuloVazio ?? 'Sem dados suficientes para o gráfico.';
    this.interativo = props.interativo ?? false;
    this.aoClicar = props.aoClicar ?? null;
    /**
     * `esticar`: opt-in, `false` por padrão — retrocompatível com todo
     * consumidor existente (`/indicadores` e outras telas dependem do
     * comportamento padrão do SVG, que preserva a proporção do `viewBox`
     * e deixa o CSS controlar a altura via `height: auto`). Quem passa a
     * caixa real via flex (`central-cockpit.css`, `indicadores.css`) ativa
     * isto porque sem `preserveAspectRatio="none"` o SVG sobraria vazio
     * nas bordas quando a caixa real não bate com a proporção do `viewBox`
     * (achado real: card de 230px de altura, gráfico ocupando só ~145px
     * por causa do aspect-ratio). Linhas/eixos já são desenhados em
     * unidades do próprio `viewBox`, então esticar os eixos é seguro — mas
     * a fonte dos `<text>` escalaria junto de forma não-uniforme (achado
     * real: texto "achatado" num card bem mais largo que alto); `aoMontar`
     * corrige isso com um `scale()` inverso calculado na caixa real.
     */
    this.esticar = props.esticar ?? false;
    /**
     * `dominioY: [min, max]` (opcional): fixa o eixo Y — ex. 0–100 para
     * percentual, onde um eixo ajustado aos dados (86–91%) transforma uma
     * variação de 2 p.p. num "V" dramático. Dado fora do domínio alarga o
     * eixo em vez de sumir do gráfico.
     */
    this.dominioY = props.dominioY ?? null;
    /**
     * `conectarBuracos` (opcional, `false` por padrão): liga os pontos válidos
     * por cima dos `null`. O padrão continua sendo QUEBRAR a linha; com dado
     * esparso (uma auditoria a cada poucas semanas) a quebra deixa só pontos
     * soltos e a tendência some. O buraco continua sem marcador — a linha
     * atravessa, nenhum zero é inventado.
     */
    this.conectarBuracos = props.conectarBuracos ?? false;
    /**
     * `aceitarUmPonto` (opcional, `false` por padrão): desenha o gráfico mesmo com um único ponto
     * (um marcador no meio do eixo, sem linha). Sem isso, um ponto só vira "sem dados suficientes".
     */
    this.aceitarUmPonto = props.aceitarUmPonto ?? false;
    /** Texto do balão para o ponto `i` — por padrão, rótulo do eixo X. */
    this.tituloTooltip = props.tituloTooltip ?? ((i) => String(this.rotulosX[i] ?? ''));
  }

  render() {
    const todosValores = this.series
      .flatMap((s) => s.valores)
      .filter(ehNumeroValido)
      .map(Number);

    if (!todosValores.length || this.rotulosX.length < (this.aceitarUmPonto ? 1 : 2)) {
      return el('p', { class: 'texto-suave' }, this.rotuloVazio);
    }

    let min = Math.min(...todosValores);
    let max = Math.max(...todosValores);
    // Série que nunca é negativa (contagem, percentual) não pode ganhar um
    // eixo que desce abaixo de zero: "−1 auditoria" não existe, e o rótulo
    // negativo fazia a linha de baixo parecer um dado, não uma folga.
    const naoNegativa = min >= 0;

    if (this.dominioY) {
      min = Math.min(this.dominioY[0], min);
      max = Math.max(this.dominioY[1], max);
    } else {
      if (min === max) {
        min -= 1;
        max += 1;
      }
      // Folga de 8% acima/abaixo: um ponto exatamente no topo ou no fundo do
      // eixo fica difícil de ler colado na borda do gráfico.
      const folga = (max - min) * 0.08;
      min -= folga;
      max += folga;
      if (naoNegativa) min = Math.max(min, 0);
    }

    // Margem esquerda do tamanho do MAIOR rótulo do eixo Y (≈6.6px por
    // caractere a 11px), não fixa: "R$ 3.363,55" era cortado por 56px fixos.
    // Em gráfico baixo, menos marcas — cinco rótulos em 60px se atropelam.
    const margem = { topo: 12, direita: 16, baixo: 28, esquerda: 56 };
    const NUM_TICKS = this.altura - margem.topo - margem.baixo < 110 ? 2 : 4;
    const maiorRotuloY = Math.max(...Array.from({ length: NUM_TICKS + 1 }, (_, i) =>
      String(this.formatoY(min + ((max - min) * i) / NUM_TICKS)).length));
    margem.esquerda = Math.max(36, Math.ceil(maiorRotuloY * 6.6) + 14);
    const largPlot = this.largura - margem.esquerda - margem.direita;
    const altPlot = this.altura - margem.topo - margem.baixo;

    const n = this.rotulosX.length;
    const passoX = n > 1 ? largPlot / (n - 1) : 0;
    // Um ponto só fica no meio do eixo, não colado na margem esquerda.
    const x = (i) => margem.esquerda + (n > 1 ? i * passoX : largPlot / 2);
    const y = (v) => margem.topo + escalaLinear(v, min, max, altPlot, 0);

    const svg = svgEl('svg', {
      viewBox: `0 0 ${this.largura} ${this.altura}`,
      preserveAspectRatio: this.esticar ? 'none' : null,
      class: 'grafico-linha__svg',
      role: 'img',
      'aria-label': 'Gráfico de evolução',
    });

    // --- grade e eixo Y ---------------------------------------------------
    let rotuloAnterior = null;
    for (let i = 0; i <= NUM_TICKS; i += 1) {
      const valor = min + ((max - min) * i) / NUM_TICKS;
      const py = y(valor);
      svg.append(svgEl('line', {
        x1: margem.esquerda, x2: this.largura - margem.direita, y1: py, y2: py,
        stroke: 'var(--linha)', 'stroke-width': 1,
      }));

      // Numa série de contagem com amplitude pequena (tudo zero, ou 0 e 1),
      // cinco marcas arredondadas viram "0, 0, 1, 1, 1" — três rótulos
      // repetidos que o olho lê como um eixo quebrado. A linha de grade
      // continua; só o rótulo repetido é omitido.
      const rotulo = this.formatoY(valor);
      if (rotulo === rotuloAnterior) continue;
      rotuloAnterior = rotulo;

      svg.append(svgEl('text', {
        x: margem.esquerda - 8, y: py, 'text-anchor': 'end', 'dominant-baseline': 'middle',
        class: 'grafico__rotulo-eixo',
      }, rotulo));
    }

    // --- eixo X: só alguns rótulos, senão eles se sobrepõem ----------------
    const maxRotulos = Math.max(2, Math.floor(largPlot / 70));
    const saltoX = Math.max(1, Math.ceil(n / maxRotulos));

    const indices = [];
    for (let i = 0; i < n; i += saltoX) indices.push(i);
    // O último ponto é sempre rotulado — é a data "de agora", a que mais se
    // procura. Se o anterior estiver colado nele, o anterior cede a vez: dois
    // rótulos sobrepostos não são dois rótulos, são um borrão.
    if (indices[indices.length - 1] !== n - 1) {
      if ((n - 1) - indices[indices.length - 1] < saltoX * 0.6) indices.pop();
      indices.push(n - 1);
    }

    for (const i of indices) {
      // Extremos ancorados para dentro do plot (não centralizados no ponto):
      // com `text-anchor: middle` o primeiro/último rótulo fica metade fora
      // do viewBox — cortado pela margem de só 16px do lado direito.
      let ancora = 'middle';
      if (n > 1 && i === 0) ancora = 'start';
      else if (n > 1 && i === n - 1) ancora = 'end';
      svg.append(svgEl('text', {
        x: x(i), y: this.altura - margem.baixo + 18, 'text-anchor': ancora,
        class: 'grafico__rotulo-eixo',
      }, String(this.rotulosX[i])));
    }

    // --- guia vertical (antes das séries: fica ATRÁS da linha) --------------
    const guia = this.interativo
      ? svgEl('line', {
        y1: margem.topo, y2: margem.topo + altPlot,
        stroke: 'var(--linha-2)', 'stroke-width': 1, 'stroke-dasharray': '3 3',
        class: 'grafico-linha__guia', visibility: 'hidden',
      })
      : null;
    if (guia) svg.append(guia);

    // --- séries -------------------------------------------------------------
    const marcadores = [];
    for (const serie of this.series) {
      const cor = serie.cor ?? 'var(--azul-500)';
      const pontos = serie.valores.map((v, i) =>
        (ehNumeroValido(v) ? { x: x(i), y: y(Number(v)) } : null));

      for (const d of segmentosPath(this.conectarBuracos ? pontos.filter(Boolean) : pontos)) {
        svg.append(svgEl('path', {
          d, fill: 'none', stroke: cor, 'stroke-width': 2,
          'stroke-dasharray': serie.tracejado ? '5 4' : null,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        }));
      }
      // Série com um único ponto válido (a primeira auditoria): sem linha para guiar o olho,
      // o marcador cresce e ganha um anel claro, para não sumir no meio do gráfico.
      const unico = pontos.filter(Boolean).length === 1;
      for (const p of pontos) {
        if (!p) continue;
        svg.append(svgEl('circle', unico
          ? { cx: p.x, cy: p.y, r: 6, fill: cor, stroke: 'var(--surface)', 'stroke-width': 2 }
          : { cx: p.x, cy: p.y, r: 3, fill: cor }));
      }

      if (this.interativo) {
        const destaque = svgEl('circle', {
          r: 5, fill: cor, stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden',
          class: 'grafico-linha__marcador',
        });
        svg.append(destaque);
        marcadores.push({ elemento: destaque, pontos });
      }
    }

    const legenda = this.series.length > 1
      ? el('div', { class: 'grafico__legenda' }, this.series.map((s) =>
        el('span', { class: 'grafico__legenda-item' }, [
          el('span', {
            class: 'grafico__legenda-cor',
            style: { background: s.cor ?? 'var(--azul-500)' },
          }),
          s.nome,
        ])))
      : null;

    if (this.esticar) this.#textosParaCorrigir = [...svg.querySelectorAll('text')];

    if (!this.interativo) {
      const raizSimples = el('div', { class: 'grafico-linha' }, [svg, legenda]);
      if (this.esticar) this.#svgParaCorrigir = svg;
      return raizSimples;
    }

    const balao = el('div', { class: 'grafico-tooltip', hidden: true, role: 'status' });
    const raiz = el('div', { class: 'grafico-linha grafico-linha--interativo' }, [
      el('div', { class: 'grafico-linha__area' }, [svg, balao]),
      legenda,
    ]);

    this.#ligarInteracao({ raiz, svg, balao, guia, marcadores, x, passoX, margem, n });
    if (this.esticar) this.#svgParaCorrigir = svg;
    return raiz;
  }

  /**
   * `esticar` (`preserveAspectRatio="none"`) escala X e Y de forma
   * INDEPENDENTE para caber na caixa real — correto para linhas/eixos (que
   * já são desenhados em unidades do próprio `viewBox`), mas distorce o
   * GLIFO de cada `<text>`, porque a fonte escala junto com os dois eixos
   * (achado real: card bem mais largo que alto faz o texto esticar na
   * horizontal, ficando "achatado"). Corrige medindo a caixa REAL depois de
   * montado no DOM (`aoMontar`, chamado por `Component#mount` após o
   * `append`) e aplicando um `transform: scale()` inverso em cada `<text>`,
   * ancorado no próprio ponto do texto (`translate` antes/depois do
   * `scale`) para a posição não se mover — só a forma da fonte volta ao
   * normal.
   */
  aoMontar() {
    if (!this.#svgParaCorrigir) return;

    // A correção por `scale()` só desfazia a distorção HORIZONTAL: a fonte
    // continuava escalando com a ALTURA da caixa ÷ altura do viewBox (achado
    // na validação visual do redesign: num card de ~520×170px com viewBox
    // 1100×200 os rótulos dos eixos saíam com ~6px, ilegíveis). A solução
    // é redesenhar com o viewBox IGUAL à caixa real em pixels — aí 1 unidade
    // = 1px, a fonte sai exatamente do tamanho do CSS e as margens dos eixos
    // valem o que dizem, em qualquer proporção de card.
    let observado = null;
    const observador = new ResizeObserver(() => ajustar());
    const ajustar = () => {
      const svg = this.#svgParaCorrigir;
      if (!svg || !this.elemento?.isConnected) return;
      const caixa = svg.getBoundingClientRect();
      const largura = Math.round(caixa.width);
      const altura = Math.round(caixa.height);
      if (largura < 120 || altura < 80) return;
      if (largura === this.largura && altura === this.altura) return;

      this.largura = largura;
      this.altura = altura;
      const novo = this.render();
      this.elemento.replaceWith(novo);
      this.elemento = novo;
      if (observado !== this.#svgParaCorrigir) {
        if (observado) observador.unobserve(observado);
        observado = this.#svgParaCorrigir;
        if (observado) observador.observe(observado);
      }
    };

    ajustar();
    observado = this.#svgParaCorrigir;
    if (observado) observador.observe(observado);
    this.aoDestruir(() => observador.disconnect());
  }

  /**
   * Um listener no SVG inteiro, não um por ponto: 90 alvos invisíveis seriam
   * 90 nós a mais no DOM para resolver o mesmo problema que uma conta de
   * regra de três resolve.
   */
  #ligarInteracao({ raiz, svg, balao, guia, marcadores, x, passoX, margem, n }) {
    const area = raiz.querySelector('.grafico-linha__area');
    let selecionado = null;

    const indiceEm = (clientX) => {
      const caixa = svg.getBoundingClientRect();
      if (!caixa.width) return null;
      // O SVG é escalado pelo CSS: converter pixel de tela para unidade de
      // viewBox antes de qualquer conta, senão a guia "anda" fora do cursor
      // em telas estreitas.
      const unidade = (clientX - caixa.left) * (this.largura / caixa.width);
      const bruto = Math.round((unidade - margem.esquerda) / (passoX || 1));
      return Math.min(Math.max(bruto, 0), n - 1);
    };

    const mostrar = (i) => {
      if (i === null || i === selecionado) return;
      selecionado = i;

      guia.setAttribute('x1', x(i));
      guia.setAttribute('x2', x(i));
      guia.setAttribute('visibility', 'visible');

      for (const { elemento, pontos } of marcadores) {
        const p = pontos[i];
        if (!p) {
          elemento.setAttribute('visibility', 'hidden');
          continue;
        }
        elemento.setAttribute('cx', p.x);
        elemento.setAttribute('cy', p.y);
        elemento.setAttribute('visibility', 'visible');
      }

      balao.replaceChildren(
        el('strong', { class: 'grafico-tooltip__titulo' }, this.tituloTooltip(i)),
        ...this.series.map((s) => el('span', { class: 'grafico-tooltip__linha' }, [
          el('span', {
            class: 'grafico__legenda-cor',
            style: { background: s.cor ?? 'var(--azul-500)' },
          }),
          el('span', { class: 'grafico-tooltip__nome' }, s.nome),
          el('span', { class: 'grafico-tooltip__valor' }, formatarValor(s, i)),
        ])),
      );
      balao.hidden = false;

      // Ancorado em porcentagem para acompanhar o redimensionamento sem
      // recalcular nada; o CSS cuida de não deixar o balão sair pela borda.
      const fracao = x(i) / this.largura;
      balao.style.left = `${fracao * 100}%`;
      balao.dataset.lado = fracao > 0.6 ? 'esquerda' : 'direita';
    };

    const esconder = () => {
      selecionado = null;
      balao.hidden = true;
      guia.setAttribute('visibility', 'hidden');
      for (const { elemento } of marcadores) elemento.setAttribute('visibility', 'hidden');
    };

    this.ouvir(area, 'pointermove', (evento) => mostrar(indiceEm(evento.clientX)));
    this.ouvir(area, 'pointerdown', (evento) => {
      const i = indiceEm(evento.clientX);
      mostrar(i);
      if (this.aoClicar && i !== null) this.aoClicar(i);
    });
    this.ouvir(area, 'pointerleave', esconder);

    // Teclado: sem isto o gráfico interativo seria acessível só ao mouse — as
    // setas percorrem os pontos e o balão anuncia o valor (`role="status"`).
    svg.setAttribute('tabindex', '0');
    svg.setAttribute('role', 'application');
    this.ouvir(svg, 'keydown', (evento) => {
      const passo = { ArrowRight: 1, ArrowLeft: -1, Home: -n, End: n }[evento.key];
      if (passo === undefined) return;
      evento.preventDefault();
      const base = selecionado ?? 0;
      mostrar(Math.min(Math.max(base + passo, 0), n - 1));
    });
    this.ouvir(svg, 'blur', esconder);
  }
}

function formatarValor(serie, i) {
  const valor = serie.valores[i];
  if (!ehNumeroValido(valor)) return '—';
  return serie.formato ? serie.formato(Number(valor)) : String(valor);
}
