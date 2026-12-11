import { el } from '../../utils/dom.js';
import GaugeArc from '../../components/charts/GaugeArc.js';
import { data as formatarData, dataHora, inteiro } from '../../utils/format.js';
import { ETAPAS, etapaAtual } from './detalheTrilha.js';
import { temContagemAtiva } from './detalheContagemRegras.js';

/**
 * "Progresso do ciclo" — card central com o arco/donut.
 *
 * Duas fontes de verdade, mesma ordem de prioridade que já regia
 * `#renderContagem` antes desta tela ser recomposta:
 *
 * 1. Se `podeVerProgressoReal` (permissão `auditoria.contar`) E o status tem
 *    contagem ativa/recém-fechada: usa o PERCENTUAL REAL de
 *    `GET .../contagem/progresso` — decisão deliberada de manter a
 *    restrição de hoje, sem ampliar quem vê o número ao vivo.
 * 2. Senão: mostra a ETAPA do ciclo (1 de 5, 2 de 5…), sem percentual —
 *    mesma honestidade que a T09 já pratica na coluna Progresso: "etapa"
 *    não é "% de itens".
 *
 * O arco só aparece quando há percentual REAL — um arco de 0-100% para
 * "estou na etapa 3 de 5" seria uma coincidência numérica sem significado.
 */
export function detalheProgresso({ auditoria, progresso, podeVerProgressoReal }) {
  const etapa = etapaAtual(auditoria.status);
  const nomeEtapa = etapa > 0 ? ETAPAS[etapa - 1] : 'Interrompida';
  const temProgressoReal = podeVerProgressoReal && progresso
    && temContagemAtiva(auditoria.status);

  const corpo = temProgressoReal
    ? el('div', { class: 'aud-det__progresso-real' }, [
        montarArco(progresso),
        el('div', { class: 'aud-det__progresso-legenda' }, [
          el('span', { class: 'aud-det__progresso-etapa' }, `${nomeEtapa} · etapa ${etapa} de ${ETAPAS.length}`),
          el('span', { class: 'sub' },
            `${inteiro(progresso.skus_contados)} de ${inteiro(progresso.skus_esperados)} SKUs contados`),
          progresso.ultima_leitura_em
            ? el('span', { class: 'sub' }, `Última leitura ${dataHora(progresso.ultima_leitura_em)}`)
            : null,
        ]),
      ])
    : el('div', { class: 'aud-det__progresso-etapa-so' }, [
        el('strong', { class: 'aud-det__progresso-numero' }, `${etapa || 0}/${ETAPAS.length}`),
        el('span', { class: 'aud-det__progresso-legenda-so' }, [
          el('span', {}, nomeEtapa),
          el('span', { class: 'sub' },
            auditoria.status === 'CANCELADA'
              ? 'Auditoria cancelada'
              : podeVerProgressoReal
                ? 'Sem contagem ativa no momento'
                : 'Percentual de contagem visível para quem está auditando'),
        ]),
      ]);

  return el('section', { class: 'cartao aud-det__progresso' }, [
    el('h2', { class: 'cartao__titulo' }, 'Progresso do ciclo'),
    el('p', { class: 'sub aud-det__progresso-sub' }, `Prevista para ${formatarData(auditoria.data_prevista)}`),
    corpo,
    // Trilha das 5 etapas: mostra onde o ciclo está sem inventar percentual.
    el('ol', { class: 'aud-det__etapas', 'aria-label': 'Etapas do ciclo da auditoria' },
      ETAPAS.map((rotulo, i) => el('li', {
        class: 'aud-det__etapas-item',
        dataset: { estado: i + 1 < etapa ? 'concluido' : i + 1 === etapa ? 'atual' : 'futuro' },
        'aria-current': i + 1 === etapa ? 'step' : null,
      }, [el('i', { 'aria-hidden': 'true' }), el('span', {}, rotulo)]))),
  ]);
}

/** `GaugeArc` é `Component`, não `el()` puro — precisa ser instanciado e
 * montado num container. */
function montarArco(progresso) {
  const container = el('div', { class: 'aud-det__arco' });
  const arco = new GaugeArc({
    valor: progresso.percentual, tamanho: 108, espessura: 10, cor: 'var(--azul-500)',
    rotulo: `${progresso.percentual}% concluído`,
  });
  arco.mount(container);
  container.append(el('strong', { class: 'aud-det__arco-valor' }, `${inteiro(progresso.percentual)}%`));
  return container;
}

export default { detalheProgresso };
