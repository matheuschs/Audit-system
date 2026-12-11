import { el } from '../../utils/dom.js';
import { metrica } from '../ui/Metricas.js';
import { moeda, inteiro } from '../../utils/format.js';

/**
 * Resumo financeiro do encerramento — impacto total e itens com divergência.
 *
 * Os dois números vêm de fontes reais que já existem e funcionam ANTES de
 * finalizar (`resultadoService.indicadores` calcula ao vivo quando
 * `materializado: false`; `resultadoController.resumoDivergencias` sempre
 * calcula ao vivo). Nenhuma fórmula nova, nenhuma comparação com auditoria
 * anterior — o endpoint não compara, e inventar a seta de variação
 * contradiria o próprio valor do relatório: um número que resiste a
 * questionamento não pode vir de lugar nenhum.
 *
 * `reutilizaMetrica` usa o componente `metrica()` (`components/ui/Metricas.js`),
 * o mesmo cartão de KPI da Central — sem `tendencia`, porque não há.
 */
export function resumoFinanceiroAuditoria({ indicadores, resumoDivergencias }) {
  if (!indicadores || !resumoDivergencias) return null;

  // RN-25: líquida e absoluta sempre juntas — a absoluta é o que este
  // resumo mostra como "impacto total" (a líquida esconderia falta e
  // sobra se cancelando, o oposto do que aconteceu de verdade).
  const impactoAbsoluto = Number(indicadores.divergencia_absoluta_custo ?? 0);

  return el('section', { class: 'cartao' }, [
    el('h2', { class: 'cartao__titulo' }, 'Resumo financeiro'),
    el('div', { class: 'enc-resumo-financeiro' }, [
      metrica({
        rotulo: 'Impacto total', valor: moeda(impactoAbsoluto),
        detalhe: 'Divergência absoluta a custo', nomeIcone: 'indicadores',
      }),
      metrica({
        rotulo: 'Itens com divergência', valor: inteiro(resumoDivergencias.contadores.divergentes),
        detalhe: `de ${inteiro(resumoDivergencias.contadores.total)} SKUs apurados`, nomeIcone: 'produto',
      }),
    ]),
  ]);
}

export default { resumoFinanceiroAuditoria };
