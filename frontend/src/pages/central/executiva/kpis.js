import { el } from '../../../utils/dom.js';
import { moeda, moedaCompacta, inteiro } from '../../../utils/format.js';
import { botaoAjuda } from '../../../components/ui/Ajuda.js';
import { icone, pct, variacao, barra, faixa, temValor } from './comuns.js';

/**
 * Os 6 KPIs da Central executiva.
 *
 * Todos têm a MESMA anatomia (ícone · rótulo · valor · linha de apoio ·
 * contexto) para terem a mesma altura sem truque de CSS. A cor do selo do
 * ícone não é decorativa: segue a faixa do próprio número, com as réguas que
 * a Central já usava (`faixa()` 98/90 para conformidade; 90/70 para plano e
 * tratativas). Sem número → selo azul neutro, nunca vermelho por ausência.
 */
const TOM = { ok: 'verde', atencao: 'ambar', erro: 'vermelho' };

function kpi({ nomeIcone, tom, rotulo, ajuda, valor, tituloValor, apoio, contexto }) {
  return el('article', { class: 'ce-kpi' }, [
    el('div', { class: 'ce-kpi__topo' }, [
      el('span', { class: `ce-kpi__icone ce-kpi__icone--${tom ?? 'azul'}` }, icone(nomeIcone, { tamanho: 18 })),
      el('h3', { class: 'ce-kpi__rotulo' }, rotulo),
      ajuda ? botaoAjuda({ titulo: rotulo, corpo: ajuda.corpo, formula: ajuda.formula }) : null,
    ]),
    el('strong', { class: 'ce-kpi__valor', title: tituloValor ?? null }, valor),
    el('div', { class: 'ce-kpi__apoio' }, apoio),
    el('p', { class: 'ce-kpi__contexto' }, contexto),
  ]);
}

/** De que bloco da resposta cada KPI depende. */
const BLOCO_DO_KPI = Object.freeze({
  'Conformidade (unidades)': 'conformidade',
  'Não conformidades críticas': 'nao_conformidades',
  'Cumprimento do plano': 'auditorias',
  'Auditorias atrasadas': 'auditorias',
  'Impacto financeiro': 'impacto_financeiro',
});

/**
 * Cada KPI isolado: bloco ausente na resposta (API mais antiga que a tela —
 * aconteceu de verdade, com o container do backend sem reiniciar) ou erro ao
 * montar vira AQUELE card com "—" e "indisponível", e os outros cinco
 * continuam de pé. Nunca um "0" verde por falta de dado.
 */
function seguroCom(d) {
  return (rotulo, montar) => {
    if (d[BLOCO_DO_KPI[rotulo]]) {
      try {
        return montar();
      } catch (erro) {
        console.error(`[Central] KPI "${rotulo}" falhou ao montar:`, erro);
      }
    }
    return kpi({
      nomeIcone: 'alerta', tom: 'azul', rotulo, valor: '—', apoio: null,
      contexto: 'indisponível no momento — tente Atualizar',
    });
  };
}

