import { icone } from '../../components/ui/icones.js';
import { el } from '../../utils/dom.js';
import { data as formatarData, duracaoHumana, inteiro, percentual } from '../../utils/format.js';
import BarChart from '../../components/charts/BarChart.js';
import LineChart from '../../components/charts/LineChart.js';

/**
 * Blocos de "Meu Desempenho" — extraídos para funções puras porque duas
 * telas leem exatamente o mesmo formato de resposta
 * (`desempenhoService.montarResumo`): o próprio auditor em `/desempenho/meu`
 * (`MeuDesempenhoPage`) e o gestor olhando o perfil de alguém da equipe em
 * `/desempenho/equipe/:id` (`PerfilAuditorPage`, Fase 9 seção 32).
 *
 * Nenhuma função aqui lê `this` nem estado de página — só o objeto `dados`
 * (a resposta da API) e, quando preciso, um rótulo de contexto. Isso é o
 * que garante que o gestor vê a mesma leitura visual que o auditor veria de
 * si mesmo, e não uma segunda versão da tela que pode divergir com o tempo.
 */

const ROTULO_NIVEL_COMPLEXIDADE = {
  BAIXA: 'Baixa',
  MEDIA: 'Média',
  ALTA: 'Alta',
};

const ROTULO_METRICA_META = {
  AUDITORIAS_CONCLUIDAS: 'Auditorias concluídas',
  QUALIDADE: 'Qualidade',
  AUDITORIAS_NO_PRAZO_PCT: 'Auditorias sem atraso',
  EVIDENCIAS_APROVACAO_PCT: 'Aprovação de evidências',
};

const ROTULO_TIPO_FEEDBACK = {
  QUALIDADE: 'Qualidade',
  PRODUTIVIDADE: 'Produtividade',
  PRAZO: 'Prazo',
  RECONHECIMENTO: 'Reconhecimento',
  GERAL: 'Geral',
};

const TOM_INSIGHT = {
  POSITIVO: { classe: 'ok', icone: 'subindo' },
  ATENCAO: { classe: 'atencao', icone: 'alerta' },
  INFORMATIVO: { classe: 'neutro', icone: 'vazio' },
};
const TOM_INSIGHT_PADRAO = TOM_INSIGHT.INFORMATIVO;

/** Formata o valor de uma métrica de meta no mesmo padrão da unidade dela. */
function formatarValorMeta(metrica, valor) {
  if (valor === null || valor === undefined) return '—';
  if (metrica === 'AUDITORIAS_NO_PRAZO_PCT' || metrica === 'EVIDENCIAS_APROVACAO_PCT') {
    return percentual(valor, { casas: 0 });
  }
  if (metrica === 'QUALIDADE') return `${Math.round(valor)}/100`;
  return inteiro(valor);
}

function metricaEl(rotulo, valor, nota = null, tom = null) {
  return el(
    'div',
    { class: ['metrica', tom ? `metrica--${tom}` : null].filter(Boolean).join(' ') },
    [
      el('span', { class: 'metrica__rotulo' }, rotulo),
      el('span', { class: 'metrica__valor' }, valor),
      nota ? el('span', { class: 'campo-dica' }, nota) : null,
    ],
  );
}

function tomVariacao(v, { inverso = false } = {}) {
  if (v === null || v === undefined) return null;
  const positivo = inverso ? v < 0 : v > 0;
  const negativo = inverso ? v > 0 : v < 0;
  if (positivo) return 'ok';
  if (negativo) return 'erro';
  return null;
}

function notaVariacao(v) {
  if (v === null || v === undefined) return 'Sem período anterior comparável';
  const pct = Math.round(Math.abs(v) * 100);
  if (pct === 0) return 'Estável em relação ao período anterior';
  return `${v > 0 ? '+' : '-'}${pct}% vs. período anterior`;
}

