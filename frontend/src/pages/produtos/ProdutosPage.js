import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import DataTable from '../../components/data/DataTable.js';
import { barraFiltros } from '../../components/ui/filtros.js';
import { icone } from '../../components/ui/icones.js';
import { metrica } from '../../components/ui/Metricas.js';
import { botaoMenuAcoes } from '../../components/ui/menuAcoes.js';
import { abrirImportacaoSkus } from './ImportarSkusModal.js';
import { abrirFormularioProduto } from './formularioProduto.js';
import { abrirApagarCatalogo } from './apagarCatalogo.js';
import { el } from '../../utils/dom.js';
import { inteiro, numero } from '../../utils/format.js';
import { skuCincoDigitos } from '../../utils/prefixosEan.js';
import { produtos } from '../../services/api/cadastroApi.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * Catálogo ÚNICO de SKUs (`/produtos`), igual para todas as lojas.
 *
 * Desde a migration 1700000052_catalogo_unico a SKU é o mesmo produto em
 * qualquer loja: não há mais "escolher a loja" nem catálogo por loja. A
 * quantidade de cada produto NÃO mora aqui — o saldo entra pela importação de
 * cada auditoria (loja por loja).
 */

/** Situação escolhida no filtro → parâmetros da listagem. */
const SITUACOES = [
  { valor: '', rotulo: 'Todas as situações', filtro: {} },
  { valor: 'ativos', rotulo: 'Ativos', filtro: { ativo: 'true' } },
  { valor: 'criticos', rotulo: 'Críticos', filtro: { critico: 'true' } },
  { valor: 'provisorios', rotulo: 'Provisórios (completar cadastro)', filtro: { provisorio: 'true' } },
  { valor: 'sem_ean', rotulo: 'Sem código de barras', filtro: { sem_codigo_barras: 'true' } },
  { valor: 'inativos', rotulo: 'Inativos', filtro: { ativo: 'false' } },
];

const ehProvisorio = (p) => p.origem_cadastro === 'IMPORTACAO' && !p.ativo
  && !p.categoria && !p.codigos_barras.length;

/**
 * SKU de 5 dígitos que vem dentro do EAN-13. Número que não é EAN-13 não é SKU: ele aparece como
 * código de barras, e aqui fica "—". Código com letra é SKU de verdade e aparece como está.
 */
function skuExibida(p) {
  const candidatos = [p.codigo_produto, ...(p.codigos_barras ?? []).map((c) => c.codigo_barras)];
  for (const codigo of candidatos) {
    const sku = skuCincoDigitos(codigo);
    if (sku) return sku;
  }
  return /^\d+$/.test(p.codigo_produto) ? '—' : p.codigo_produto;
}

export default class ProdutosPage extends PaginaAutenticada {
  #tabela = null;
  #filtros = { q: '', categoria: '', situacao: '' };
  #campos = {};
  #barra = null;
  #resumo = null;
  #areaResumo = null;

  get titulo() {
    return 'Produtos';
  }

  get subtitulo() {
    return 'Catálogo único de SKUs, igual para todas as lojas. A quantidade de cada produto não fica aqui: '
      + 'o saldo entra na importação de cada auditoria.';
  }

