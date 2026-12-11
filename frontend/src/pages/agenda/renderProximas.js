import { el } from '../../utils/dom.js';
import { secao, vazio } from '../../components/ui/Metricas.js';
import { linhaEvento } from '../../components/ui/calendarioGrades.js';

/**
 * "Próximas auditorias" — lista complementar ao calendário, já ordenada da
 * mais próxima para a mais distante (o backend devolve nessa ordem, até 8).
 * Mesma linha visual de `linhaEvento` usada dentro do calendário, para a
 * página inteira falar um vocabulário só.
 *
 * "Ver todas →" manda para a listagem de verdade (Auditorias, com busca e
 * filtros) — mesmo padrão que "Últimas auditorias" já usa na Central
 * (`renderUltimasAuditorias.js`), não uma segunda paginação aqui dentro.
 *
 * Quantidade visível é ADAPTATIVA no modo sem-scroll da Agenda (≥1280px,
 * `agenda.css`): em vez de hardcodar "3 em notebook, 6 em Full HD", um
 * `ResizeObserver` no próprio container mede quantos itens cabem de verdade
 * na altura que sobrou e esconde o resto — a MESMA lista serve qualquer
 * altura de tela sem numeração por breakpoint. Abaixo de 1280px (scroll de
 * página normal) todos os itens ficam visíveis, sem observer nenhum.
 */
export function renderProximas(proximas, { aoClicarEvento, aoNavegar }) {
  const lista = proximas.length
    ? el('ol', { class: 'agenda-lista' }, proximas.map((e) => linhaEvento(e, aoClicarEvento)))
    : null;

  const contadorOcultos = el('span', { class: 'proximas__ocultos', hidden: true });
  const botaoVerTodas = proximas.length
    ? el('button', {
        class: 'btn btn--secundario btn--pequeno', type: 'button',
        onclick: () => aoNavegar('/auditorias'),
      }, ['Ver todas', contadorOcultos])
    : null;

  const elemento = secao({
    id: 'proximas-auditorias',
    titulo: 'Próximas auditorias',
    acao: botaoVerTodas,
    corpo: lista ?? vazio('Nenhuma auditoria futura no seu escopo.'),
  });

  if (lista) ajustarQuantidadeVisivel(elemento, lista, contadorOcultos);

  return elemento;
}

/**
 * `ResizeObserver` no `<ol>`: sempre que a altura disponível mudar (entrar
 * no modo sem-scroll, redimensionar a janela, o cabeçalho da página medir
 * outra altura), esconde os `<li>` que não cabem inteiros e atualiza
 * "Ver todas" com quantos ficaram de fora. Some sozinho quando a seção sai
 * do DOM — `agenda-lista`/`secao()` não expõem lifecycle próprio, então o
 * único sinal seguro de "acabou" é o observer nunca mais disparar depois de
 * o elemento sumir (não vaza: `ResizeObserver` não retém o nó removido).
 */
function ajustarQuantidadeVisivel(secaoEl, lista, contadorOcultos) {
  const itens = [...lista.children];
  if (!itens.length) return;

  // `gap: var(--e-2)` de `.agenda-lista` (8px) — somado à altura de cada
  // item para decidir se o PRÓXIMO ainda cabe, não só o atual.
  const ALTURA_GAP = 8;

  const recalcular = () => {
    const disponivel = lista.clientHeight;
    // Sem altura mensurável (scroll normal, `<1280px`, ou ainda não
    // renderizado): mostra tudo — é o mesmo estado de antes desta mudança.
    if (!disponivel) {
      for (const item of itens) item.hidden = false;
      contadorOcultos.hidden = true;
      return;
    }

    let usados = 0;
    let visiveis = 0;
    for (const item of itens) {
      item.hidden = false;
      const altura = item.offsetHeight + ALTURA_GAP;
      if (usados + altura > disponivel && visiveis > 0) {
        item.hidden = true;
      } else {
        usados += altura;
        visiveis += 1;
      }
    }

    const ocultos = itens.length - visiveis;
    contadorOcultos.hidden = ocultos === 0;
    contadorOcultos.textContent = ocultos > 0 ? ` (+${ocultos})` : '';
  };

  const observer = new ResizeObserver(recalcular);
  observer.observe(lista);
  // Cabeçalho da coluna (`.central-secao__topo`) também afeta quanto sobra
  // para a lista, mas não é filho dela — observar o cartão inteiro cobre
  // esse caso (mudança de largura da coluna, que reflui o texto e muda a
  // altura do topo, mesmo sem a lista em si mudar de tamanho).
  observer.observe(secaoEl);
}

export default { renderProximas };