export function renderSemDados({ pessoal = true } = {}) {
  return el('section', { class: 'cartao' }, [
    el('h2', { class: 'cartao__titulo' }, 'Sem atividade no período'),
    el('div', { class: 'estado-vazio-cartao' }, [
      icone('vazio', { tamanho: 32, classe: 'estado-vazio-cartao__icone' }),
      el('p', {}, pessoal
        ? 'Nenhuma auditoria com participação sua neste recorte.'
        : 'Nenhuma auditoria com participação desta pessoa neste recorte.'),
      el('p', { class: 'campo-dica' },
        'Os indicadores aparecem assim que a contagem de itens começa em uma auditoria.'),
    ]),
  ]);
}

/** @param {boolean} pessoal true = "Meu Desempenho" (1ª pessoa); false = perfil visto pelo gestor (3ª pessoa). */
export function renderResumo(dados, { pessoal = true } = {}) {
  const { resumo, comparacao_periodo_anterior: cmp } = dados;
  const posse = pessoal ? 'você' : 'esta pessoa';

  return el('section', { class: 'pilha pilha--compacta' }, [
    el('div', { class: 'metricas metricas--principal' }, [
      metricaEl('Auditorias concluídas', inteiro(resumo.auditorias.concluidas)),
      metricaEl('Em andamento', inteiro(resumo.auditorias.em_andamento)),
      metricaEl(
        'Atrasadas',
        inteiro(resumo.auditorias.atrasadas),
        null,
        resumo.auditorias.atrasadas > 0 ? 'atencao' : null,
      ),
      metricaEl(
        'Tempo ativo médio',
        duracaoHumana(resumo.tempo.medio_ativo_seg),
        notaVariacao(cmp.tempo_medio_ativo),
        tomVariacao(cmp.tempo_medio_ativo, { inverso: true }),
      ),
    ]),
    el('div', { class: 'metricas' }, [
      metricaEl('Tempo total médio', duracaoHumana(resumo.tempo.medio_total_seg)),
      metricaEl('Tempo inativo médio', duracaoHumana(resumo.tempo.medio_inativo_seg)),
      metricaEl(
        'Aproveitamento',
        percentual(
          resumo.tempo.aproveitamento_medio === null
            ? null : resumo.tempo.aproveitamento_medio * 100,
          { casas: 0 },
        ),
        'Fração do tempo total que foi trabalho ativo',
      ),
      metricaEl(
        'Itens avaliados',
        inteiro(resumo.produtividade.itens_avaliados),
        `${inteiro(resumo.produtividade.scans)} leituras no total`,
      ),
      metricaEl(
        'Produtividade',
        resumo.produtividade.itens_por_hora === null
          ? '—' : `${resumo.produtividade.itens_por_hora.toFixed(1).replace('.', ',')}/h`,
        'Itens por hora de tempo ativo',
        tomVariacao(cmp.itens_por_hora),
      ),
      metricaEl(
        'Não conformidades',
        inteiro(resumo.nao_conformidades.total_nas_auditorias),
        resumo.nao_conformidades.auditorias_com_indicador > 0
          ? `Nas auditorias em que ${posse} atuou (equipe, quando houve mais de um auditor)`
          : 'Nenhuma auditoria finalizada no período ainda tem indicador',
      ),
    ]),
    el('div', { class: 'metricas' }, [
      metricaEl(
        'Qualidade',
        resumo.qualidade === null ? '—' : `${Math.round(resumo.qualidade)}/100`,
        'Acuracidade (unidades) e aprovação na primeira tentativa, em partes iguais',
        tomVariacao(cmp.qualidade),
      ),
      metricaEl(
        'Evidências enviadas',
        inteiro(resumo.evidencias.enviadas),
        resumo.evidencias.avaliadas > 0
          ? `${percentual(resumo.evidencias.taxa_aprovacao * 100, { casas: 0 })} aprovadas`
          : (resumo.evidencias.enviadas > 0
            ? 'Nenhuma ainda avaliada'
            : `Nenhuma evidência enviada por ${posse} no período`),
      ),
      metricaEl(
        'Revisões',
        inteiro(resumo.revisoes.com_revisao),
        resumo.revisoes.auditorias_avaliadas > 0
          ? `De ${inteiro(resumo.revisoes.auditorias_avaliadas)} auditorias avaliadas`
          : 'Nenhuma auditoria com decisão de aprovação no período',
      ),
    ]),
  ]);
}

