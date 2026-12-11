import { el } from '../../utils/dom.js';
import {
  data, faixaHorario, grupoSituacao, hora, rotuloSituacao, rotuloTipo,
} from '../../utils/format.js';
import { vazio } from './Metricas.js';
import {
  NOMES_DIAS_CURTOS, NOMES_MESES, agruparPorDia, deISO, somarDias,
} from '../../utils/calendario.js';

/**
 * Grades puras do calendário — mês, semana, a visão Lista (tabela ordenável)
 * e a lista de agenda (fallback mobile de mês/semana). As grades de mês e
 * semana, e o fallback mobile, nunca reordenam os eventos: o backend já
 * devolve cada lista ordenada por `data_prevista, hora_inicio_prevista NULLS
 * LAST, id` (`agenda.repository.js`) — reordenar aqui poderia divergir dessa
 * ordem. A visão Lista é a exceção deliberada: ordenação é recurso da própria
 * tabela (RN-42 §19), local à tela, sem refazer consulta nenhuma.
 */

const MAX_CHIPS_POR_DIA = 3;

// Cabeçalho de dia da semana começando na SEGUNDA — `NOMES_DIAS_CURTOS`
// começa no domingo (alinhado a `Date#getDay()`), então só reordena.
const DIAS_SEMANA_SEG_A_DOM = [...NOMES_DIAS_CURTOS.slice(1), NOMES_DIAS_CURTOS[0]];

function diaSemanaCurto(iso) {
  return NOMES_DIAS_CURTOS[deISO(iso).getDay()];
}

/**
 * Tooltip rico do evento — só existe em telas com mouse de verdade (a grade
 * vira lista abaixo de 768px, onde não há hover). CSS puro (`:hover`/
 * `:focus-visible` no botão pai revela `.cal-tooltip`), sem posicionamento
 * por JS: mais barato e sempre em sincronia com o layout.
 */
function tooltipEvento(evento) {
  const linha = (rotulo, valor) => el('div', { class: 'cal-tooltip__linha' }, [
    el('span', { class: 'cal-tooltip__rotulo' }, rotulo),
    el('span', {}, valor),
  ]);

  return el('div', { class: 'cal-tooltip', role: 'tooltip' }, [
    el('strong', { class: 'cal-tooltip__numero mono' }, evento.numero),
    el('div', { class: 'cal-tooltip__loja' }, evento.loja.nome_loja),
    el('div', { class: 'cal-tooltip__tipo' }, rotuloTipo(evento.tipo)),
    linha('Quando', `${data(evento.data_prevista)} • ${faixaHorario(evento.hora_inicio_prevista, evento.hora_fim_prevista)}`),
    linha('Responsável', evento.auditores.length ? evento.auditores.map((a) => a.nome).join(', ') : 'Não definido'),
    el('div', { class: 'cal-tooltip__rodape' }, [
      el('span', { class: 'cal-tooltip__rotulo' }, 'Status'),
      el('span', { class: `selo selo--${grupoSituacao(evento.situacao)}` }, rotuloSituacao(evento.situacao)),
    ]),
  ]);
}

/** Chip de evento — usado nas grades de mês e semana. */
function chipEvento(evento, aoClicarEvento) {
  return el('button', {
    class: `cal-evento cal-evento--${grupoSituacao(evento.situacao)}`,
    type: 'button',
    'aria-label': `${evento.numero} — ${evento.loja.nome_loja}, ${rotuloSituacao(evento.situacao)}`,
    onclick: () => aoClicarEvento(evento),
  }, [
    evento.hora_inicio_prevista
      ? el('span', { class: 'cal-evento__hora' }, hora(evento.hora_inicio_prevista))
      : null,
    el('span', { class: 'cal-evento__loja' }, evento.loja.nome_loja),
    tooltipEvento(evento),
  ].filter(Boolean));
}

/** Linha de evento — usada na lista de agenda (fallback mobile) e em "Próximas auditorias". */
export function linhaEvento(evento, aoClicarEvento) {
  return el('li', {}, el('button', {
    class: 'proximas__item', type: 'button', onclick: () => aoClicarEvento(evento),
  }, [
    el('div', { class: 'proximas__quando' }, [
      el('strong', {}, data(evento.data_prevista)),
      el('span', { class: 'sub' }, faixaHorario(evento.hora_inicio_prevista, evento.hora_fim_prevista)),
    ]),
    el('div', { class: 'proximas__onde' }, [
      el('strong', {}, evento.loja.nome_loja),
      el('span', { class: 'sub' }, evento.auditores.map((a) => a.nome).join(', ') || 'Sem auditor definido'),
    ]),
    el('span', { class: `selo selo--${grupoSituacao(evento.situacao)}` }, rotuloSituacao(evento.situacao)),
  ]));
}

