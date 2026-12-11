import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import DataTable from '../../components/data/DataTable.js';
import { campoSelecao, campoTexto } from '../../components/ui/campos.js';
import { barraFiltros } from '../../components/ui/filtros.js';
import { el } from '../../utils/dom.js';
import { inteiro, moeda, percentual } from '../../utils/format.js';
import indicadoresApi from '../../services/api/indicadoresApi.js';
import { regionais as regionaisApi, marcas as marcasApi } from '../../services/api/cadastroApi.js';

/**
 * Ranking de lojas por acuracidade ou por perda financeira.
 *
 * O endpoint não é paginado por cursor — devolve até `limit` linhas de uma
 * vez, já ordenadas pelo servidor. `DataTable` é reaproveitado mesmo assim:
 * o carregamento sempre devolve `tem_mais: false`, então o botão "carregar
 * mais" nunca aparece, e trocar um filtro chama `recarregar()` como em
 * qualquer outra tela — não há motivo para duplicar a lógica de tabela só
 * porque esta não usa cursor.
 */

const LIMITES = [
  { valor: '10', rotulo: '10 lojas' },
  { valor: '20', rotulo: '20 lojas' },
  { valor: '50', rotulo: '50 lojas' },
  { valor: '100', rotulo: '100 lojas' },
];

const ORDENACOES = [
  { valor: 'acuracidade', rotulo: 'Melhor acuracidade' },
  { valor: 'perda', rotulo: 'Maior perda financeira' },
];

export default class RankingLojasPage extends PaginaAutenticada {
  #tabela = null;
  #filtros = {
    periodo_inicio: '', periodo_fim: '', regional_id: '', marca_id: '', uf: '',
    ordenar: 'acuracidade', limit: '20',
  };
  #listas = { regionais: [], marcas: [] };
  #refs = {};
  #barra = null;

  get titulo() {
    return 'Ranking de lojas';
  }

  get subtitulo() {
    return 'Lojas ordenadas por acuracidade ou por divergência financeira absoluta.';
  }

  get acoes() {
    return [
      el('a', { class: 'btn btn--primario', href: '/dashboard', 'data-rota': '' }, 'Voltar ao painel'),
    ];
  }

  renderConteudo() {
    this.#tabela = this.filho(new DataTable({
      colunas: [
        {
          rotulo: 'Loja',
          render: (r) => el('div', {}, [
            el('strong', {}, r.loja.nome_loja),
            el('span', { class: 'sub mono' }, r.loja.codigo_loja),
          ]),
        },
        {
          rotulo: 'Local',
          render: (r) => [r.loja.cidade, r.loja.estado].filter(Boolean).join('/') || '—',
        },
        {
          rotulo: 'Auditorias',
          alinhamento: 'direita',
          render: (r) => el('span', { class: 'mono' }, inteiro(r.total_auditorias)),
        },
        {
          rotulo: 'Acuracidade (unidades)',
          alinhamento: 'direita',
          render: (r) => el('span', { class: 'mono' },
            r.acuracidade_sku_media === null ? '—' : percentual(r.acuracidade_sku_media)),
        },
        {
          rotulo: 'Acuracidade financeira',
          alinhamento: 'direita',
          render: (r) => el('span', { class: 'mono' },
            r.acuracidade_financeira_media === null ? '—' : percentual(r.acuracidade_financeira_media)),
        },
        {
          rotulo: 'Divergência absoluta',
          alinhamento: 'direita',
          render: (r) => el('span', { class: 'mono valor--falta' }, moeda(r.divergencia_absoluta_custo)),
        },
      ],
      carregar: async () => {
        const resposta = await indicadoresApi.ranking.lojas(this.#filtrosAtivos());
        return { data: resposta.data ?? [], meta: { tem_mais: false } };
      },
      aoClicarLinha: (r) => this.props.router.navegar(`/indicadores/evolucao-loja/${r.loja.id}`),
      vazio: 'Nenhuma loja com auditoria finalizada no período selecionado.',
    }));

    const container = el('div', { class: 'pilha' }, [this.#renderFiltros()]);
    this.#tabela.mount(container);
    return container;
  }

  async aoMontar() {
    try {
      const [r, m] = await Promise.all([regionaisApi.listar(), marcasApi.listar()]);
      this.#listas = { regionais: r.data, marcas: m.data };
      this.#preencherSelects();
    } catch {
      // Filtro sem opções de regional/marca não impede o uso da tela.
    }
  }

  #filtrosAtivos() {
    return Object.fromEntries(Object.entries(this.#filtros).filter(([, v]) => v));
  }

  #renderFiltros() {
    const periodoInicio = campoTexto({ rotulo: 'Período — de', nome: 'periodo_inicio', tipo: 'date' });
    const periodoFim = campoTexto({ rotulo: 'Período — até', nome: 'periodo_fim', tipo: 'date' });
    const regional = campoSelecao({ rotulo: 'Regional', nome: 'regional_id', vazio: 'Todas as regionais' });
    const marca = campoSelecao({ rotulo: 'Marca', nome: 'marca_id', vazio: 'Todas as marcas' });
    const uf = campoTexto({
      rotulo: 'UF', nome: 'uf', maxlength: 2, style: { textTransform: 'uppercase' },
    });
    const ordenar = campoSelecao({
      rotulo: 'Ordenar por', nome: 'ordenar', opcoes: ORDENACOES, valor: 'acuracidade',
    });
    const limite = campoSelecao({ rotulo: 'Quantidade', nome: 'limit', opcoes: LIMITES, valor: '20' });

    this.#refs = { regional, marca };

    const aplicar = () => {
      Object.assign(this.#filtros, {
        periodo_inicio: periodoInicio.valor(),
        periodo_fim: periodoFim.valor(),
        regional_id: regional.valor(),
        marca_id: marca.valor(),
        uf: uf.valor().toUpperCase(),
        ordenar: ordenar.valor(),
        limit: limite.valor(),
      });
      this.#tabela.recarregar();
      this.#barra.atualizar();
    };

    for (const campo of [periodoInicio, periodoFim, regional, marca, ordenar, limite]) {
      campo.input.addEventListener('change', aplicar);
    }
    let temporizador;
    uf.input.addEventListener('input', () => {
      clearTimeout(temporizador);
      temporizador = setTimeout(aplicar, 400);
    });
    this.aoDestruir(() => clearTimeout(temporizador));

    this.#barra = barraFiltros({
      campos: [
        periodoInicio.elemento, periodoFim.elemento, regional.elemento, marca.elemento,
        uf.elemento, ordenar.elemento, limite.elemento,
      ],
      estado: this.#filtros,
      // Não conta ordenar/limit: são opção de exibição, não filtro que
      // restringe resultado — sempre têm valor padrão truthy.
      chaves: ['periodo_inicio', 'periodo_fim', 'regional_id', 'marca_id', 'uf'],
      classeFiltros: 'filtros--largo',
      aoLimpar: () => {
        periodoInicio.definir('');
        periodoFim.definir('');
        regional.definir('');
        marca.definir('');
        uf.definir('');
        Object.assign(this.#filtros, {
          periodo_inicio: '', periodo_fim: '', regional_id: '', marca_id: '', uf: '',
        });
        this.#tabela.recarregar();
        this.#barra.atualizar();
      },
    });
    return this.#barra.elemento;
  }

  #preencherSelects() {
    const { regional, marca } = this.#refs;
    for (const r of this.#listas.regionais) regional.input.append(el('option', { value: r.id }, r.nome));
    for (const m of this.#listas.marcas) marca.input.append(el('option', { value: m.id }, m.nome));
  }
}
