import { el } from '../../utils/dom.js';
import { dataHora } from '../../utils/format.js';
import { rotuloSetor } from '../../utils/setores.js';

/**
 * Cartão "Horários" do detalhe da auditoria (04/11/2026).
 *
 * O horário previsto saiu do cadastro; no lugar dele, os horários REAIS de
 * início e término, registrados sozinhos quando cada ação acontece:
 * - a auditoria: início da contagem, contagem encerrada, análise, finalização
 *   (ou cancelamento) — os marcos que o servidor grava em cada transição;
 * - cada setor: quando começou (primeiro bip ou "Começar") e quando terminou;
 * - cada pessoa no setor: quando ela começou e quando terminou a parte dela.
 */

/** "1 h 05 min", "12 min" — entre dois instantes; `null` se faltar um deles. */
export function duracao(inicio, fim) {
  if (!inicio || !fim) return null;
  const minutos = Math.max(0, Math.round((new Date(fim) - new Date(inicio)) / 60000));
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  if (!h) return `${m} min`;
  return `${h} h ${String(m).padStart(2, '0')} min`;
}

const quando = (instante) => (instante ? dataHora(instante) : '—');

export function detalheHorarios(a) {
  const m = a.marcos ?? {};
  const etapas = [
    ['Início da contagem', m.iniciada_em],
    ['Contagem encerrada', m.contagem_finalizada_em],
    ['Início da análise', m.analise_iniciada_em],
    a.status === 'CANCELADA' ? ['Cancelada', m.cancelada_em] : ['Finalizada', m.finalizada_em],
  ];
  const tempoContagem = duracao(m.iniciada_em, m.contagem_finalizada_em);

  const setores = (a.areas ?? []).filter((s) => !s.padrao);

  return el('section', { class: 'cartao aud-det__card aud-horarios' }, [
    el('div', { class: 'cartao__cabecalho' }, [
      el('h2', { class: 'cartao__titulo', style: { margin: '0' } }, 'Horários'),
      el('span', { class: 'sub' }, 'Registrados automaticamente a cada etapa'),
    ]),
    el('dl', { class: 'resumo aud-horarios__etapas' }, etapas.flatMap(([rotulo, instante]) => [
      el('dt', {}, rotulo),
      el('dd', { class: instante ? null : 'texto-suave' }, quando(instante)),
    ])),
    tempoContagem ? el('p', { class: 'sub' }, `Contagem durou ${tempoContagem}.`) : null,

    setores.length
      ? el('div', { class: 'aud-horarios__setores' }, [
          el('h3', { class: 'aud-horarios__subtitulo' }, 'Por setor'),
          el('ul', { class: 'aud-horarios__lista' }, setores.map((s) => linhaSetor(s))),
        ])
      : null,
  ]);
}

function linhaSetor(s) {
  const tempo = duracao(s.iniciada_em, s.concluida_em);
  const pessoas = (s.auditores ?? []).filter((x) => x.iniciada_em || x.concluida_em);
  return el('li', { class: 'aud-horarios__setor' }, [
    el('div', { class: 'aud-horarios__setor-topo' }, [
      el('strong', {}, rotuloSetor(s)),
      el('span', { class: 'mono' }, `${quando(s.iniciada_em)} → ${quando(s.concluida_em)}`),
      tempo ? el('span', { class: 'sub' }, tempo) : null,
    ]),
    pessoas.length
      ? el('ul', { class: 'aud-horarios__pessoas' }, pessoas.map((x) =>
        el('li', {}, [
          el('span', {}, x.nome),
          el('span', { class: 'mono sub' }, `${quando(x.iniciada_em)} → ${x.concluida_em ? quando(x.concluida_em) : 'contando'}`),
        ])))
      : el('p', { class: 'sub' }, s.iniciada_em ? '' : 'Ainda não começou.'),
  ]);
}

export default { detalheHorarios, duracao };