/**
 * Grade mensal: 7 colunas, até 6 linhas — a mesma grade que
 * `intervaloDaVisao('mes', ...)` já buscou (segunda anterior ao dia 1 até o
 * domingo seguinte ao último dia).
 */
export function gradeMes({ de, ate, dataFoco, hoje, eventos, aoClicarEvento, aoAbrirDia }) {
  const porDia = agruparPorDia(eventos);
  const mesFoco = dataFoco.slice(0, 7); // 'AAAA-MM'
  const celulas = [];

  for (let d = de; d <= ate; d = somarDias(d, 1)) {
    const doDia = porDia.get(d) ?? [];
    const foraDoMes = d.slice(0, 7) !== mesFoco;
    const ehHoje = d === hoje;

    celulas.push(el('div', {
      class: ['calendario__dia', foraDoMes ? 'calendario__dia--fora' : null, ehHoje ? 'calendario__dia--hoje' : null]
        .filter(Boolean).join(' '),
      role: 'gridcell',
    }, [
      el('span', { class: 'calendario__numero' }, String(Number(d.slice(8, 10)))),
      el('div', { class: 'calendario__eventos' }, [
        ...doDia.slice(0, MAX_CHIPS_POR_DIA).map((e) => chipEvento(e, aoClicarEvento)),
        doDia.length > MAX_CHIPS_POR_DIA
          ? el('button', {
              class: 'cal-evento cal-evento--mais', type: 'button',
              onclick: () => aoAbrirDia(d),
            }, `+${doDia.length - MAX_CHIPS_POR_DIA}`)
          : null,
      ]),
    ]));
  }

  // Número de semanas real deste mês (4 a 6) — a grade sem-scroll (≥1280px,
  // `agenda.css`) usa isto para dividir a altura disponível em partes
  // iguais (`grid-template-rows: auto repeat(N, minmax(0,1fr))`); abaixo
  // desse breakpoint a página rola e a regra correspondente não se aplica,
  // mas a variável não atrapalha (mesma altura relativa, sem `1fr`
  // forçando nada porque não há container com altura fixa ali).
  const semanas = celulas.length / 7;

  const grade = el('div', { class: 'calendario__grade', role: 'grid', 'aria-label': 'Calendário mensal' }, [
    ...DIAS_SEMANA_SEG_A_DOM.map((n) => el('div', { class: 'calendario__cabecalho-dia', role: 'columnheader' }, n)),
    ...celulas,
  ]);
  // `el()`/`dom.js` aplica `style` via `Object.assign(node.style, ...)`, que
  // NÃO define propriedades customizadas (`--x`) — só propriedades CSS
  // "de verdade" aceitam atribuição direta assim; uma variável precisa de
  // `setProperty`, daí o ajuste depois de criado em vez de na hora do `el()`.
  grade.style.setProperty('--calendario-semanas', String(semanas));
  return grade;
}

// Faixa de horário comercial coberta pela grade semanal — cobre o expediente
// de loja de ponta a ponta sem virar uma grade de 24 linhas quase vazias.
const HORA_INICIO_GRADE = 7;
const HORA_FIM_GRADE = 19;

/** Agrupa os eventos de um dia por HORA DE INÍCIO — sem horário vira `null`. */
function agruparPorHora(doDia) {
  const mapa = new Map();
  for (const evento of doDia) {
    const h = evento.hora_inicio_prevista ? Number(evento.hora_inicio_prevista.slice(0, 2)) : null;
    if (!mapa.has(h)) mapa.set(h, []);
    mapa.get(h).push(evento);
  }
  return mapa;
}

/**
 * Grade semanal: 7 colunas × linhas de hora (07h–19h) + uma linha "Sem
 * horário" no topo para auditorias agendadas só por data. Cada célula
 * hora×dia mostra os chips lado a lado quando há mais de um evento no mesmo
 * horário — a colisão é visível em vez de um empilhar mais um por cima do
 * outro.
 *
 * Posicionamento é por LINHA de hora inteira, não por minuto/pixel: a maior
 * parte das auditorias tem só a hora de início (não um intervalo preciso o
 * bastante pra justificar um layout contínuo), e um grid de linhas fixas lê
 * melhor com dado real do que uma régua de minutos quase sempre vazia.
 */
