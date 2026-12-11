import { el } from '../../utils/dom.js';
import { metrica } from '../../components/ui/Metricas.js';
import { moeda, moedaCompacta, percentual } from '../../utils/format.js';

/**
 * Os 5 KPIs do painel, em dois grupos nomeados (acuracidade × divergência
 * financeira). Cada um usa `metrica()`/`selaTendencia()` de
 * `components/ui/Metricas.js` — o mesmo selo da Central, calculado no
 * SERVIDOR (`comparar()`), nunca inferido do sinal do número (é isso que
 * impede uma seta verde em "faltas subiram").
 *
 * "Conformidade geral" saiu: era o mesmo campo e a mesma tendência de
 * "Acuracidade (unidades)", dois cartões para uma só pergunta.
 *
 * Sem auditoria finalizada no recorte, os valores em R$ viram "—" em vez de
 * "R$ 0,00": zero afirmaria um período sem perda, quando o fato é que não
 * houve contagem. Valores abreviados (`moedaCompacta`) com o número exato em
 * `title`, e nenhum rótulo truncado com reticências.
 */
export function renderKpis(totais, tendencias) {
  const semAuditoria = Number(totais.total_auditorias) === 0;
  const dinheiro = (v) => (semAuditoria ? '—' : moedaCompacta(v));
  const dinheiroCheio = (v) => (semAuditoria ? undefined : moeda(v));
  const formatoPp = (v) => `${percentual(v, { casas: 1 })} p.p.`;
  // Sem auditoria não há o que comparar: o selo ("— R$ 0,00") contradiria o
  // "—" do valor, então some junto com ele.
  const comparacao = (t) => (semAuditoria ? null : t);

  return el('div', { class: 'ind-kpis' }, [
    el('section', { class: 'ind-kpis__grupo', 'aria-label': 'Acuracidade do estoque' }, [
      el('h2', { class: 'ind-kpis__titulo' }, 'Acuracidade do estoque'),
      el('div', { class: 'metricas ind-kpis__cartoes' }, [
        metrica({
          rotulo: 'Acuracidade (unidades)',
          valor: percentual(totais.acuracidade_sku_media, { casas: 1 }),
          tendencia: comparacao(tendencias.conformidade),
          formatoTendencia: formatoPp,
          nomeIcone: 'indicadores',
        }),
        metrica({
          rotulo: 'Acuracidade financeira',
          valor: percentual(totais.acuracidade_financeira_media, { casas: 1 }),
          tendencia: comparacao(tendencias.acuracidade_financeira),
          formatoTendencia: formatoPp,
          nomeIcone: 'indicadores',
        }),
      ]),
    ]),
    el('section', { class: 'ind-kpis__grupo', 'aria-label': 'Divergência financeira' }, [
      el('h2', { class: 'ind-kpis__titulo' }, 'Divergência financeira (custo)'),
      el('div', { class: 'metricas ind-kpis__cartoes ind-kpis__cartoes--3' }, [
        metrica({
          rotulo: 'Faltas',
          valor: dinheiro(totais.valor_falta_custo),
          tituloValor: dinheiroCheio(totais.valor_falta_custo),
          tendencia: comparacao(tendencias.valor_falta),
          formatoTendencia: (v) => moeda(v),
          modificador: 'erro',
          nomeIcone: 'alerta',
        }),
        metrica({
          rotulo: 'Sobras',
          valor: dinheiro(totais.valor_sobra_custo),
          tituloValor: dinheiroCheio(totais.valor_sobra_custo),
          tendencia: comparacao(tendencias.valor_sobra),
          formatoTendencia: (v) => moeda(v),
          modificador: 'atencao',
          nomeIcone: 'alerta',
        }),
        metrica({
          rotulo: 'Divergência absoluta',
          valor: dinheiro(totais.divergencia_absoluta_custo),
          tituloValor: dinheiroCheio(totais.divergencia_absoluta_custo),
          tendencia: comparacao(tendencias.divergencia_absoluta),
          formatoTendencia: (v) => moeda(v),
          modificador: 'erro',
          nomeIcone: 'alerta',
        }),
      ]),
    ]),
  ]);
}

export default { renderKpis };
