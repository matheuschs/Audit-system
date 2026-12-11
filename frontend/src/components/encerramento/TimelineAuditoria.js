import { el } from '../../utils/dom.js';
import { icone } from '../ui/icones.js';
import { data as formatarData } from '../../utils/format.js';

/**
 * T35 — Timeline da auditoria (trilho + marco, com filtros client-side).
 *
 * Cada evento é um fato real já gravado (`GET /auditorias/:id/jornada/timeline`,
 * `jornadaService.timelineDaAuditoria`) — nada aqui é reconstruído. Os 11
 * tipos abaixo são exatamente os de `EVENTO` (`services/calculo/jornada.js`);
 * não existe "etapa" nos dados (o plano citava filtro "por etapa", mas o
 * campo real é `area_nome` — a área da loja onde o evento aconteceu, não uma
 * etapa da cadeia de aprovação, que é outro conceito já coberto pela T30).
 *
 * Os filtros (tipo e área) são só um recorte da MESMA lista já carregada —
 * a rota nunca é chamada de novo ao trocar o filtro. Todos os eventos
 * continuam disponíveis para o replay independente do filtro ativo, porque
 * navegar pelo replay é sobre a timeline inteira, não sobre o recorte visível.
 */

const HORA = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

// Só os tons que `.trat-timeline__marco[data-tom]` já define: ok, atencao, erro, neutro.
const TOM_POR_TIPO = Object.freeze({
  SCAN: 'neutro',
  CONTAGEM_INICIADA: 'ok',
  CONTAGEM_PAUSADA: 'atencao',
  CONTAGEM_RETOMADA: 'ok',
  CONTAGEM_FINALIZADA: 'ok',
  AREA_CONCLUIDA: 'ok',
  JUSTIFICATIVA: 'neutro',
  EVIDENCIA: 'neutro',
  APROVACAO: 'neutro',
  PENDENCIA_RESOLVIDA: 'neutro',
  STATUS_ALTERADO: 'neutro',
});

export const ROTULO_TIPO_EVENTO = Object.freeze({
  SCAN: 'Leitura de produto',
  CONTAGEM_INICIADA: 'Contagem iniciada',
  CONTAGEM_PAUSADA: 'Contagem pausada',
  CONTAGEM_RETOMADA: 'Contagem retomada',
  CONTAGEM_FINALIZADA: 'Contagem finalizada',
  AREA_CONCLUIDA: 'Área concluída',
  JUSTIFICATIVA: 'Justificativa',
  EVIDENCIA: 'Evidência anexada',
  APROVACAO: 'Decisão de aprovação',
  PENDENCIA_RESOLVIDA: 'Pendência resolvida',
  STATUS_ALTERADO: 'Mudança de status',
});