export function gradeSemana({ de, ate, hoje, eventos, aoClicarEvento }) {
  const porDia = agruparPorDia(eventos);
  const dias = [];
  for (let d = de; d <= ate; d = somarDias(d, 1)) dias.push(d);

  const porDiaPorHora = new Map(dias.map((d) => [d, agruparPorHora(porDia.get(d) ?? [])]));
  const temSemHorario = dias.some((d) => (porDiaPorHora.get(d).get(null) ?? []).length > 0);

  const celulaHora = (d, h) => {
    const doHora = porDiaPorHora.get(d).get(h) ?? [];
    const ehHoje = d === hoje;
    return el('div', {
      class: ['calendario__hora-celula', ehHoje ? 'calendario__hora-celula--hoje' : null]
        .filter(Boolean).join(' '),
      role: 'gridcell',
    }, doHora.map((e) => chipEvento(e, aoClicarEvento)));
  };

  const linhas = [];
  if (temSemHorario) {
    linhas.push(el('div', { class: 'calendario__rotulo-hora' }, 'Sem horário'));
    for (const d of dias) linhas.push(celulaHora(d, null));
  }
  for (let h = HORA_INICIO_GRADE; h <= HORA_FIM_GRADE; h += 1) {
    linhas.push(el('div', { class: 'calendario__rotulo-hora' }, `${String(h).padStart(2, '0')}:00`));
    for (const d of dias) linhas.push(celulaHora(d, h));
  }

  return el('div', { class: 'calendario__grade-semana-wrap' }, el('div', {
    class: 'calendario__grade calendario__grade--semana', role: 'grid', 'aria-label': 'Calendário semanal',
  }, [
    el('div', { class: 'calendario__canto' }),
    ...dias.map((d) => el('div', { class: 'calendario__cabecalho-dia', role: 'columnheader' },
      `${diaSemanaCurto(d)} ${Number(d.slice(8, 10))}`)),
    ...linhas,
  ]));
}

const COLUNAS_LISTA = [
  { chave: 'data', rotulo: 'Data', valor: (e) => e.data_prevista },
  { chave: 'hora', rotulo: 'Hora', valor: (e) => e.hora_inicio_prevista ?? '' },
  { chave: 'numero', rotulo: 'Auditoria', valor: (e) => e.numero },
  { chave: 'loja', rotulo: 'Loja', valor: (e) => e.loja.nome_loja },
  { chave: 'tipo', rotulo: 'Tipo', valor: (e) => rotuloTipo(e.tipo) },
  { chave: 'responsavel', rotulo: 'Responsável', valor: (e) => e.auditores[0]?.nome ?? '' },
  { chave: 'situacao', rotulo: 'Status', valor: (e) => rotuloSituacao(e.situacao) },
];

/**
 * Visão Lista — tabela operacional (RN-42), ordenável por coluna a partir dos
 * eventos já carregados na tela (mesma janela mensal da visão Mês, ver
 * `intervaloDaVisao`). Ordenação é só de apresentação: não refaz a consulta
 * nem muda o cache — a ordem "natural" do backend continua sendo o que as
 * outras visões usam.
 */
