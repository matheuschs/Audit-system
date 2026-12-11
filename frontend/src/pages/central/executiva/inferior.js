import { el } from '../../../utils/dom.js';
import { moeda, moedaCompacta, inteiro, numero, duracaoHumana } from '../../../utils/format.js';
import LineChart from '../../../components/charts/LineChart.js';
import {
  cartao, pct, variacao, barra, semBase, temValor, icone, faixa, rotuloInstante, rotuloInstanteLongo,
} from './comuns.js';

/**
 * Terceira linha: Evolução (≈70%) e Resumo Operacional (≈30%).
 */

// --- Evolução -----------------------------------------------------------------

const ABAS = [
  { chave: 'conformidade', rotulo: 'Conformidade' },
  { chave: 'financeiro', rotulo: 'Impacto financeiro' },
  { chave: 'nc', rotulo: 'Não conformidades' },
];

/**
 * Uma visualização por vez (abas `role="tablist"`, setas ←/→ trocam).
 * Sem linha de meta: não existe meta de conformidade em `configuracoes`.
 *
 * `montar(componente, alvo)` vem da página — registra o gráfico como filho
 * para o ResizeObserver do `LineChart` ser desligado quando a tela sai.
 * `aoTrocarAba` guarda a aba escolhida para ela sobreviver a "Atualizar" e à
 * troca de filtro.
 *
 * Período sem auditoria FINALIZADA é BURACO na linha, não zero, nas três
 * abas: "R$ 0 de impacto" numa semana sem auditoria afirmaria uma semana sem
 * perda, quando o fato é que não houve contagem.
 */
export function renderEvolucao(d, { montar, abaInicial = 'conformidade', aoTrocarAba = () => {} }) {
  const pontos = d.evolucao.pontos;
  const gran = d.evolucao.granularidade;
  const rotulos = pontos.map((p) => rotuloInstante(p.instante, gran));
  const area = el('div', { class: 'ce-evolucao__area', role: 'tabpanel' });
  const seHouve = (p, valor) => (p.concluidas > 0 ? valor : null);

  const series = {
    conformidade: {
      valores: [{ nome: 'Conformidade (unidades)', cor: 'var(--conforme)', valores: pontos.map((p) => p.conformidade), formato: pct }],
      formatoY: (v) => `${Math.round(v)}%`,
      dominioY: [0, 100],
      descricao: 'Conformidade (unidades) por período',
      formatoResumo: pct,
    },
    financeiro: {
      valores: [
        { nome: 'Impacto', cor: 'var(--azul-500)', valores: pontos.map((p) => seHouve(p, p.faltas_custo + p.sobras_custo)), formato: moeda },
        { nome: 'Faltas', cor: 'var(--falta)', tracejado: true, valores: pontos.map((p) => seHouve(p, p.faltas_custo)), formato: moeda },
        { nome: 'Sobras', cor: 'var(--atencao)', tracejado: true, valores: pontos.map((p) => seHouve(p, p.sobras_custo)), formato: moeda },
      ],
      formatoY: (v) => moedaCompacta(v),
      dominioY: [0, 0],
      descricao: 'Impacto financeiro por período',
      formatoResumo: moeda,
    },
    nc: {
      // Críticas TRACEJADA: as duas séries não podem se distinguir só pela cor.
      valores: [
        { nome: 'Não conformidades', cor: 'var(--azul-500)', valores: pontos.map((p) => seHouve(p, p.nao_conformidades)), formato: inteiro },
        { nome: 'Críticas', cor: 'var(--falta)', tracejado: true, valores: pontos.map((p) => seHouve(p, p.criticas)), formato: inteiro },
      ],
      formatoY: (v) => inteiro(v),
      dominioY: [0, 0],
      descricao: 'Não conformidades por período',
      formatoResumo: inteiro,
    },
  };

  /** Uma frase com primeiro e último ponto — o gráfico lido em voz alta. */
  const resumo = (s) => {
    const validos = s.valores[0].valores
      .map((v, i) => ({ v, i })).filter(({ v }) => temValor(v));
    const primeiro = validos[0];
    const ultimo = validos[validos.length - 1];
    return `${s.descricao}: de ${s.formatoResumo(primeiro.v)} em ${rotulos[primeiro.i]} `
      + `para ${s.formatoResumo(ultimo.v)} em ${rotulos[ultimo.i]}.`;
  };

  const botoes = ABAS.map((aba) => el('button', {
    class: 'ce-abas__item', type: 'button', role: 'tab', id: `ce-aba-${aba.chave}`,
    'aria-selected': String(aba.chave === abaInicial), tabindex: aba.chave === abaInicial ? '0' : '-1',
    onclick: () => selecionar(aba.chave),
  }, aba.rotulo));

  const abas = el('div', { class: 'ce-abas', role: 'tablist', 'aria-label': 'Indicador do gráfico' }, botoes);
  abas.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = botoes.indexOf(document.activeElement);
    if (i < 0) return;
    const proximo = botoes[(i + (e.key === 'ArrowRight' ? 1 : botoes.length - 1)) % botoes.length];
    proximo.focus();
    selecionar(ABAS[botoes.indexOf(proximo)].chave);
  });

  function selecionar(chave) {
    aoTrocarAba(chave);
    botoes.forEach((b, i) => {
      const ativo = ABAS[i].chave === chave;
      b.setAttribute('aria-selected', String(ativo));
      b.tabIndex = ativo ? 0 : -1;
    });
    area.setAttribute('aria-labelledby', `ce-aba-${chave}`);
    area.replaceChildren();

    const s = series[chave];
    const comDado = s.valores[0].valores.filter((v) => temValor(v)).length;
    // Basta uma auditoria: com um período só o gráfico mostra o ponto (sem linha).
    if (comDado < 1) {
      area.append(semBase('Nenhuma auditoria finalizada no período.'));
      return;
    }
    const grafico = new LineChart({
      rotulosX: rotulos,
      series: s.valores,
      formatoY: s.formatoY,
      dominioY: s.dominioY ?? null,
      conectarBuracos: true,
      aceitarUmPonto: true,
      esticar: true,
      interativo: true,
      largura: 900,
      altura: 220,
      tituloTooltip: (i) => rotuloInstanteLongo(pontos[i].instante, gran),
    });
    const alvo = el('div', { class: 'ce-evolucao__grafico' });
    area.append(el('p', { class: 'sr-only' }, resumo(s)), alvo);
    montar(grafico, alvo);
  }

  const cartaoEl = cartao({
    titulo: 'Evolução',
    classe: 'ce-cartao--evolucao',
    ajuda: {
      corpo: [
        gran === 'day' ? 'Um ponto por dia.' : gran === 'week' ? 'Um ponto por semana.' : 'Um ponto por mês.',
        'A granularidade acompanha o tamanho do período escolhido.',
      ],
    },
    corpo: area,
  });
  cartaoEl.querySelector('.ce-cartao__topo').append(abas);
  // Selecionar depois de o cartão existir: o LineChart mede a caixa real.
  queueMicrotask(() => selecionar(abaInicial));
  return cartaoEl;
}