export function renderEtapas(dados) {
  const etapas = dados.etapas.filter((e) => e.escopo === 'FASE');
  if (!etapas.length) return el('template');

  const grafico = new BarChart({
    dados: etapas.map((e) => ({ rotulo: e.rotulo, valor: Math.round(e.segundos_ativo / 60) })),
    formatoValor: (v) => `${inteiro(v)} min`,
    vazio: 'Sem etapas registradas no período.',
  });
  const container = el('div');
  grafico.mount(container);

  return el('section', { class: 'cartao' }, [
    el('h2', { class: 'cartao__titulo' }, 'Tempo ativo por etapa'),
    el('p', { class: 'campo-dica' },
      'Soma de todas as auditorias do período. O intervalo entre uma etapa e a '
      + 'seguinte não pertence a nenhuma das duas — por isso a soma das etapas '
      + 'pode ser menor que o tempo ativo total.'),
    container,
  ]);
}

/**
 * Produtividade por complexidade da auditoria (Fase 9, insight avançado que
 * fecha a ressalva já feita desde a Fase 1 em `variacaoTempo`: não julgar o
 * tempo bruto sem olhar pro tamanho da auditoria).
 */
export function renderComplexidade(dados) {
  const porNivel = dados.resumo.complexidade.produtividade_por_nivel;
  if (!porNivel.length) return el('template');

  const grafico = new BarChart({
    dados: porNivel.map((p) => ({
      rotulo: ROTULO_NIVEL_COMPLEXIDADE[p.nivel] ?? p.nivel,
      valor: Number(p.itens_por_hora.toFixed(1)),
    })),
    formatoValor: (v) => `${v.toFixed(1).replace('.', ',')}/h`,
    vazio: 'Sem auditorias apuradas suficientes para classificar complexidade.',
  });
  const container = el('div');
  grafico.mount(container);

  return el('section', { class: 'cartao' }, [
    el('h2', { class: 'cartao__titulo' }, 'Produtividade por complexidade'),
    el('p', { class: 'campo-dica' },
      'Complexidade compara o total de SKUs apurado na auditoria com o histórico '
      + 'da MESMA loja — não existe um limite fixo, porque lojas do grupo têm '
      + 'portes diferentes.'),
    container,
  ]);
}

export function renderEvolucao(dados) {
  const meses = dados.evolucao_mensal.filter((m) => m.tempo_ativo_medio_seg !== null);
  if (meses.length < 1) {
    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Evolução histórica'),
      el('p', { class: 'campo-dica' }, 'Ainda não há meses com atividade para desenhar a evolução.'),
    ]);
  }

  const grafico = new LineChart({
    rotulosX: meses.map((m) => formatarData(m.mes).slice(3)),
    series: [{
      nome: 'Tempo ativo médio (min)',
      cor: 'var(--azul-500)',
      valores: meses.map((m) => Math.round(m.tempo_ativo_medio_seg / 60)),
    }],
    formatoY: (v) => `${v}min`,
    rotuloVazio: 'Ainda não há meses com atividade.',
    aceitarUmPonto: true,
  });
  const container = el('div');
  grafico.mount(container);

  return el('section', { class: 'cartao' }, [
    el('h2', { class: 'cartao__titulo' }, 'Evolução histórica'),
    container,
  ]);
}

export function renderInsights(dados, { titulo = 'Insights da sua performance' } = {}) {
  const insights = dados.insights;
  if (!insights.length) return el('template');

  return el('section', { class: 'cartao' }, [
    el('h2', { class: 'cartao__titulo' }, titulo),
    el('ul', { class: 'insights' }, insights.map((i) => {
      const tom = TOM_INSIGHT[i.tipo] ?? TOM_INSIGHT_PADRAO;
      return el('li', { class: `insight insight--${tom.classe}` }, [
        icone(tom.icone, { tamanho: 18, classe: 'insight__icone' }),
        el('span', {}, i.texto),
      ]);
    })),
  ]);
}