export function listaCompleta({ eventos, aoClicarEvento }) {
  if (!eventos.length) return vazioPeriodo();

  let colunaOrdenacao = 'data';
  let crescente = true;
  const cabecalhos = new Map();

  const corpo = el('tbody', {});

  function ordenar(lista) {
    const coluna = COLUNAS_LISTA.find((c) => c.chave === colunaOrdenacao);
    const copia = [...lista];
    copia.sort((a, b) => {
      const va = coluna.valor(a);
      const vb = coluna.valor(b);
      const cmp = String(va).localeCompare(String(vb), 'pt-BR', { numeric: true });
      return crescente ? cmp : -cmp;
    });
    return copia;
  }

  function renderCorpo() {
    corpo.replaceChildren();
    for (const evento of ordenar(eventos)) {
      corpo.append(el('tr', {
        class: 'tabela__linha--clicavel', tabindex: 0,
        onclick: () => aoClicarEvento(evento),
        onkeydown: (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); aoClicarEvento(evento); }
        },
      }, [
        el('td', { dataset: { label: 'Data' } }, data(evento.data_prevista)),
        el('td', { dataset: { label: 'Hora' } }, faixaHorario(evento.hora_inicio_prevista, evento.hora_fim_prevista)),
        el('td', { dataset: { label: 'Auditoria' }, class: 'mono' }, evento.numero),
        el('td', { dataset: { label: 'Loja' } }, evento.loja.nome_loja),
        el('td', { dataset: { label: 'Tipo' } }, rotuloTipo(evento.tipo)),
        el('td', { dataset: { label: 'Responsável' } },
          evento.auditores.map((a) => a.nome).join(', ') || 'Não definido'),
        el('td', { dataset: { label: 'Status' } },
          el('span', { class: `selo selo--${grupoSituacao(evento.situacao)}` }, rotuloSituacao(evento.situacao))),
        el('td', { dataset: { label: 'Ações' }, class: 'ta-direita' },
          el('button', {
            class: 'btn btn--secundario btn--pequeno', type: 'button',
            onclick: (ev) => { ev.stopPropagation(); aoClicarEvento(evento); },
          }, 'Ver')),
      ]));
    }
  }

  function atualizarCabecalhos() {
    for (const [chave, th] of cabecalhos) {
      th.classList.toggle('tabela__th--ordenada', chave === colunaOrdenacao);
      th.setAttribute('aria-sort', chave === colunaOrdenacao ? (crescente ? 'ascending' : 'descending') : 'none');
      const seta = th.querySelector('.tabela__seta');
      if (seta) seta.textContent = chave === colunaOrdenacao ? (crescente ? '↑' : '↓') : '';
    }
  }

  const linhaCabecalho = el('tr', {}, COLUNAS_LISTA.map((c) => {
    const th = el('th', { role: 'columnheader', 'aria-sort': 'none' }, [
      el('button', {
        class: 'tabela__botao-ordenar', type: 'button',
        onclick: () => {
          if (colunaOrdenacao === c.chave) crescente = !crescente;
          else { colunaOrdenacao = c.chave; crescente = true; }
          atualizarCabecalhos();
          renderCorpo();
        },
      }, [
        c.rotulo,
        el('span', { class: 'tabela__seta', 'aria-hidden': 'true' }, ''),
      ]),
    ]);
    cabecalhos.set(c.chave, th);
    return th;
  }).concat(el('th', { class: 'ta-direita' }, 'Ações')));

  renderCorpo();
  atualizarCabecalhos();

  const tabela = el('table', { class: 'tabela' }, [
    el('thead', {}, linhaCabecalho),
    corpo,
  ]);

  return el('div', { class: 'tabela-wrapper' }, el('div', { class: 'tabela__scroll' }, tabela));
}

/**
 * Fallback mobile do mês/semana: dias com evento, agrupados, cabeçalho
 * pegajoso — a grade de 7 colunas espremeria demais abaixo de ~768px.
 */
export function listaAgenda({ de, ate, eventos, aoClicarEvento }) {
  const porDia = agruparPorDia(eventos);
  const grupos = [];
  for (let d = de; d <= ate; d = somarDias(d, 1)) {
    const doDia = porDia.get(d) ?? [];
    if (doDia.length) grupos.push([d, doDia]);
  }

  if (!grupos.length) return vazioPeriodo();

  return el('div', { class: 'agenda-lista' }, grupos.map(([d, doDia]) => el('div', { class: 'agenda-lista__grupo' }, [
    el('h3', { class: 'agenda-lista__data' }, rotuloDiaCurto(d)),
    el('ol', { class: 'agenda-lista' }, doDia.map((e) => linhaEvento(e, aoClicarEvento))),
  ])));
}

function rotuloDiaCurto(iso) {
  const [, mes, dia] = iso.split('-').map(Number);
  return `${diaSemanaCurto(iso)}, ${dia} de ${NOMES_MESES[mes - 1]}`;
}

/** Estado vazio da Agenda — nunca uma tela em branco sem explicação. */
function vazioPeriodo() {
  return vazio(el('span', {}, [
    el('strong', {}, 'Nenhuma auditoria agendada'),
    el('br'),
    'Não existem auditorias programadas para o período selecionado.',
  ]));
}

export default { gradeMes, gradeSemana, listaCompleta, listaAgenda, linhaEvento };