export function renderKpis(d) {
  const seguro = seguroCom(d);
  // Padrões vazios: um bloco ausente na resposta (API desatualizada) não
  // derruba a fileira — só o KPI que depende dele vira "indisponível".
  const {
    conformidade: conf = {}, nao_conformidades: nc = {}, auditorias: aud = {},
    impacto_financeiro: fin = {},
  } = d;

  // O período anterior "existe" quando teve auditoria finalizada (a mesma
  // base da conformidade): sem ela, "0 críticas antes" seria uma comparação
  // contra o vazio, não contra um período bom.
  const temAnterior = temValor(conf.anterior);
  const criticasAnterior = temAnterior ? nc.criticas_anterior : null;
  const comFinanceiro = temValor(fin.total);

  return el('div', { class: 'ce-kpis', role: 'group', 'aria-label': 'Indicadores principais' }, [
    seguro('Conformidade (unidades)', () => kpi({
      nomeIcone: 'central',
      tom: TOM[faixa(conf.atual, 98, 90)],
      rotulo: 'Conformidade (unidades)',
      ajuda: {
        corpo: ['Unidades certas sobre as unidades envolvidas nas auditorias finalizadas no período: de cada SKU entra o menor valor entre o saldo e o contado (certas) e o maior (envolvidas). Pondera pelas unidades de cada auditoria.'],
        formula: 'Σ menor(contado, saldo) ÷ Σ maior(contado, saldo)',
      },
      valor: pct(conf.atual),
      apoio: variacao({ atual: conf.atual, anterior: conf.anterior, modo: 'pp' }),
      contexto: temValor(conf.atual)
        ? `${inteiro(conf.unidades)} unidades · ${inteiro(conf.auditorias)} auditorias`
        : 'nenhuma auditoria finalizada no período',
    })),
    seguro('Não conformidades críticas', () => kpi({
      nomeIcone: 'alerta',
      tom: nc.criticas > 0 ? 'vermelho' : 'verde',
      rotulo: 'Não conformidades críticas',
      valor: inteiro(nc.criticas),
      apoio: variacao({ atual: nc.criticas, anterior: criticasAnterior, sentido: 'menor_melhor' }),
      contexto: temValor(criticasAnterior)
        ? `no período (vs. ${inteiro(criticasAnterior)} no anterior)`
        : 'críticas no período',
    })),
    seguro('Cumprimento do plano', () => kpi({
      nomeIcone: 'auditoria',
      tom: TOM[faixa(aud.aderencia_plano_percentual, 90, 70)],
      rotulo: 'Cumprimento do plano',
      ajuda: {
        corpo: ['Das auditorias com data prevista dentro do período, quantas já foram iniciadas.'],
        formula: 'iniciadas ÷ planejadas × 100',
      },
      valor: aud.planejadas ? pct(aud.aderencia_plano_percentual) : '—',
      apoio: aud.planejadas
        ? barra(aud.aderencia_plano_percentual, {
          tom: TOM[faixa(aud.aderencia_plano_percentual, 90, 70)] ?? 'azul', rotulo: 'Cumprimento do plano',
        })
        : null,
      contexto: aud.planejadas
        ? `${inteiro(aud.realizadas)} de ${inteiro(aud.planejadas)} planejadas iniciadas`
        : 'nenhuma auditoria prevista no período',
    })),
    seguro('Auditorias atrasadas', () => kpi({
      nomeIcone: 'relogio',
      tom: aud.atrasadas > 0 ? 'ambar' : 'verde',
      rotulo: 'Auditorias atrasadas',
      ajuda: {
        corpo: [
          'Número grande: auditorias abertas hoje com a data prevista já vencida (não depende do período).',
          'Variação: auditorias previstas no período que não começaram até a data prevista, contra o período anterior.',
        ],
      },
      valor: inteiro(aud.atrasadas),
      apoio: variacao({
        atual: aud.tendencia_atraso?.atual, anterior: aud.tendencia_atraso?.anterior, sentido: 'menor_melhor',
      }),
      // O número grande é a fila de HOJE; a variação é de outro universo (as
      // que venceram DENTRO do período) — o contexto diz isso por extenso.
      contexto: temValor(aud.tendencia_atraso?.atual)
        ? `abertas hoje · ${inteiro(aud.tendencia_atraso.atual)} venceram no período`
        : 'abertas e vencidas hoje',
    })),
    seguro('Impacto financeiro', () => kpi({
      nomeIcone: 'moeda',
      tom: 'azul',
      rotulo: 'Impacto financeiro',
      ajuda: {
        corpo: ['Soma, a custo, das faltas e sobras apuradas nas auditorias finalizadas no período (valores absolutos — uma sobra não compensa uma falta).'],
        formula: 'Σ |faltas| + Σ |sobras|',
      },
      // A partir de R$ 1 mi o valor por extenso não cabe no card de 1600px;
      // mesma regra de `moedaCompacta`, com o exato no `title`.
      valor: comFinanceiro
        ? (Math.abs(fin.total) >= 1_000_000 ? moedaCompacta(fin.total) : moeda(fin.total))
        : '—',
      tituloValor: comFinanceiro ? moeda(fin.total) : null,
      apoio: comFinanceiro ? variacao({ atual: fin.total, anterior: fin.anterior, sentido: 'menor_melhor' }) : null,
      contexto: !comFinanceiro
        ? 'nenhuma auditoria finalizada no período'
        : temValor(fin.anterior) ? 'em relação ao período anterior' : 'faltas + sobras no período',
    })),
  ]);
}
