import { el } from '../../utils/dom.js';
import { moeda, moedaCompacta, percentual } from '../../utils/format.js';
import LineChart from '../../components/charts/LineChart.js';
import { vazio } from '../../components/ui/Metricas.js';
import { cartao, dimensoesGrafico, leitura, montar, rotuloInstante } from './comuns.js';

/**
 * Aba "Financeiro": faltas × sobras no tempo e a composição do impacto.
 */

function cartaoEvolucao({ granularidade, pontos }) {
  const titulo = 'Evolução da divergência financeira';
  if (pontos.length === 0) return cartao(titulo, vazio('Sem divergência financeira registrada no período.'));

  // Duas linhas, nunca o saldo líquido (RN-25): falta e sobra se leem
  // separadas, e netá-las esconderia os dois componentes.
  const grafico = new LineChart({
    rotulosX: pontos.map((p) => rotuloInstante(p.instante, granularidade)),
    series: [
      { nome: 'Faltas', cor: 'var(--falta)', formato: moeda, valores: pontos.map((p) => Number(p.valor_falta_custo)) },
      { nome: 'Sobras', cor: 'var(--sobra)', formato: moeda, valores: pontos.map((p) => Number(p.valor_sobra_custo)) },
    ],
    formatoY: (v) => moedaCompacta(v),
    rotuloVazio: 'Sem divergência financeira registrada no período.',
    aceitarUmPonto: true,
    interativo: true,
    ...dimensoesGrafico(),
  });
  return cartao(titulo, montar(grafico));
}

function cartaoComposicao({ falta, sobra, total }) {
  const titulo = 'Composição do impacto';
  if (total <= 0) return cartao(titulo, vazio('Sem divergência financeira no período.'));

  const pF = (falta / total) * 100;
  const pS = (sobra / total) * 100;

  return cartao(titulo, el('div', { class: 'ind-composicao' }, [
    el('div', {
      class: 'ind-composicao__barra',
      role: 'img',
      'aria-label': `Faltas ${percentual(pF, { casas: 1 })}, sobras ${percentual(pS, { casas: 1 })}`,
    }, [
      el('span', { class: 'ind-composicao__fatia ind-composicao__fatia--falta', style: { width: `${pF}%` } }),
      // Piso de 0,6%: uma sobra de 2% ainda precisa aparecer na barra.
      el('span', { class: 'ind-composicao__fatia ind-composicao__fatia--sobra', style: { width: `${Math.max(pS, 0.6)}%` } }),
    ]),
    el('dl', { class: 'ind-composicao__lista' }, [
      ...[
        ['Faltas (perdas)', falta, pF, 'falta'],
        ['Sobras (ganhos)', sobra, pS, 'sobra'],
      ].map(([rotulo, valor, parte, modo]) => el('div', { class: 'ind-composicao__linha' }, [
        el('dt', {}, [el('span', { class: `ind-ponto ind-ponto--${modo}` }), rotulo]),
        el('dd', {}, [
          el('strong', {}, moeda(valor)),
          el('span', { class: 'ind-composicao__parte' }, percentual(parte, { casas: 1 })),
        ]),
      ])),
      el('div', { class: 'ind-composicao__linha ind-composicao__linha--total' }, [
        el('dt', {}, 'Divergência absoluta'),
        el('dd', {}, el('strong', {}, moeda(total))),
      ]),
    ]),
  ]));
}

export function renderFinanceiro(dados) {
  const falta = Number(dados.totais.valor_falta_custo);
  const sobra = Number(dados.totais.valor_sobra_custo);
  const total = falta + sobra;

  const texto = total > 0
    ? `As faltas respondem por ${percentual((falta / total) * 100, { casas: 0 })} da divergência absoluta (${moeda(total)}); `
      + `as sobras, por ${percentual((sobra / total) * 100, { casas: 0 })}.`
    : 'Nenhuma divergência financeira registrada no período.';

  return el('div', { class: 'ind-pilha' }, [
    leitura(texto),
    el('div', { class: 'ind-grade ind-grade--2-1' }, [
      cartaoEvolucao(dados.evolucao_divergencia_financeira),
      cartaoComposicao({ falta, sobra, total }),
    ]),
  ]);
}

export default { renderFinanceiro };