  get acoes() {
    const acoes = [];

    if (sessao.pode('produto.importar')) {
      acoes.push(el('button', {
        class: 'btn btn--secundario', type: 'button',
        onclick: () => abrirImportacaoSkus({ aoImportar: () => this.#recarregarTudo() }),
      }, [icone('enviar'), 'Importar SKUs']));
    }

    // Apagar o catálogo inteiro: só o Administrador (a API também recusa os demais).
    if (sessao.temPerfil('ADMIN') && sessao.pode('produto.importar')) {
      acoes.push(botaoMenuAcoes({
        rotulo: 'Mais ações do catálogo',
        itens: [{
          rotulo: 'Apagar todas as SKUs… (só Administrador)', icone: 'excluir', perigo: true,
          executar: () => this.#apagarCatalogo(),
        }],
      }));
    }

    if (sessao.pode('produto.criar')) {
      acoes.push(el('button', {
        class: 'btn btn--destaque', type: 'button',
        onclick: () => abrirFormularioProduto({ aoSalvar: () => this.#recarregarTudo() }),
      }, 'Novo produto'));
    }

    return acoes;
  }

  renderConteudo() {
    this.#areaResumo = el('div', { class: 'metricas prod-kpis' });

    this.#tabela = this.filho(
      new DataTable({
        colunas: [
          {
            rotulo: 'SKU',
            classe: 'mono',
            render: (p) => skuExibida(p),
          },
          {
            rotulo: 'Descrição',
            render: (p) => el('div', {}, [
              el('strong', {}, p.descricao),
              el('span', { class: 'sub' }, p.categoria ?? 'sem categoria'),
            ]),
          },
          {
            rotulo: 'Códigos de barras',
            render: (p) => (p.codigos_barras.length
              ? el('div', { class: 'chips' }, p.codigos_barras.map((c) => el('span', { class: `chip ${c.principal ? 'chip--destaque' : ''}` }, [
                c.codigo_barras,
                Number(c.fator_conversao) !== 1 ? el('em', { class: 'chip__fator' }, ` ×${numero(c.fator_conversao)}`) : null,
              ])))
              : el('span', { class: 'texto-suave' }, 'sem código')),
          },
          { chave: 'unidade_medida', rotulo: 'Un.' },
          {
            rotulo: 'Situação',
            render: (p) => el('div', { class: 'chips' }, [
              p.marcado_critico ? el('span', { class: 'selo selo--atencao' }, 'Crítico') : null,
              ehProvisorio(p) ? el('span', { class: 'selo selo--info' }, 'Provisório') : null,
              !p.ativo && !ehProvisorio(p) ? el('span', { class: 'selo selo--neutro' }, 'Inativo') : null,
              p.ativo && p.origem_cadastro === 'IMPORTACAO' ? el('span', { class: 'selo selo--ok' }, 'Da importação') : null,
            ].filter(Boolean)),
          },
        ],
        carregar: (cursor) => produtos.listar({
          ...this.#parametros(), cursor, limit: 25,
        }),
        aoClicarLinha: sessao.pode('produto.editar')
          ? (p) => abrirFormularioProduto({ produto: p, aoSalvar: () => this.#recarregarTudo() })
          : null,
        vazio: 'Nenhuma SKU com esses filtros. Use "Importar SKUs" para carregar o catálogo.',
      }),
    );

    const lista = el('div', { class: 'pilha', id: 'prod-tabela' }, [this.#renderFiltros()]);
    this.#tabela.mount(lista);

    return el('div', { class: 'pilha cad-pagina' }, [this.#explicacao(), this.#areaResumo, lista]);
  }

  async aoMontar() {
    await this.#carregarResumo();
  }

  // --- peças -----------------------------------------------------------------------------------

  #parametros() {
    const { q, categoria, situacao } = this.#filtros;
    const extra = SITUACOES.find((s) => s.valor === situacao)?.filtro ?? {};
    return { ...(q ? { q } : {}), ...(categoria ? { categoria } : {}), ...extra };
  }

  #recarregarTudo() {
    this.#tabela?.recarregar();
    return this.#carregarResumo();
  }

  async #carregarResumo() {
    try {
      this.#resumo = await produtos.resumo();
      this.#desenharResumo();
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível carregar o resumo do catálogo.'));
    }
  }

  #filtrarPor(situacao) {
    this.#campos.situacao.value = situacao;
    this.#aplicar();
    document.getElementById('prod-tabela')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  #desenharResumo() {
    const r = this.#resumo;
    if (!r || !this.#areaResumo) return;
    const porcento = (n) => `${r.total ? ((n / r.total) * 100).toFixed(1).replace('.', ',') : '0'}% do catálogo`;
    const comEan = r.total - r.sem_codigo_barras;
    this.#areaResumo.replaceChildren(
      metrica({ rotulo: 'SKUs no catálogo', valor: inteiro(r.total), detalhe: 'valem para todas as lojas', nomeIcone: 'produto' }),
      metrica({ rotulo: 'Com código de barras', valor: inteiro(comEan), detalhe: porcento(comEan), modificador: 'ok', nomeIcone: 'confirmar' }),
      metrica({
        rotulo: 'Sem código de barras', valor: inteiro(r.sem_codigo_barras), detalhe: 'ver as SKUs', nomeIcone: 'alerta',
        modificador: r.sem_codigo_barras ? 'atencao' : undefined, href: 'sem_ean', aoNavegar: (s) => this.#filtrarPor(s),
      }),
      metrica({
        rotulo: 'Provisórios', valor: inteiro(r.provisorios), detalhe: 'criados pelo saldo — completar', nomeIcone: 'atualizar',
        modificador: r.provisorios ? 'atencao' : undefined, href: 'provisorios', aoNavegar: (s) => this.#filtrarPor(s),
      }),
    );
  }

  /** A diferença entre as duas importações, para quem abre a aba pela primeira vez. */
  #explicacao() {
    return el('section', { class: 'cartao prod-explica', 'aria-label': 'Catálogo e saldo' }, [
      el('div', { class: 'prod-explica__col' }, [
        icone('produto', { tamanho: 22 }),
        el('div', {}, [
          el('strong', {}, 'Produtos: o catálogo'),
          el('p', { class: 'sub' }, 'Todas as SKUs, iguais para todas as lojas: código, nome, código de barras e categoria. Sem quantidade.'),
        ]),
      ]),
      el('span', { class: 'prod-explica__seta', 'aria-hidden': 'true' }, icone('avancar', { tamanho: 20 })),
      el('div', { class: 'prod-explica__col' }, [
        icone('auditoria', { tamanho: 22 }),
        el('div', {}, [
          el('strong', {}, 'Auditoria: o saldo'),
          el('p', { class: 'sub' }, 'Importado dentro de cada auditoria, loja por loja: só as SKUs com saldo positivo. É o que a contagem compara.'),
        ]),
      ]),
    ]);
  }

  #aplicar() {
    Object.assign(this.#filtros, {
      q: this.#campos.q.value.trim(),
      categoria: this.#campos.categoria.value,
      situacao: this.#campos.situacao.value,
    });
    this.#tabela?.recarregar();
    this.#barra?.atualizar();
  }

  #renderFiltros() {
    const q = el('input', {
      type: 'search', class: 'campo', placeholder: 'Buscar código, nome ou código de barras…', 'aria-label': 'Buscar produto',
    });
    const categoria = el('select', { class: 'campo', 'aria-label': 'Filtrar por categoria' }, [
      el('option', { value: '' }, 'Todas as categorias'),
    ]);
    const situacao = el('select', { class: 'campo', 'aria-label': 'Filtrar por situação' },
      SITUACOES.map((s) => el('option', { value: s.valor }, s.rotulo)));
    this.#campos = { q, categoria, situacao };

    produtos.categorias().then(({ data }) => {
      for (const c of data) categoria.append(el('option', { value: c }, c));
    }).catch(() => {});

    let tempo;
    q.addEventListener('input', () => { clearTimeout(tempo); tempo = setTimeout(() => this.#aplicar(), 350); });
    this.aoDestruir(() => clearTimeout(tempo));
    categoria.addEventListener('change', () => this.#aplicar());
    situacao.addEventListener('change', () => this.#aplicar());

    this.#barra = barraFiltros({
      campos: [q, categoria, situacao],
      estado: this.#filtros,
      chaves: ['q', 'categoria', 'situacao'],
      aoLimpar: () => {
        q.value = '';
        categoria.value = '';
        situacao.value = '';
        this.#aplicar();
      },
    });
    return this.#barra.elemento;
  }

  /** Total lido na hora do clique: o número que a pessoa vai digitar precisa estar atual. */
  async #apagarCatalogo() {
    try {
      const { total } = await produtos.resumo();
      if (!total) {
        toast.info('O catálogo não tem SKUs.');
        return;
      }
      abrirApagarCatalogo({ totalProdutos: total, aoApagar: () => this.#recarregarTudo() });
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível consultar o catálogo.'));
    }
  }
}
