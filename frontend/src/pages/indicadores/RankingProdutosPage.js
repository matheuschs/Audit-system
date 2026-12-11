import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import DataTable from '../../components/data/DataTable.js';
import { campoSelecao, campoTexto } from '../../components/ui/campos.js';
import { barraFiltros } from '../../components/ui/filtros.js';
import { el } from '../../utils/dom.js';
import { inteiro, moeda, numero } from '../../utils/format.js';
import indicadoresApi from '../../services/api/indicadoresApi.js';
import { regionais as regionaisApi, marcas as marcasApi } from '../../services/api/cadastroApi.js';

/**
 * Ranking de produtos que mais causam divergência na rede.
 *
 * O `tipo` selecionado muda o significado de "valor" — perda/sobra são
 * dinheiro, falta é contagem de ocorrências, reincidência é contagem de
 * lojas distintas — e o rótulo da coluna precisa acompanhar. Como o cabeçalho
 * do `DataTable` é fixado na construção, a tabela é reconstruída inteira a
 * cada troca de filtro (não só `recarregar()`), para o rótulo nunca ficar
 * desalinhado com o dado exibido.
 */

const TIPOS = [
  { valor: 'perda', rotulo: 'Maior perda (R$)' },
  { valor: 'falta', rotulo: 'Mais faltas' },
  { valor: 'sobra', rotulo: 'Maior sobra (R$)' },
  { valor: 'reincidencia', rotulo: 'Reincidência' },
  { valor: 'risco', rotulo: 'Score de risco' },
];

const LIMITES = [
  { valor: '10', rotulo: '10 produtos' },
  { valor: '20', rotulo: '20 produtos' },
  { valor: '50', rotulo: '50 produtos' },
  { valor: '100', rotulo: '100 produtos' },
];

const ROTULO_COLUNA_VALOR = {
  perda: 'Perda',
  falta: 'Ocorrências de falta',
  sobra: 'Sobra',
  reincidencia: 'Reincidência',
  risco: 'Score de risco',
};

export default class RankingProdutosPage extends PaginaAutenticada {
  #tabela = null;
  #containerTabela = null;
  #filtros = {
    periodo_inicio: '', periodo_fim: '', regional_id: '', marca_id: '', uf: '',
    tipo: 'perda', limit: '20',
  };
  #listas = { regionais: [], marcas: [] };
  #refs = {};
  #barra = null;

  get titulo() {
    return 'Ranking de produtos';
  }

  get subtitulo() {
    return 'Produtos que mais causam divergência na rede.';
  }

  get acoes() {
    return [
      el('a', { class: 'btn btn--primario', href: '/dashboard', 'data-rota': '' }, 'Voltar ao painel'),
    ];
  }

  renderConteudo() {
    this.#containerTabela = el('div');
    this.aoDestruir(() => this.#tabela?.destroy());
    this.#montarTabela();

    return el('div', { class: 'pilha' }, [this.#renderFiltros(), this.#containerTabela]);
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

  #formatarValor(valor) {
    const tipo = this.#filtros.tipo;
    if (tipo === 'falta') return `${inteiro(valor)} ocorrência(s)`;
    if (tipo === 'reincidencia') return `${inteiro(valor)} loja(s)`;
    // Score composto (seção 29), 0-100 — não é dinheiro nem contagem, é uma
    // posição relativa entre os produtos deste recorte.
    if (tipo === 'risco') return `${numero(valor)} / 100`;
    return moeda(valor);
  }

  #montarTabela() {
    this.#tabela?.destroy();

    this.#tabela = new DataTable({
      colunas: [
        {
          rotulo: 'Produto',
          render: (r) => el('div', {}, [
            el('strong', {}, r.produto.descricao),
            el('span', { class: 'sub mono' }, r.produto.codigo_produto),
          ]),
        },
        {
          rotulo: ROTULO_COLUNA_VALOR[this.#filtros.tipo] ?? 'Valor',
          alinhamento: 'direita',
          render: (r) => el('span', { class: 'mono' }, this.#formatarValor(r.valor)),
        },
      ],
      carregar: async () => {
        const resposta = await indicadoresApi.ranking.produtos(this.#filtrosAtivos());
        return { data: resposta.data ?? [], meta: { tem_mais: false } };
      },
      vazio: 'Nenhum produto com divergência no período selecionado.',
    });
    this.#tabela.mount(this.#containerTabela);
  }

  #renderFiltros() {
    const periodoInicio = campoTexto({ rotulo: 'Período — de', nome: 'periodo_inicio', tipo: 'date' });
    const periodoFim = campoTexto({ rotulo: 'Período — até', nome: 'periodo_fim', tipo: 'date' });
    const regional = campoSelecao({ rotulo: 'Regional', nome: 'regional_id', vazio: 'Todas as regionais' });
    const marca = campoSelecao({ rotulo: 'Marca', nome: 'marca_id', vazio: 'Todas as marcas' });
    const uf = campoTexto({
      rotulo: 'UF', nome: 'uf', maxlength: 2, style: { textTransform: 'uppercase' },
    });
    const tipo = campoSelecao({ rotulo: 'Critério', nome: 'tipo', opcoes: TIPOS, valor: 'perda' });
    const limite = campoSelecao({ rotulo: 'Quantidade', nome: 'limit', opcoes: LIMITES, valor: '20' });

    this.#refs = { regional, marca };

    const aplicar = () => {
      Object.assign(this.#filtros, {
        periodo_inicio: periodoInicio.valor(),
        periodo_fim: periodoFim.valor(),
        regional_id: regional.valor(),
        marca_id: marca.valor(),
        uf: uf.valor().toUpperCase(),
        tipo: tipo.valor(),
        limit: limite.valor(),
      });
      this.#montarTabela();
      this.#barra.atualizar();
    };

    for (const campo of [periodoInicio, periodoFim, regional, marca, tipo, limite]) {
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
        uf.elemento, tipo.elemento, limite.elemento,
      ],
      estado: this.#filtros,
      // Não conta tipo/limit: são opção de exibição, não filtro que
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
        this.#montarTabela();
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
