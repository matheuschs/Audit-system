import { el, limpar } from '../../utils/dom.js';
import { percentual } from '../../utils/format.js';
import LineChart from '../../components/charts/LineChart.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { vazio } from '../../components/ui/Metricas.js';
import { cartao, dimensoesGrafico, montar, rotuloInstante } from './comuns.js';

/**
 * Evolução da conformidade da rede — o gráfico que saiu da Central.
 *
 * Mora aqui por responsabilidade: a Central mostra o NÚMERO e a variação
 * ("82%, ↑4,2%") e manda para cá; a ANÁLISE da série é desta tela.
 *
 * A janela NÃO é escolhida aqui dentro: acompanha o período da página (chips
 * do cabeçalho). Antes o cartão tinha o próprio seletor de 7 dias a 12 meses,
 * e os KPIs e o gráfico podiam contar histórias de recortes diferentes.
 *
 * Estado próprio (`definirEstado`) porque a série é uma requisição à parte —
 * ela recarrega sem refazer o painel inteiro.
 */

function grafico(dados) {
  const series = [{
    nome: 'Acuracidade (unidades)',
    cor: 'var(--serie-1)',
    formato: (v) => percentual(v, { casas: 1 }),
    valores: dados.pontos.map((p) => p.conformidade),
  }];
  if (dados.pontos.some((p) => p.conformidade_financeira !== null && p.conformidade_financeira !== undefined)) {
    series.push({
      nome: 'Acuracidade financeira',
      cor: 'var(--serie-4)',
      formato: (v) => percentual(v, { casas: 1 }),
      valores: dados.pontos.map((p) => p.conformidade_financeira),
    });
  }
  if (dados.pontos.some((p) => p.tendencia !== null)) {
    // Tracejada e em cinza-texto, não numa cor de série: é uma reta de
    // referência derivada da própria Acuracidade (unidades), não uma terceira
    // grandeza medida — cor de série aqui sugeriria um dado novo.
    series.push({
      nome: 'Tendência',
      cor: 'var(--texto-3)',
      tracejado: true,
      formato: (v) => percentual(v, { casas: 1 }),
      valores: dados.pontos.map((p) => p.tendencia),
    });
  }

  return montar(new LineChart({
    rotulosX: dados.pontos.map((p) => rotuloInstante(p.instante, dados.granularidade)),
    series,
    formatoY: (v) => percentual(v, { casas: 0 }),
    // Eixo fixo em 0–100%: um eixo ajustado aos dados (86–91%) transforma
    // 2 p.p. num "V" dramático.
    dominioY: [0, 100],
    rotuloVazio: 'Nenhuma auditoria finalizada neste período.',
    // A evolução aparece desde a primeira auditoria finalizada: um período só vira um ponto.
    aceitarUmPonto: true,
    // O valor exato de cada ponto, não só a curva — um painel de auditoria
    // não pode pedir para estimar a olho quanto caiu num mês específico.
    interativo: true,
    ...dimensoesGrafico(),
  }));
}

export function criarEvolucaoConformidade({ descricao } = {}) {
  const corpo = el('div', { class: 'ind-evolucao' });
  const elemento = cartao('Evolução da conformidade', corpo, { descricao });

  function definirEstado({ carregando, erro, dados }) {
    limpar(corpo);

    if (carregando) return corpo.append(blocoSkeleton({ altura: '16rem' }));
    if (erro) return corpo.append(el('div', { class: 'aviso aviso--erro' }, erro));
    if (!dados || !dados.pontos.length) {
      return corpo.append(vazio('Nenhuma auditoria finalizada neste período.'));
    }

    if (!dados.pontos.some((p) => p.conformidade !== null)) {
      return corpo.append(vazio('Nenhuma auditoria finalizada neste período.'));
    }
    return corpo.append(grafico(dados));
  }

  definirEstado({ carregando: true });
  return { elemento, definirEstado };
}

export default { criarEvolucaoConformidade };