/**
 * Metas correntes (seção 24). `acoes` (opcional) é o botão do gestor para
 * definir uma nova meta a partir desta mesma tela — "Meu Desempenho" nunca
 * passa isso, porque o auditor não define a própria meta.
 */
export function renderMetas(dados, { titulo = 'Suas metas', acoes = null } = {}) {
  const metas = dados.metas ?? [];
  if (!metas.length && !acoes) return el('template');

  return el('section', { class: 'cartao' }, [
    el('div', { class: 'cartao__cabecalho' }, [
      el('h2', { class: 'cartao__titulo' }, titulo),
      acoes,
    ]),
    metas.length
      ? el('div', { class: 'metricas' }, metas.map((m) => {
        const rotulo = ROTULO_METRICA_META[m.metrica] ?? m.metrica;
        const tom = m.atingida === null ? null : (m.atingida ? 'ok' : 'atencao');
        const nota = m.atingida === null
          ? 'Sem dado suficiente no período para comparar com a meta'
          : (m.atingida ? 'Meta atingida' : 'Ainda não atingida');
        return metricaEl(
          rotulo,
          `${formatarValorMeta(m.metrica, m.valor_real)} / ${formatarValorMeta(m.metrica, Number(m.alvo))}`,
          nota,
          tom,
        );
      }))
      : el('p', { class: 'campo-dica' }, 'Nenhuma meta definida ainda.'),
  ]);
}

/**
 * Feedback do gestor (seção 26). `acoes` (opcional) é o botão do gestor para
 * registrar um novo feedback a partir do perfil do auditor.
 */
export function renderFeedback(dados, { titulo = 'Feedback do gestor', acoes = null } = {}) {
  const feedbacks = dados.feedbacks ?? [];
  if (!feedbacks.length && !acoes) return el('template');

  return el('section', { class: 'cartao' }, [
    el('div', { class: 'cartao__cabecalho' }, [
      el('h2', { class: 'cartao__titulo' }, titulo),
      acoes,
    ]),
    feedbacks.length
      ? el('ul', { class: 'insights' }, feedbacks.map((f) => el(
        'li',
        // Não lido ainda quando a página abriu: destaque leve, mesma lógica
        // de tom das outras seções — nunca cor decorativa sem significado.
        { class: `insight insight--${f.lido_em ? 'neutro' : 'ok'}` },
        [
          icone('notificacao', { tamanho: 18, classe: 'insight__icone' }),
          el('div', {}, [
            el('p', { class: 'campo-dica' }, [
              el('strong', {}, ROTULO_TIPO_FEEDBACK[f.tipo] ?? f.tipo),
              f.auditoria_numero ? ` · Auditoria ${f.auditoria_numero}` : '',
              ` · ${f.gestor_nome} · ${formatarData(f.created_at)}`,
            ]),
            el('p', {}, f.conteudo),
          ]),
        ],
      )))
      : el('p', { class: 'campo-dica' }, 'Nenhum feedback registrado ainda.'),
  ]);
}

/** O que ainda não existe (honestidade, seção 53). */
export function renderPendentes(dados) {
  const pendentes = dados.pendente ?? [];
  if (!pendentes.length) return el('template');

  return el('section', { class: 'cartao' }, [
    el('h2', { class: 'cartao__titulo' }, 'Em construção'),
    el('p', { class: 'campo-dica' },
      'Estes indicadores fazem parte do módulo de desempenho, mas ainda não têm '
      + 'a infraestrutura de dados necessária no sistema — não são exibidos com '
      + 'valor simulado.'),
    el('ul', { class: 'lista-simples' },
      pendentes.map((p) => el('li', {}, p))),
  ]);
}

export default {
  renderSemDados, renderResumo, renderEtapas, renderComplexidade, renderEvolucao,
  renderInsights, renderMetas, renderFeedback, renderPendentes,
};
