import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { campoSelecao, campoTexto } from '../../components/ui/campos.js';
import { el, limpar } from '../../utils/dom.js';
import { moeda } from '../../utils/format.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { icone } from '../../components/ui/icones.js';
import { mensagemDoErro } from '../../services/erros.js';
import { naoConformidades as ncApi } from '../../services/api/redeApi.js';
import { regionaisDasLojas } from './regionaisDasLojas.js';
import sessao from '../../services/sessao.js';
import { siglaDoCanal } from '../produtos/canalLoja.js';
import { anexarListaDeLojas } from '../../components/ui/listaDeLojas.js';
import {
  FAIXA_ATENCAO, META, ROTULO_FAIXA, dataLonga, faixa, pct, pp,
} from '../../components/charts/EvolucaoChart.js';

/**
 * Conformidade: uma loja por card, com os números da ÚLTIMA auditoria finalizada (24/11/2026,
 * substitui a lista de divergências da rede).
 *
 * O caminho é em três níveis, cada um já existente em outra tela:
 *   1. aqui, os cards (uma linha por loja do escopo, RN-35);
 *   2. clicar no card → Evolução da loja (`/indicadores/evolucao-loja/:id`): gráfico e a lista de
 *      todas as auditorias realizadas;
 *   3. clicar numa auditoria → as divergências dela (`/auditorias/:id/divergencias`).
 *
 * Só entram auditorias FINALIZADAS: é nelas que os indicadores ficam congelados (RN-31).
 */

const SITUACOES = [
  { valor: 'critico', rotulo: 'Crítico' },
  { valor: 'atencao', rotulo: 'Atenção' },
  { valor: 'ok', rotulo: 'Dentro da meta' },
  { valor: 'sem', rotulo: 'Sem auditoria' },
];

const ORDENACOES = [
  { valor: 'pior', rotulo: 'Pior acuracidade primeiro' },
  { valor: 'impacto', rotulo: 'Maior impacto financeiro' },
  { valor: 'recente', rotulo: 'Auditoria mais recente' },
  { valor: 'nome', rotulo: 'Nome da loja (A–Z)' },
];

const inteiro = (v) => Number(v).toLocaleString('pt-BR');

/** Valor em milhões ("R$ 2,85 mi") quando o número inteiro não cabe no KPI; abaixo disso, a moeda completa. */
const moedaCompacta = (v) => (Math.abs(v) >= 1e6
  ? `R$ ${(v / 1e6).toFixed(2).replace('.', ',')} mi`
  : moeda(v));

const situacaoDe = (item) => (item.ultima_auditoria?.acuracidade_financeira == null
  ? 'sem'
  : faixa(item.ultima_auditoria.acuracidade_financeira));

export default class NaoConformidadesPage extends PaginaAutenticada {
  #corpo = null;
  #dados = [];
  #regionais = [];
  #filtros = { q: '', regional: '', situacao: '', ordenar: 'pior' };
  #grade = null;

  get titulo() { return 'Conformidade'; }

