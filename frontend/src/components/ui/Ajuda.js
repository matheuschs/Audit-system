import { el } from '../../utils/dom.js';

/**
 * Botão de ajuda ("?") com balão explicativo — para o card/KPI que precisa
 * dizer de onde o número vem, sem ocupar espaço permanente na tela.
 *
 * `<details>`/`<summary>` nativo, mesma base de `menuBotao.js` (o menu
 * ancorado de "Exportar"): o navegador já resolve teclado (Tab alcança,
 * Enter/Espaço abre) e o toggle, sem framework nenhum.
 *
 * Diferente de `menuBotao.js` no fechamento: aqui o mouse pode entrar no
 * próprio balão (para selecionar o texto) sem ele sumir — fecha só quando o
 * cursor sai da área combinada do botão + balão (`mouseleave`, que não
 * borbulha, por isso o listener fica no próprio elemento). Clique fora, Esc,
 * ou abrir outro "?" continuam fechando — pedido explícito do usuário na
 * validação do mockup ("só aparece quando clicar", depois "quando o cursor
 * fica em cima do balão não some, só quando sai dele").
 *
 * O painel é POSICIONADO EM JS a partir do botão, mesma técnica de
 * `menuBotao.js#posicionar` — e, ao abrir, é MOVIDO para `document.body`
 * (devolvido ao `<details>` ao fechar). Dois motivos, achados os dois na
 * validação visual, nenhum visível lendo o componente isolado:
 *
 * 1. Um card da Central tem `overflow: hidden` (mantém o cockpit sem
 *    rolagem — `styles/pages/central-cockpit.css`); um painel que ficasse
 *    DENTRO do card, mesmo `position: fixed`, continuaria sendo cortado
 *    pelo `overflow` do ancestral se esse ancestral criasse um novo
 *    containing block.
 * 2. E cria: `.metrica--entra` (a animação de entrada dos KPIs,
 *    `dados.css`) usa `animation: ... both`, que MANTÉM o `transform` do
 *    último keyframe aplicado pra sempre (`translateY(0)`, computado como
 *    `matrix(1,0,0,1,0,0)` — identidade visual, mas ainda uma propriedade
 *    `transform` setada). Qualquer `transform` (mesmo sem efeito nenhum)
 *    vira o containing block de todo `position: fixed` descendente — então
 *    o painel ficava fixo relativo ao CARD, não à janela, e meu cálculo
 *    (que mede contra a janela) saía com um deslocamento sistemático
 *    (achado real: 11px de vazamento no celular, 19px de erro no desktop,
 *    sempre a MESMA distância do card até a borda da janela). Mover o
 *    painel para `body` ao abrir elimina a dependência de qualquer CSS
 *    presente ou futuro em qualquer ancestral — não precisa caçar cada
 *    `transform`/`contain`/`filter`/`will-change` do projeto um por um.
 *
 * @param {object} p
 * @param {string} p.titulo   repetido dentro do balão — o rótulo sozinho no
 *                             card às vezes não basta como título do popover.
 * @param {string[]} p.corpo  um `<p>` por item; parágrafos curtos, não um bloco só.
 * @param {string} [p.formula] opcional, mostrado em caixa monoespaçada.
 */
let proximoId = 0;

