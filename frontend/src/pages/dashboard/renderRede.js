import { el } from '../../utils/dom.js';
import { percentual } from '../../utils/format.js';
import BarChart from '../../components/charts/BarChart.js';
import { vazio } from '../../components/ui/Metricas.js';
import { icone } from '../../components/ui/icones.js';
import { formaAdaptativa, metricaUnica } from './visualizacaoAdaptativa.js';
import { cartao, leitura, montar, pp, segmentado } from './comuns.js';

/**
 * Aba "Rede": a conformidade da rede recortada por Regional, Marca ou UF e o
 * ranking de lojas.
 *
 * Os três recortes têm a mesma pergunta ("qual a conformidade?") e o mesmo
 * formato de dado, então alternam UM gráfico num seletor em vez de virarem
 * três cartões — é o que mantém a tela legível.
 */

export const RECORTES = [
  { chave: 'regional', rotulo: 'Regional' },
  { chave: 'marca', rotulo: 'Marca' },
  { chave: 'uf', rotulo: 'UF' },
];

/** Normaliza as três listas da API para `{ rotulo, conformidade, auditorias }`. */
export function linhasDoRecorte(dados, recorte) {
  const lista = {
    regional: dados.conformidade_por_regional,
    marca: dados.conformidade_por_marca,
    uf: dados.conformidade_por_uf,
  }[recorte] ?? [];

  return lista.map((r) => ({
    rotulo: r.regional_nome ?? r.marca_nome ?? r.uf,
    conformidade: r.conformidade,
    auditorias: r.total_auditorias,
  }));
}

/**
 * Cartão de conformidade por recorte, do pior para o melhor (a ordem que já
 * vem do backend). Com uma categoria só, vira um número em vez de uma barra
 * sozinha numa caixa vazia (`formaAdaptativa`).
 */
export function cartaoRecorte(dados, { titulo, recorte, acao }) {
  const comDado = linhasDoRecorte(dados, recorte).filter((r) => r.conformidade !== null);
  const descricao = 'Do pior para o melhor; média ponderada por unidades.';

  const forma = formaAdaptativa(comDado.length);
  if (forma === 'vazio') {
    return cartao(titulo, vazio('Sem auditorias finalizadas no período para calcular a conformidade.'), { acao });
  }
  if (forma === 'unica') {
    const [r] = comDado;
    return cartao(titulo, metricaUnica({
      rotulo: r.rotulo,
      valor: percentual(r.conformidade, { casas: 1 }),
      detalhe: `${r.auditorias} auditoria(s) finalizada(s)`,
      nomeIcone: 'indicadores',
      fracaoBarra: Number(r.conformidade) / 100,
      corBarra: 'var(--conforme)',
    }), { acao });
  }

  // Magnitude, não identidade: todas respondem à MESMA pergunta, então é um
  // matiz só — cor por categoria gastaria o canal de identidade sem leitura nova.
  const grafico = new BarChart({
    dados: comDado.map((r) => ({
      rotulo: r.rotulo,
      valor: r.conformidade,
      valorTexto: percentual(r.conformidade, { casas: 1 }),
      cor: 'var(--serie-1)',
    })),
    formatoValor: (v) => percentual(v, { casas: 1 }),
    alturaBarra: 22,
    espacamento: 10,
  });
  return cartao(titulo, montar(grafico), { acao, descricao });
}

/** A frase de leitura da aba Rede, para o recorte escolhido. */
function textoDaRede(dados, recorte) {
  const rotulo = RECORTES.find((r) => r.chave === recorte).rotulo.toLowerCase();
  const lista = linhasDoRecorte(dados, recorte).filter((r) => r.conformidade !== null);

  if (lista.length === 0) return `Sem auditorias finalizadas para comparar por ${rotulo}.`;
  if (lista.length === 1) return `Só há ${rotulo === 'uf' ? 'uma UF' : `uma ${rotulo}`} neste recorte: ${lista[0].rotulo}.`;

  const pior = lista[0];
  const melhor = lista.at(-1);
  // "Pior regional: …" (e não "Pior Regional Sudeste"): o rótulo vem do
  // cadastro e às vezes já traz a palavra "Regional".
  return `${rotulo === 'uf' ? 'Pior UF' : `Pior ${rotulo}`}: ${pior.rotulo} (${percentual(pior.conformidade, { casas: 1 })}); `
    + `melhor: ${melhor.rotulo} (${percentual(melhor.conformidade, { casas: 1 })}). `
    + `Amplitude de ${pp(melhor.conformidade - pior.conformidade)}.`;
}