/** Tipos e áreas realmente presentes nos eventos — nunca uma lista fixa maior que os dados. */
export function opcoesDeFiltro(eventos) {
  const tipos = [...new Set(eventos.map((e) => e.tipo))]
    .sort((a, b) => (ROTULO_TIPO_EVENTO[a] ?? a).localeCompare(ROTULO_TIPO_EVENTO[b] ?? b, 'pt-BR'));
  const areas = [...new Set(eventos.map((e) => e.area_nome).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  return { tipos, areas };
}

export function filtrarEventos(eventos, { tipo, area } = {}) {
  return eventos.filter((e) => (!tipo || e.tipo === tipo) && (!area || e.area_nome === area));
}

function seletor({ id, rotulo, valorAtual, opcoes, aoMudar }) {
  return el('div', { class: 'trat-filtro' }, [
    el('label', { for: id, class: 'campo-dica' }, rotulo),
    el('select', {
      id, class: 'campo campo--compacto', onchange: (e) => aoMudar(e.target.value || null),
    }, [
      el('option', { value: '', selected: !valorAtual }, 'Todos'),
      ...opcoes.map(({ valor, rotulo: texto }) => el('option', {
        value: valor, selected: valor === valorAtual,
      }, texto)),
    ]),
  ]);
}

/**
 * @param {object} opcoes
 * @param {Array} opcoes.eventos todos os eventos da auditoria (`jornadaService.timelineDaAuditoria`)
 * @param {Array} opcoes.eventosFiltrados o recorte a exibir — já filtrado por quem chama
 * @param {{tipo: ?string, area: ?string}} opcoes.filtro filtro ativo, só para marcar os seletores
 * @param {number} opcoes.indiceAtual índice do evento em destaque (replay), sobre `eventos` (não o filtrado)
 * @param {(filtro: object) => void} opcoes.aoFiltrar
 * @param {(indice: number) => void} opcoes.aoSelecionar
 */
export function timelineAuditoria({ eventos, eventosFiltrados, filtro, indiceAtual, aoFiltrar, aoSelecionar }) {
  const { tipos, areas } = opcoesDeFiltro(eventos);

  const barraFiltros = el('div', { class: 'trat-filtros-barra' }, [
    seletor({
      id: 'timeline-filtro-tipo', rotulo: 'Tipo de evento', valorAtual: filtro.tipo,
      opcoes: tipos.map((t) => ({ valor: t, rotulo: ROTULO_TIPO_EVENTO[t] ?? t })),
      aoMudar: (tipo) => aoFiltrar({ ...filtro, tipo }),
    }),
    areas.length ? seletor({
      id: 'timeline-filtro-area', rotulo: 'Área', valorAtual: filtro.area,
      opcoes: areas.map((a) => ({ valor: a, rotulo: a })),
      aoMudar: (area) => aoFiltrar({ ...filtro, area }),
    }) : null,
    (filtro.tipo || filtro.area) ? el('button', {
      class: 'btn btn--secundario btn--pequeno', type: 'button',
      onclick: () => aoFiltrar({ tipo: null, area: null }),
    }, 'Limpar filtros') : null,
  ].filter(Boolean));

  if (!eventosFiltrados.length) {
    return el('div', { class: 'pilha' }, [
      barraFiltros,
      el('div', { class: 'estado-vazio-cartao' }, [
        icone('filtrar', { tamanho: 32, classe: 'estado-vazio-cartao__icone' }),
        el('p', {}, 'Nenhum evento corresponde a este filtro.'),
      ]),
    ]);
  }

  let diaAnterior = null;
  const itens = [];
  eventosFiltrados.forEach((evento) => {
    const indiceReal = eventos.indexOf(evento);
    const dia = formatarData(evento.instante);
    if (dia !== diaAnterior) {
      itens.push(el('li', { class: 'trat-timeline__dia' }, dia));
      diaAnterior = dia;
    }

    itens.push(el('li', {
      class: 'trat-timeline__item trat-timeline__item--clicavel',
      dataset: { tom: TOM_POR_TIPO[evento.tipo] ?? 'neutro', atual: String(indiceReal === indiceAtual) },
      tabindex: 0,
      onclick: () => aoSelecionar(indiceReal),
      onkeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); aoSelecionar(indiceReal); }
      },
    }, [
      el('span', { class: 'trat-timeline__marco', 'aria-hidden': 'true' }),
      el('div', { class: 'trat-timeline__corpo' }, [
        el('p', { class: 'trat-timeline__titulo' }, [
          el('strong', {}, HORA.format(new Date(evento.instante))),
          ` · ${evento.usuario_nome ?? 'Sistema'}`,
        ]),
        el('p', { class: 'trat-timeline__detalhe' }, evento.rotulo),
        evento.relogio_ajustado
          ? el('p', { class: 'trat-timeline__quando' }, 'Relógio do dispositivo ajustado para o do servidor.')
          : null,
      ].filter(Boolean)),
    ]));
  });

  return el('div', { class: 'pilha' }, [
    barraFiltros,
    el('ol', { class: 'trat-timeline trat-timeline--rolavel' }, itens),
  ]);
}

export default { timelineAuditoria, opcoesDeFiltro, filtrarEventos, ROTULO_TIPO_EVENTO };