export function botaoAjuda({ titulo, corpo = [], formula }) {
  const id = `ajuda-${(proximoId += 1)}`;
  const detalhes = el('details', { class: 'ajuda', 'data-id': id });
  const painel = el('div', { class: 'ajuda__painel', role: 'tooltip', 'data-dono': id }, [
    el('p', { class: 'ajuda__titulo' }, titulo),
    ...corpo.map((paragrafo) => el('p', { class: 'ajuda__corpo' }, paragrafo)),
    formula ? el('p', { class: 'ajuda__formula' }, formula) : null,
  ]);
  const botao = el('summary', { class: 'ajuda__botao', 'aria-label': `O que é ${titulo}` }, '?');

  // O painel só entra no DOM (em `body`) quando aberto — ver `aoAbrir`
  // abaixo. Antes disso fica fora da árvore renderizada, sem posição.
  detalhes.append(botao);

  const MARGEM = 8;
  const posicionar = () => {
    const r = botao.getBoundingClientRect();
    const larguraJanela = document.documentElement.clientWidth;
    const alturaJanela = document.documentElement.clientHeight;
    const largura = painel.offsetWidth;

    // Horizontal: tenta alinhar pela direita do botão (painel cresce pra
    // esquerda, o padrão visual); se isso vazar antes do início da tela,
    // alinha pela esquerda do botão (cresce pra direita) em vez disso.
    let esquerda = r.right - largura;
    if (esquerda < MARGEM) esquerda = r.left;
    esquerda = Math.min(esquerda, larguraJanela - largura - MARGEM);
    esquerda = Math.max(esquerda, MARGEM);

    // Vertical: abre abaixo do botão; sem espaço suficiente embaixo (card
    // perto do fim da página), abre acima dele.
    const espacoAbaixo = alturaJanela - r.bottom;
    const abrePraCima = espacoAbaixo < painel.offsetHeight + MARGEM && r.top > painel.offsetHeight + MARGEM;
    const topo = abrePraCima ? r.top - painel.offsetHeight - MARGEM : r.bottom + MARGEM;

    painel.style.left = `${esquerda}px`;
    painel.style.top = `${topo}px`;
    // A setinha aponta pro centro do botão, não pro canto do painel —
    // recalculada toda vez porque `esquerda` muda conforme o lado escolhido.
    painel.style.setProperty('--ajuda-seta-x', `${r.left + r.width / 2 - esquerda}px`);
    detalhes.classList.toggle('ajuda--cima', abrePraCima);
  };

  const aoAbrir = () => {
    if (!detalhes.open) {
      painel.remove();
      return;
    }
    document.body.append(painel);
    // Mede DEPOIS de anexar — `offsetWidth`/`offsetHeight` só existem no
    // layout uma vez que o painel está no DOM e visível. `requestAnimationFrame`
    // (não direto aqui) porque o navegador pode não ter terminado de aplicar
    // o `width`/`max-width` do painel recém-anexado no mesmo tick.
    requestAnimationFrame(posicionar);
  };
  detalhes.addEventListener('toggle', aoAbrir);

  // Rolagem/resize com o balão aberto: reposiciona, senão flutua no lugar
  // antigo (mesma faxina de listener que `menuBotao.js` já faz).
  const aoRolarOuRedimensionar = () => {
    if (!detalhes.isConnected) {
      window.removeEventListener('scroll', aoRolarOuRedimensionar, true);
      window.removeEventListener('resize', aoRolarOuRedimensionar);
      painel.remove();
      return;
    }
    if (detalhes.open) posicionar();
  };
  window.addEventListener('scroll', aoRolarOuRedimensionar, true);
  window.addEventListener('resize', aoRolarOuRedimensionar);

  // `mouseleave` no DETALHES só cobre o botão agora que o painel mora em
  // `body` — precisa de um segundo listener no próprio painel, com a mesma
  // regra de "ainda dentro da área combinada não fecha".
  const aoSairDaArea = (evento) => {
    if (!detalhes.open) return;
    const aindaNaArea = detalhes.contains(evento.relatedTarget) || painel.contains(evento.relatedTarget);
    if (aindaNaArea) return;
    detalhes.open = false;
  };
  detalhes.addEventListener('mouseleave', aoSairDaArea);
  painel.addEventListener('mouseleave', aoSairDaArea);

  return detalhes;
}

/**
 * Fecha qualquer `.ajuda` aberto ao clicar fora, ao abrir outro (só um por
 * vez) ou ao pressionar Esc — um listener por PÁGINA, não por botão, para
 * não empilhar `document.addEventListener` a cada card renderizado (mesma
 * preocupação de vazamento que `menuBotao.js` documenta).
 *
 * "Clicar fora" precisa considerar o painel, que agora mora em `body`, fora
 * da árvore do `<details>` — `.ajuda__painel` tem um `data-dono` apontando
 * pro id do `<details>` dono, verificado aqui.
 *
 * Chamar uma vez por tela que usa `botaoAjuda` (ex. no `aoMontar` da
 * página), nunca por instância de botão.
 */
export function ligarFechamentoGlobalDeAjuda() {
  const fecharTodosMenos = (manter) => {
    document.querySelectorAll('details.ajuda[open]').forEach((d) => {
      if (d !== manter) d.open = false;
    });
  };

  const aoClicar = (evento) => {
    document.querySelectorAll('details.ajuda[open]').forEach((d) => {
      const painel = document.querySelector(`.ajuda__painel[data-dono="${d.dataset.id}"]`);
      const dentro = d.contains(evento.target) || painel?.contains(evento.target);
      if (!dentro) d.open = false;
    });
  };
  const aoAbrir = (evento) => {
    const alvo = evento.target;
    if (alvo.tagName === 'DETAILS' && alvo.classList.contains('ajuda') && alvo.open) {
      fecharTodosMenos(alvo);
    }
  };
  const aoTeclado = (evento) => {
    if (evento.key === 'Escape') fecharTodosMenos(null);
  };

  document.addEventListener('click', aoClicar);
  document.addEventListener('toggle', aoAbrir, true);
  document.addEventListener('keydown', aoTeclado);

  return () => {
    document.removeEventListener('click', aoClicar);
    document.removeEventListener('toggle', aoAbrir, true);
    document.removeEventListener('keydown', aoTeclado);
    // A página que chamou isto pode ser substituída (`limpar()`/recarga de
    // filtro) com um balão aberto — o `<details>` some do DOM nesse
    // momento sem disparar `toggle`, e o painel (em `body`) ficaria órfão.
    // Varredura final por `data-dono` sem `<details>` correspondente.
    document.querySelectorAll('.ajuda__painel').forEach((p) => {
      if (!document.querySelector(`details.ajuda[data-id="${p.dataset.dono}"]`)) p.remove();
    });
  };
}

export default { botaoAjuda, ligarFechamentoGlobalDeAjuda };