/**
 * Ranking de lojas. "Onde agir" (piores) vem primeiro: para quem decide, a
 * pergunta é onde intervir. O alerta (< 50%) usa vermelho E o texto do
 * valor — a cor nunca carrega o significado sozinha.
 */
function cartaoRanking(ranking, { ativo, aoTrocar, aoNavegar }) {
  const seletor = segmentado({
    itens: [{ chave: 'piores', rotulo: 'Onde agir' }, { chave: 'melhores', rotulo: 'Melhores' }],
    ativo,
    rotulo: 'Ranking de lojas',
    aoTrocar,
  });
  const titulo = ativo === 'piores' ? 'Lojas com menor conformidade' : 'Lojas com maior conformidade';
  const linhas = ranking[ativo];

  if (!linhas.length) return cartao(titulo, vazio('Sem lojas auditadas no período.'), { acao: seletor });

  const lista = el('ol', { class: 'ind-ranking' }, linhas.map((l, indice) => {
    const valor = l.acuracidade_sku_media;
    const alerta = valor !== null && valor < 50;
    const destino = `/indicadores/evolucao-loja/${l.loja.id}`;

    return el('li', { class: 'ind-ranking__item' }, [
      el('span', { class: 'ind-ranking__pos' }, String(indice + 1)),
      el('a', {
        class: 'ind-ranking__texto',
        href: destino,
        'data-rota': '',
        title: `${l.loja.codigo_loja} — ${l.loja.nome_loja}`,
        onclick: (evento) => { evento.preventDefault(); aoNavegar(destino); },
      }, [
        el('strong', {}, l.loja.nome_loja),
        el('span', {}, `${l.loja.codigo_loja} · ${l.total_auditorias} auditoria(s)`),
      ]),
      el('div', { class: 'ind-ranking__valor' }, [
        el('strong', { class: alerta ? 'ind-ranking__valor--alerta' : '' }, valor === null ? '—' : percentual(valor, { casas: 1 })),
        el('span', { class: 'ind-ranking__trilho', 'aria-hidden': 'true' },
          el('span', {
            class: `ind-ranking__barra${alerta ? ' ind-ranking__barra--alerta' : ''}`,
            style: { width: `${Math.max(2, Math.min(100, valor ?? 0))}%` },
          })),
      ]),
    ]);
  }));

  return cartao(titulo, el('div', {}, [
    lista,
    el('a', { class: 'ind-ranking__ver-todas', href: '/indicadores/ranking-lojas', 'data-rota': '' },
      ['Ver ranking completo ', icone('avancar', { tamanho: 14 })]),
  ]), { acao: seletor });
}

export function renderRede(dados, ranking, { recorte, aoTrocarRecorte, rankingAtivo, aoTrocarRanking, aoNavegar }) {
  const seletor = segmentado({ itens: RECORTES, ativo: recorte, rotulo: 'Recorte da rede', aoTrocar: aoTrocarRecorte });

  return el('div', { class: 'ind-pilha' }, [
    leitura(textoDaRede(dados, recorte)),
    el('div', { class: 'ind-grade ind-grade--1-1' }, [
      cartaoRecorte(dados, { titulo: 'Conformidade da rede', recorte, acao: seletor }),
      cartaoRanking(ranking, { ativo: rankingAtivo, aoTrocar: aoTrocarRanking, aoNavegar }),
    ]),
  ]);
}

export default { renderRede, cartaoRecorte, linhasDoRecorte, RECORTES };