// --- Resumo Operacional -------------------------------------------------------

const TOM = { ok: 'verde', atencao: 'ambar', erro: 'vermelho' };

function subcard({ nomeIcone, rotulo, valor, apoio, extra }) {
  return el('div', { class: 'ce-sub' }, [
    el('div', { class: 'ce-sub__topo' }, [
      el('span', { class: 'ce-sub__icone' }, icone(nomeIcone, { tamanho: 16 })),
      el('h3', { class: 'ce-sub__rotulo' }, rotulo),
    ]),
    el('strong', { class: 'ce-sub__valor' }, valor),
    apoio ? el('div', { class: 'ce-sub__apoio' }, apoio) : null,
    extra ? el('p', { class: 'ce-sub__extra' }, extra) : null,
  ]);
}

export function renderResumo(d) {
  const op = d.operacao;
  const aud = d.auditorias;

  return cartao({
    titulo: 'Resumo Operacional',
    classe: 'ce-cartao--resumo',
    corpo: el('div', { class: 'ce-resumo' }, [
      subcard({
        nomeIcone: 'loja',
        rotulo: 'Cobertura das lojas',
        valor: `${inteiro(op.lojas_auditadas)} de ${inteiro(op.lojas_no_escopo)}`,
        apoio: el('div', { class: 'ce-sub__barra' }, [
          barra(op.cobertura_percentual, { tom: TOM[faixa(op.cobertura_percentual, 50, 20)] ?? 'azul', rotulo: 'Cobertura das lojas' }),
          el('span', {}, pct(op.cobertura_percentual)),
        ]),
      }),
      subcard({
        nomeIcone: 'data',
        rotulo: 'Concluídas no prazo',
        valor: aud.concluidas_com_inicio ? pct(aud.cumprimento_prazo_percentual) : '—',
        apoio: aud.concluidas_com_inicio
          ? el('div', { class: 'ce-sub__barra' }, [
            barra(aud.cumprimento_prazo_percentual, { tom: TOM[faixa(aud.cumprimento_prazo_percentual, 90, 70)], rotulo: 'Concluídas no prazo' }),
            el('span', {}, `${inteiro(aud.concluidas_no_prazo)} de ${inteiro(aud.concluidas_com_inicio)}`),
          ])
          : null,
        extra: aud.concluidas_com_inicio ? null : 'nenhuma auditoria finalizada',
      }),
      subcard({
        nomeIcone: 'relogio',
        rotulo: 'Tempo médio de auditoria',
        // Horas de trabalho da equipe por loja (tempo ativo da jornada, pausas
        // descontadas) — não o calendário entre abrir e fechar a auditoria.
        valor: duracaoHumana(aud.tempo_ativo_medio_seg),
        apoio: temValor(aud.tempo_ativo_medio_seg)
          ? el('div', { class: 'ce-sub__apoio-linha' }, [
            variacao({ atual: aud.tempo_ativo_medio_seg, anterior: aud.tempo_ativo_medio_anterior_seg, sentido: 'menor_melhor' }),
            temValor(aud.tempo_ativo_medio_anterior_seg)
              ? el('span', { class: 'ce-sub__extra' }, `antes ${duracaoHumana(aud.tempo_ativo_medio_anterior_seg)}`)
              : null,
          ])
          : null,
        extra: temValor(aud.tempo_ativo_medio_seg)
          ? `trabalho por loja · ${inteiro(aud.concluidas_com_tempo)} ${aud.concluidas_com_tempo === 1 ? 'auditoria' : 'auditorias'}`
          : 'nenhuma auditoria com tempo medido',
      }),
      subcard({
        nomeIcone: 'usuarios',
        rotulo: 'Capacidade das equipes',
        valor: [inteiro(op.auditores_ativos), el('span', { class: 'ce-sub__unidade' }, ' auditores ativos')],
        apoio: el('p', { class: 'ce-sub__linhas' }, [
          el('span', {}, [el('b', {}, inteiro(aud.em_andamento)), ' em andamento']),
          // `null` sem auditor no recorte: "—", nunca "0 por auditor".
          el('span', {}, [
            el('b', {}, temValor(op.produtividade) ? numero(Number(op.produtividade).toFixed(1)) : '—'),
            ' auditorias/auditor',
          ]),
        ]),
      }),
    ]),
  });
}