  get subtitulo() {
    return 'Cada loja com a sua última auditoria finalizada. Clique no card para ver todas as auditorias da loja.';
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'cfm' }, [blocoSkeleton({ altura: '6rem' }), blocoSkeleton({ altura: '16rem' })]);
    return this.#corpo;
  }

  async aoMontar() {
    try {
      const lojas = await ncApi.lojas();
      this.#dados = lojas.data;
      // O filtro usa as regionais das próprias lojas (já filtradas pelo escopo de quem vê).
      this.#regionais = regionaisDasLojas(this.#dados);
      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(el('p', { class: 'login__erro', role: 'alert' },
        mensagemDoErro(erro, 'Não foi possível carregar as lojas.')));
    }
  }

  #renderizar() {
    limpar(this.#corpo);
    this.#grade = el('div');
    this.#corpo.append(this.#resumo(), this.#barra(), this.#grade);
    this.#desenharGrade();
  }

  // --- resumo -------------------------------------------------------------------

  #resumo() {
    const comAud = this.#dados.filter((x) => x.ultima_auditoria?.acuracidade_financeira != null);
    const media = comAud.length
      ? comAud.reduce((s, x) => s + x.ultima_auditoria.acuracidade_financeira, 0) / comAud.length
      : null;
    const criticas = this.#dados.filter((x) => situacaoDe(x) === 'critico').length;
    const impacto = comAud.reduce((s, x) => s + (x.ultima_auditoria.impacto_absoluto_custo ?? 0), 0);

    const kpi = (tom, ico, rotulo, valor, sub, titulo) => el('div', { class: `cfm-kpi cfm-kpi--${tom}`, title: titulo }, [
      el('span', { class: 'cfm-kpi__icone', 'aria-hidden': 'true' }, icone(ico, { tamanho: 20 })),
      el('div', { class: 'cfm-kpi__texto' }, [
        el('span', { class: 'cfm-kpi__rotulo' }, rotulo),
        el('strong', { class: 'cfm-kpi__valor' }, valor),
        el('span', { class: 'cfm-kpi__nota' }, sub),
      ]),
    ]);

    return el('div', { class: 'cfm-kpis' }, [
      kpi('branco', 'loja', 'Lojas com auditoria', `${inteiro(comAud.length)} de ${inteiro(this.#dados.length)}`,
        'considera a última auditoria finalizada de cada loja'),
      kpi('branco', 'indicadores', 'Acuracidade financeira média', media === null ? '—' : pct(media), `meta ${META}%`),
      kpi('marinho', 'alerta', 'Lojas em situação crítica', inteiro(criticas), `abaixo de ${FAIXA_ATENCAO}% na última auditoria`),
      kpi('teal', 'relatorio', 'Impacto das últimas auditorias', moedaCompacta(impacto),
        'divergência absoluta a custo', moeda(impacto)),
    ]);
  }

  // --- filtros ------------------------------------------------------------------

  #barra() {
    const busca = campoTexto({ rotulo: 'Buscar loja', nome: 'q', placeholder: 'Código ou nome', valor: this.#filtros.q });
    const regional = campoSelecao({
      rotulo: 'Regional', nome: 'regional', vazio: 'Todas as regionais', valor: this.#filtros.regional,
      opcoes: this.#regionais.map((r) => ({ valor: r.nome, rotulo: r.nome })),
    });
    const situacao = campoSelecao({
      rotulo: 'Situação', nome: 'situacao', vazio: 'Todas as situações', valor: this.#filtros.situacao, opcoes: SITUACOES,
    });
    const ordenar = campoSelecao({ rotulo: 'Ordenar por', nome: 'ordenar', opcoes: ORDENACOES, valor: this.#filtros.ordenar });

    const aplicar = () => {
      this.#filtros = {
        q: busca.valor(), regional: regional.valor(), situacao: situacao.valor(), ordenar: ordenar.valor(),
      };
      this.#desenharGrade();
    };
    let t;
    busca.input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(aplicar, 200); });
    this.aoDestruir(anexarListaDeLojas(busca.input).destruir);
    this.aoDestruir(() => clearTimeout(t));
    for (const c of [regional, situacao, ordenar]) c.input.addEventListener('change', aplicar);

    return el('section', { class: 'cfm-barra', 'aria-label': 'Filtros' },
      [busca.elemento, regional.elemento, situacao.elemento, ordenar.elemento]);
  }

  // --- cards --------------------------------------------------------------------

  #desenharGrade() {
    const f = this.#filtros;
    const q = f.q.trim().toLowerCase();
    const lista = this.#dados
      .filter((x) => (!q || `${x.loja.codigo_loja} ${x.loja.nome_loja}`.toLowerCase().includes(q))
        && (!f.regional || x.loja.regional === f.regional)
        && (!f.situacao || situacaoDe(x) === f.situacao));

    const ult = (x) => x.ultima_auditoria;
    const ordem = {
      pior: (a, b) => (ult(a)?.acuracidade_financeira ?? 999) - (ult(b)?.acuracidade_financeira ?? 999),
      impacto: (a, b) => (ult(b)?.impacto_absoluto_custo ?? -1) - (ult(a)?.impacto_absoluto_custo ?? -1),
      recente: (a, b) => String(ult(b)?.finalizada_em ?? '').localeCompare(String(ult(a)?.finalizada_em ?? '')),
      nome: (a, b) => a.loja.nome_loja.localeCompare(b.loja.nome_loja, 'pt-BR'),
    }[f.ordenar];

    limpar(this.#grade);
    if (!lista.length) {
      this.#grade.append(el('p', { class: 'texto-suave' }, 'Nenhuma loja com esses filtros.'));
      return;
    }
    const ordenada = [...lista].sort(ordem);
    const comAud = ordenada.filter((x) => x.ultima_auditoria);
    const semAud = ordenada.filter((x) => !x.ultima_auditoria);
    this.#grade.append(el('div', { class: 'cfm-secoes' }, [
      comAud.length ? el('div', { class: 'cfm__grade' }, comAud.map((x) => this.#card(x))) : null,
      semAud.length ? el('h2', { class: 'cfm-secao' }, ['Sem auditoria finalizada', el('span', {}, inteiro(semAud.length))]) : null,
      semAud.length ? el('div', { class: 'cfm__grade cfm__grade--leve' }, semAud.map((x) => this.#card(x))) : null,
    ]));
  }

  /** Onde o card leva: a evolução da loja; sem permissão para ela, direto às divergências da última auditoria. */
  #destino(item) {
    const podeEvolucao = sessao.pode('indicador.visualizar') || sessao.pode('indicador.historico_loja');
    return podeEvolucao
      ? `/indicadores/evolucao-loja/${item.loja.id}`
      : `/auditorias/${item.ultima_auditoria.id}/divergencias`;
  }

  #card(item) {
    const { loja, ultima_auditoria: u } = item;
    const situacao = situacaoDe(item);

    const cab = el('div', { class: 'cfm-card__cab' }, [
      el('div', {}, [
        el('strong', { class: 'cfm-card__nome' }, [
          `${loja.codigo_loja} · ${loja.nome_loja}`,
          // LJ (loja), VD ou HB (híbrida), pelo canal cadastrado; canal desconhecido sai sem etiqueta.
          siglaDoCanal(loja.canal)
            ? el('span', { class: 'cfm-card__canal', title: siglaDoCanal(loja.canal).nome }, siglaDoCanal(loja.canal).sigla)
            : null,
        ]),
        el('span', { class: 'cfm-card__sub' }, [loja.uf, loja.regional].filter(Boolean).join(' · ')),
      ]),
      situacao === 'sem'
        ? el('span', { class: 'cfm-selo cfm-selo--sem' }, 'Sem auditoria')
        : el('span', { class: `cfm-selo cfm-selo--${situacao}` }, ROTULO_FAIXA[situacao]),
    ]);

    if (!u) {
      return el('article', { class: 'cfm-card cfm-card--vazio' }, [
        cab, el('p', { class: 'cfm-card__vazio' }, 'Nenhuma auditoria finalizada nesta loja ainda.'),
      ]);
    }

    const metrica = (rotulo, valor, extra, destaque = false) => el('div', {
      class: `cfm-card__metrica${destaque ? ' cfm-card__metrica--destaque' : ''}`,
    }, [
      el('span', { class: 'cfm-card__rotulo' }, rotulo),
      el('strong', { class: 'cfm-card__valor' }, valor),
      ...[].concat(extra),
    ]);
    // Barra até a meta: o traço teal marca os 95%.
    const barraMeta = u.acuracidade_financeira == null ? null : el('div', { class: 'cfm-meta', 'aria-hidden': 'true' }, [
      el('i', { class: 'cfm-meta__preenchido', style: `width:${Math.min(Math.max(u.acuracidade_financeira, 1.5), 100)}%` }),
      el('b', { class: 'cfm-meta__marca', style: `left:${META}%` }),
    ]);
    const delta = u.variacao_financeira;
    const chip = delta === null || delta === undefined ? null : el('span', {
      class: `cfm-card__delta cfm-card__delta--${delta >= 0 ? 'sobe' : 'desce'}`,
    }, [icone(delta >= 0 ? 'subindo' : 'descendo', { tamanho: 12 }), ` ${pp(delta)}`]);

    return el('a', {
      class: `cfm-card cfm-card--${situacao}`,
      href: this.#destino(item),
      'data-rota': '',
      'aria-label': `Ver as auditorias da loja ${loja.nome_loja}`,
    }, [
      cab,
      el('p', { class: 'cfm-card__ultima' }, [
        'Última auditoria: ', el('strong', {}, u.numero),
        ` · ${dataLonga(u.finalizada_em)}${u.tipo ? ` · ${u.tipo[0] + u.tipo.slice(1).toLowerCase()}` : ''}`,
      ]),
      el('div', { class: 'cfm-card__metricas' }, [
        metrica('Financeira', u.acuracidade_financeira == null ? '—' : pct(u.acuracidade_financeira), [barraMeta, chip], true),
        metrica('SKU', u.acuracidade_sku == null ? '—' : pct(u.acuracidade_sku)),
      ]),
      el('div', { class: 'cfm-card__rodape' }, [
        el('span', {}, [el('b', {}, inteiro(u.divergencias)), u.divergencias === 1 ? ' divergência' : ' divergências']),
        el('span', {}, [el('b', {}, inteiro(u.criticas)), u.criticas === 1 ? ' crítica' : ' críticas']),
        el('span', {}, [el('b', {}, moeda(u.impacto_absoluto_custo)), ' de impacto']),
      ]),
      el('span', { class: 'cfm-card__ver' }, [
        `${item.total_auditorias} ${item.total_auditorias === 1 ? 'auditoria realizada' : 'auditorias realizadas'}`,
        el('span', { class: 'cfm-card__seta' }, icone('avancar', { tamanho: 16 })),
      ]),
    ]);
  }
}
