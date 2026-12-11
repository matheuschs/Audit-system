import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { icone } from '../../components/ui/icones.js';
import { el, limpar } from '../../utils/dom.js';
import appStore from '../../core/store.js';
import desempenhoApi from '../../services/api/desempenhoApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import {
  percentual, duracaoHumana, inteiro, data as formatarData, rotuloTipo, faixaHorario,
} from '../../utils/format.js';

/**
 * Home do perfil AUDITOR — 8 KPIs individuais, sem gráfico, sem ranking, sem
 * prioridades. Substitui a antiga `MeuDesempenhoPage` (gráficos/metas/
 * feedback) NESTA rota: aquele conteúdo continua existindo em `render.js`
 * para `PerfilAuditorPage` (o Gestor olhando um auditor da equipe), só não é
 * mais o que o próprio Auditor vê ao entrar no sistema.
 *
 * Cada KPI mostra "—" quando não há base para um número honesto (seção 53 do
 * pedido de implementação) — nunca "0%"/"0s" como se fosse desempenho ruim.
 */

const KPIS = [
  {
    chave: 'auditorias_periodo', rotulo: 'Auditorias no período', icone: 'auditoria', cor: 'azul',
    valor: (k) => inteiro(k.auditorias_periodo), nota: () => 'no período',
  },
  {
    chave: 'em_andamento', rotulo: 'Em andamento', icone: 'auditoria', cor: 'azul',
    valor: (k) => inteiro(k.em_andamento),
    nota: (k) => (k.auditorias_periodo > 0
      ? `${percentual((k.em_andamento / k.auditorias_periodo) * 100, { casas: 0 })} do total`
      : null),
  },
  {
    chave: 'concluidas', rotulo: 'Concluídas', icone: 'confirmar', cor: 'verde',
    valor: (k) => inteiro(k.concluidas),
    nota: (k) => (k.auditorias_periodo > 0
      ? `${percentual((k.concluidas / k.auditorias_periodo) * 100, { casas: 0 })} do total`
      : null),
  },
  {
    chave: 'conformidade_pct', rotulo: 'Conformidade', icone: 'indicadores', cor: 'verde',
    valor: (k) => percentual(k.conformidade_pct, { casas: 1 }),
    nota: (k) => (k.conformidade_pct === null ? 'Sem auditorias concluídas no período' : 'das auditorias concluídas'),
  },
  {
    chave: 'divergencias_encontradas', rotulo: 'Divergências encontradas', icone: 'alerta', cor: 'vermelho',
    valor: (k) => inteiro(k.divergencias_encontradas),
    nota: (k) => (k.divergencias_base_auditorias > 0
      ? `em ${inteiro(k.divergencias_base_auditorias)} auditoria${k.divergencias_base_auditorias === 1 ? '' : 's'}`
      : 'Nenhuma auditoria concluída no período'),
  },
  {
    chave: 'auditorias_no_prazo_pct', rotulo: 'Auditorias no prazo', icone: 'data', cor: 'roxo',
    valor: (k) => percentual(k.auditorias_no_prazo_pct, { casas: 0 }),
    nota: (k) => (k.auditorias_no_prazo_pct === null ? null : 'no período'),
  },
  {
    chave: 'tempo_medio_seg', rotulo: 'Tempo médio por auditoria', icone: 'desempenho', cor: 'teal',
    valor: (k) => duracaoHumana(k.tempo_medio_seg),
    nota: (k) => (k.tempo_medio_seg === null ? 'Sem auditorias concluídas no período' : 'no período'),
  },
  {
    chave: 'produtividade_diaria', rotulo: 'Produtividade diária', icone: 'produto', cor: 'azul',
    valor: (k) => (k.produtividade_diaria === null ? '—' : k.produtividade_diaria.toFixed(1).replace('.', ',')),
    nota: (k) => (k.produtividade_diaria === null ? 'Sem atividade registrada no período' : 'itens/dia útil'),
  },
];

function iniciaisDe(nome) {
  return (nome ?? '?')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();
}

export default class MeuDesempenhoHomePage extends PaginaAutenticada {
  #corpo = null;
  #dados = null;

  get titulo() {
    return 'Meu Desempenho';
  }

  get subtitulo() {
    return 'Acompanhe seus resultados e produtividade no período.';
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha' }, this.#renderEsqueleto());
    return this.#corpo;
  }

  #renderEsqueleto() {
    return [
      el('div', { class: 'metricas metricas--oito', 'aria-hidden': 'true' },
        Array.from({ length: 8 }, () => el('div', { class: 'metrica' }, [
          blocoSkeleton({ altura: '.7rem', largura: '60%' }),
          blocoSkeleton({ altura: '1.5rem', largura: '50%' }),
        ]))),
      el('div', { class: 'grade' }, [
        el('section', { class: 'cartao' }, [blocoSkeleton({ altura: '10rem' })]),
        el('section', { class: 'cartao' }, [blocoSkeleton({ altura: '10rem' })]),
      ]),
    ];
  }

  async aoMontar() {
    await this.#carregar();
  }

  async #carregar() {
    try {
      this.#dados = await desempenhoApi.meuDesempenho.home();
      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(
        el('section', { class: 'cartao' }, [
          el('p', { class: 'login__erro', role: 'alert' },
            mensagemDoErro(erro, 'Não foi possível carregar seu desempenho.')),
          el('button', {
            class: 'btn btn--secundario btn--pequeno', type: 'button',
            onclick: () => this.#carregar(),
          }, 'Tentar novamente'),
        ]),
      );
    }
  }

  #renderizar() {
    limpar(this.#corpo);
    this.#corpo.append(
      this.#renderCabecalhoUsuario(),
      this.#renderKpis(),
      el('div', { class: 'grade grade--desempenho' }, [
        this.#renderProximasAuditorias(),
        this.#renderResumoAcesso(),
      ]),
    );
  }

  #renderCabecalhoUsuario() {
    const usuario = appStore.get('usuario');
    const { escopo_resumo: escopoResumo } = this.#dados.acesso;
    return el('div', { class: 'cartao-usuario' }, [
      el('span', { class: 'cartao-usuario__avatar', 'aria-hidden': 'true' }, iniciaisDe(usuario?.nome)),
      el('div', {}, [
        el('strong', { class: 'cartao-usuario__nome' }, usuario?.nome ?? ''),
        el('span', { class: 'cartao-usuario__papel' }, `Auditor · ${escopoResumo.join(', ') || '—'}`),
      ]),
    ]);
  }

  #renderKpis() {
    const { kpis } = this.#dados;
    return el('div', { class: 'metricas metricas--oito' },
      KPIS.map((def) => {
        const nota = def.nota(kpis);
        return el('div', { class: 'metrica metrica--com-icone' }, [
          el('div', { class: `metrica__icone metrica__icone--${def.cor}` }, icone(def.icone, { tamanho: 18 })),
          el('span', { class: 'metrica__rotulo' }, def.rotulo),
          el('span', { class: 'metrica__valor' }, def.valor(kpis)),
          nota ? el('span', { class: 'texto-suave metrica__nota' }, nota) : null,
        ]);
      }));
  }

  #renderProximasAuditorias() {
    const { proximas_auditorias: proximas } = this.#dados;
    return el('section', { class: 'cartao' }, [
      el('div', { class: 'cartao__cabecalho' }, [
        el('h2', { class: 'cartao__titulo' }, 'Próximas auditorias'),
        el('a', { href: '/auditorias', 'data-rota': '', class: 'link-ver-todas' }, [
          'Ver todas ', icone('avancar', { tamanho: 16 }),
        ]),
      ]),
      proximas.length
        ? el('ul', { class: 'lista-simples' }, proximas.map((a) => this.#renderProximaAuditoria(a)))
        : el('p', { class: 'estado-vazio-cartao' }, 'Nenhuma auditoria no período.'),
    ]);
  }

  #renderProximaAuditoria(auditoria) {
    const dataFmt = formatarData(auditoria.data_prevista);
    const [dia, mes] = dataFmt === '—' ? ['—', ''] : dataFmt.split('/');
    return el('li', { class: 'proxima-auditoria' }, [
      el('div', { class: 'proxima-auditoria__data' }, [
        el('span', { class: 'proxima-auditoria__dia' }, dia),
        el('span', { class: 'proxima-auditoria__mes' }, mes),
      ]),
      el('div', { class: 'proxima-auditoria__info' }, [
        el('strong', {}, auditoria.nome_loja ?? 'Loja não informada'),
        el('span', { class: 'texto-suave' }, rotuloTipo(auditoria.tipo) ?? 'Tipo não informado'),
      ]),
      el('span', { class: 'texto-suave proxima-auditoria__hora' },
        faixaHorario(auditoria.hora_inicio_prevista, null)),
    ]);
  }

  #renderResumoAcesso() {
    const { acesso } = this.#dados;
    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Resumo do meu acesso'),
      el('dl', { class: 'resumo-acesso' }, [
        el('dt', {}, 'Perfil'), el('dd', {}, 'Auditor'),
        el('dt', {}, 'Permissões'),
        el('dd', {}, `${inteiro((appStore.get('permissoes') ?? []).length || acesso.permissoes_efetivas)} permissões efetivas`),
        el('dt', {}, 'Escopo de atuação'), el('dd', {}, acesso.escopo_resumo.join(', ') || '—'),
      ]),
    ]);
  }
}
