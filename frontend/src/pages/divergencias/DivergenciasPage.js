import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import DataTable from '../../components/data/DataTable.js';
import { abrirModal, confirmar } from '../../components/ui/Modal.js';
import { campoArea, campoSelecao, campoTexto } from '../../components/ui/campos.js';
import { barraFiltros } from '../../components/ui/filtros.js';
import { el, limpar } from '../../utils/dom.js';
import { dataHora, inteiro, moeda, numero, percentual } from '../../utils/format.js';
import { resultado as resultadoApi } from '../../services/api/resultadoApi.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import { produtos } from '../../services/api/cadastroApi.js';
import tratativaApi from '../../services/api/tratativaApi.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import { icone } from '../../components/ui/icones.js';
import { mensagemDoErro } from '../../services/erros.js';
import { escolherDestinos } from './recontagemDestinos.js';
import {
  comSinal, STATUS_AJUSTE,
} from './editarQuantidade.js';
import { historicoItem } from '../../components/tratativa/HistoricoItem.js';
import { botaoMenuAcoes } from '../../components/ui/menuAcoes.js';
import { skuCincoDigitos } from '../../utils/prefixosEan.js';
import { celulaLido } from './lidoEditavel.js';
import { abrirEdicaoDeQuantidadeTotal } from './editarQuantidadeTotal.js';

/**
 * Divergências apuradas.
 *
 * A tela é organizada em torno de uma pergunta: **o que eu trato primeiro?**
 * Por isso a ordenação padrão é impacto financeiro absoluto, e não código de
 * produto — ninguém trata doze mil divergências em ordem alfabética.
 *
 * O painel do topo mostra líquida e absoluta lado a lado (RN-25). Publicar só
 * a líquida transformaria mil reais de falta com mil de sobra em "auditoria
 * perfeita", que é o oposto do que aconteceu.
 */

const CLASSIFICACOES = [
  { valor: '', rotulo: 'Todas as classificações' },
  { valor: 'FALTA', rotulo: 'Falta' },
  { valor: 'SOBRA', rotulo: 'Sobra' },
  { valor: 'NAO_LOCALIZADO', rotulo: 'Não localizado' },
  { valor: 'INESPERADO', rotulo: 'Inesperado' },
  { valor: 'CONFORME', rotulo: 'Conforme' },
  { valor: 'CONFORME_APOS_RECONTAGEM', rotulo: 'Conforme após recontagem' },
];

// Mesmo valor do servidor (`resultado.repository.js`): produtos sem categoria.
const SEM_CATEGORIA = '__SEM_CATEGORIA__';

const ORDENACOES = [
  { valor: 'impacto_desc', rotulo: 'Maior impacto financeiro' },
  { valor: 'quantidade_desc', rotulo: 'Maior diferença de quantidade' },
  { valor: 'criticidade_desc', rotulo: 'Criticidade' },
  { valor: 'produto', rotulo: 'Produto (A–Z)' },
  { valor: 'impacto_asc', rotulo: 'Menor impacto financeiro' },
];

const ROTULO_CLASSIFICACAO = {
  CONFORME: 'Conforme',
  CONFORME_APOS_RECONTAGEM: 'Conforme após recontagem',
  FALTA: 'Falta',
  SOBRA: 'Sobra',
  NAO_LOCALIZADO: 'Não localizado',
  INESPERADO: 'Inesperado',
};

const SELO_CLASSIFICACAO = {
  CONFORME: 'ok',
  CONFORME_APOS_RECONTAGEM: 'ok',
  FALTA: 'erro',
  SOBRA: 'atencao',
  NAO_LOCALIZADO: 'erro',
  INESPERADO: 'info',
};

/**
 * Recontagem por edição (03/11/2026): enquanto a auditoria está aberta — do
 * fim da contagem até sair da análise — a quantidade de cada SKU pode ser
 * corrigida aqui: o clique na linha abre a edição (19/11/2026). Mesma janela do servidor
 * (`resultadoService.STATUS_AJUSTE_QUANTIDADE`).
 */

export default class DivergenciasPage extends PaginaAutenticada {
  #auditoria = null;
  #indicadores = null;
  #corpo = null;
  #tabela = null;
  #filtros = { ordenar: 'impacto_desc', apenas_divergentes: true };
  #refs = {};
  #barra = null;
  #linkEvolucao = null;

  get titulo() {
    return this.#auditoria ? `Divergências · ${this.#auditoria.numero}` : 'Divergências';
  }

  get subtitulo() {
    if (!this.#auditoria) return null;
    const { loja } = this.#auditoria;
    return `${loja.codigo_loja} — ${loja.nome_loja}`;
  }

  get acoes() {
    // Evolução da conformidade da loja: o link só ganha destino quando a auditoria carrega (é ela que
    // diz a loja) e só existe para quem tem a permissão da tela de evolução.
    if (!this.#linkEvolucao
      && (sessao.pode('indicador.visualizar') || sessao.pode('indicador.historico_loja'))) {
      this.#linkEvolucao = el('a', {
        class: 'btn btn--secundario', href: '#', 'data-rota': '', hidden: true,
      }, 'Ver evolução da loja');
    }
    return [
      this.#linkEvolucao,
      el('a', {
        class: 'btn btn--primario',
        href: `/auditorias/${this.props.params.id}`,
        'data-rota': '',
      }, 'Voltar à auditoria'),
    ].filter(Boolean);
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha fa-pagina' },
      el('p', { class: 'texto-suave' }, 'Carregando…'));
    return this.#corpo;
  }

  async aoMontar() {
    try {
      [this.#auditoria, this.#indicadores] = await Promise.all([
        auditorias.obter(this.props.params.id),
        resultadoApi.indicadores(this.props.params.id),
      ]);
      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(
        el('p', { class: 'login__erro' },
          mensagemDoErro(erro, 'Não foi possível carregar a apuração.')),
      );
    }
  }

  #renderizar() {
    limpar(this.#corpo);

    const titulo = this.elemento?.querySelector('.pagina-titulo');
    if (titulo) titulo.textContent = this.titulo;
    if (this.#linkEvolucao && this.#auditoria?.loja?.id) {
      this.#linkEvolucao.href = `/indicadores/evolucao-loja/${this.#auditoria.loja.id}`;
      this.#linkEvolucao.hidden = false;
    }
    const sub = this.elemento?.querySelector('.pagina-sub');
    if (sub) { sub.textContent = this.subtitulo ?? ''; sub.hidden = !this.subtitulo; }

    if (!this.#indicadores?.total_skus) {
      // Contagem encerrada, mas o saldo ainda não foi importado: é ele que apura.
      const aguardandoSaldo = this.#auditoria?.status === 'CONTAGEM_FINALIZADA' && !this.#auditoria?.snapshot;
      this.#corpo.append(
        el('section', { class: 'cartao' }, aguardandoSaldo
          ? [
            el('h2', { class: 'cartao__titulo' }, 'Aguardando o saldo de estoque'),
            el('p', { class: 'texto-suave' },
              'A contagem foi encerrada. As divergências são apuradas quando o saldo de estoque da loja for importado.'),
            sessao.pode('auditoria.importar')
              ? el('a', {
                class: 'btn btn--destaque', href: `/auditorias/${this.props.params.id}/importacao`, 'data-rota': '',
              }, 'Importar saldo')
              : null,
          ]
          : [
            el('h2', { class: 'cartao__titulo' }, 'Nada apurado ainda'),
            el('p', { class: 'texto-suave' },
              'A apuração acontece quando a contagem é encerrada.'),
          ]),
      );
      return;
    }

    this.#refs.indicadores = this.#renderIndicadores();
    this.#corpo.append(
      this.#refs.indicadores,
      this.#renderAcoes(),
      this.#renderFiltros(),
      this.#renderTabela(),
    );
  }

  // --- painel ----------------------------------------------------------------

  #renderIndicadores() {
    const i = this.#indicadores;

    const metrica = (rotulo, valor, modificador, detalhe) =>
      el('div', { class: `metrica${modificador ? ` metrica--${modificador}` : ''}` }, [
        el('span', { class: 'metrica__rotulo' }, rotulo),
        el('strong', { class: 'metrica__valor' }, valor),
        detalhe ? el('span', { class: 'sub' }, detalhe) : null,
      ]);

    const acuracidadeSku = i.acuracidade_sku;
    const acuracidadeCusto = i.acuracidade_financeira_custo;

    return el('section', { class: 'pilha pilha--compacta' }, [
      el('div', { class: 'metricas' }, [
        metrica(
          'Acuracidade (unidades)',
          acuracidadeSku === null ? '—' : percentual(acuracidadeSku),
          faixaAcuracidade(acuracidadeSku),
          i.unidades_base === null || i.unidades_base === undefined
            ? `${inteiro(i.skus_conformes + i.skus_conformes_pos_recontagem)} de ${inteiro(i.total_skus)} SKUs`
            : `${inteiro(i.unidades_corretas)} de ${inteiro(i.unidades_base)} unidades`,
        ),
        metrica(
          'Acuracidade financeira',
          acuracidadeCusto === null ? '—' : percentual(acuracidadeCusto),
          i.acuracidade_custo_anomala ? 'erro' : faixaAcuracidade(acuracidadeCusto),
          i.acuracidade_custo_anomala
            ? 'Divergência maior que o estoque'
            : `sobre ${moeda(i.valor_teorico_custo)}`,
        ),
        // RN-25: as duas juntas, sempre. A líquida sozinha esconde o problema.
        metrica(
          'Divergência líquida',
          moeda(i.divergencia_liquida_custo),
          'neutro',
          'faltas e sobras se cancelam',
        ),
        metrica(
          'Divergência absoluta',
          moeda(i.divergencia_absoluta_custo),
          'erro',
          'faltas e sobras somadas',
        ),
      ]),

      el('div', { class: 'metricas metricas--compactas' }, [
        metrica('Falta', moeda(i.valor_falta_custo), 'erro', `${inteiro(i.skus_falta)} SKUs`),
        metrica('Sobra', moeda(i.valor_sobra_custo), 'atencao', `${inteiro(i.skus_sobra)} SKUs`),
        metrica('Não localizados', inteiro(i.skus_nao_localizados), null, 'sumiram por completo'),
        metrica('Inesperados', inteiro(i.skus_inesperados), null, 'fora do saldo importado'),
      ]),

      i.itens_requer_validacao > 0
        ? el('p', { class: 'aviso aviso--atencao' }, [
            el('strong', {}, `${inteiro(i.itens_requer_validacao)} item(ns) sem consenso. `),
            'Três contagens divergiram entre si — um gestor precisa confirmar o valor '
            + 'antes do encerramento.',
          ])
        : null,
    ]);
  }

  #renderAcoes() {
    const acoes = [];
    const a = this.#auditoria;

    // Relatório de todas as divergências (falta e sobra) por categoria; ignora os filtros da tela.
    acoes.push(this.#botao(
      [icone('baixar', { tamanho: 18 }), 'Exportar PDF por categoria'],
      'btn--primario btn--exportar',
      async () => {
        await resultadoApi.baixarDivergenciasPdf(a.id, a.numero);
        toast.sucesso('PDF das divergências gerado.');
      },
    ));

    if (sessao.pode('auditoria.recalcular')) {
      acoes.push(this.#botao('Recalcular', 'btn--secundario', async () => {
        const resumo = await resultadoApi.recalcular(a.id);
        toast.sucesso(`Recalculado: ${resumo.divergentes} divergência(s) em ${resumo.total_itens} itens.`);
        await this.aoMontar();
      }));
    }

    // Setores livres: recontar é editar a quantidade na tabela (clique na linha).
    if (sessao.pode('auditoria.recontagem') && !a.setores_livres
        && ['CONTAGEM_FINALIZADA', 'EM_ANALISE'].includes(a.status)
        && this.#indicadores.skus_divergentes > 0) {
      acoes.push(this.#botao('Gerar recontagem', 'btn--primario', async () => {
        // Setores atribuídos: mostra para onde cada produto vai e deixa direcionar
        // os que nunca foram bipados. Modelo antigo segue com a confirmação simples.
        let destinos;
        if (a.setores_atribuidos) {
          const previa = await resultadoApi.previaRecontagem(a.id);
          if (!previa.itens) {
            toast.aviso('Nenhum item pendente de recontagem nesta auditoria.');
            return;
          }
          const escolha = await escolherDestinos(previa);
          if (!escolha) return;
          destinos = escolha.destinos;
        } else {
          const confirmado = await confirmar({
            titulo: 'Gerar recontagem',
            mensagem:
              'Os itens divergentes voltam para uma nova contagem, cega como a primeira. '
              + 'O auditor não verá nem o saldo do sistema nem o que ele mesmo contou antes.',
            rotuloConfirmar: 'Gerar',
          });
          if (!confirmado) return;
        }

        const r = await resultadoApi.recontagem(a.id, {
          motivo: 'Recontagem solicitada', ...(destinos ? { destinos } : {}),
        });
        toast.sucesso(`Contagem nº ${r.contagem.numero} aberta com ${r.itens} item(ns).`);
        this.props.router.navegar(`/auditorias/${a.id}`);
      }));
    }

    if (sessao.pode('auditoria.analisar') && a.status === 'CONTAGEM_FINALIZADA') {
      acoes.push(this.#botao('Aceitar apuração', 'btn--secundario', async () => {
        const confirmado = await confirmar({
          titulo: 'Seguir para análise',
          mensagem:
            'A apuração passa a valer como está, sem recontagem. Depois disso, '
            + 'é só finalizar a auditoria.',
          rotuloConfirmar: 'Aceitar',
        });
        if (!confirmado) return;

        await resultadoApi.analisar(a.id);
        toast.sucesso('Auditoria em análise.');
        this.props.router.navegar(`/auditorias/${a.id}`);
      }));
    }


    // Atalho para quem já está revisando item a item e quer seguir direto para
    // o encerramento (finalizar, 18/11/2026), sem voltar à tela de detalhe.
    const finalizavel = (a.status === 'CONTAGEM_FINALIZADA' && a.snapshot) || a.status === 'EM_ANALISE';
    if ((finalizavel || ['AGUARDANDO_JUSTIFICATIVA', 'AGUARDANDO_APROVACAO', 'FINALIZADA'].includes(a.status))
        && ['auditoria.analisar', 'relatorio.visualizar', 'auditoria.finalizar'].some((p) => sessao.pode(p))) {
      const chamaFinalizar = finalizavel && sessao.pode('auditoria.finalizar');
      acoes.push(
        el('a', {
          class: chamaFinalizar ? 'btn btn--destaque btn--finalizar' : 'btn btn--secundario',
          href: `/auditorias/${a.id}/encerramento`,
          'data-rota': '',
        }, chamaFinalizar
          ? [icone('confirmar', { tamanho: 18 }), 'Finalizar auditoria']
          : 'Encerramento'),
      );
    }

    if (this.#podeAjustar) {
      acoes.push(el('p', { class: 'sub barra-acoes__nota' }, [
        icone('editar', { tamanho: 14 }),
        ' Para recontar um produto, clique no número da coluna Lido e digite a quantidade.',
      ]));
    }

    return acoes.length ? el('div', { class: 'barra-acoes' }, acoes) : el('div');
  }

  /** Pode editar a quantidade (recontagem) agora? */
  get #podeAjustar() {
    return Boolean(this.#auditoria?.setores_livres)
      && (sessao.pode('auditoria.ajustar_quantidade') || sessao.pode('auditoria.analisar'))
      && STATUS_AJUSTE.includes(this.#auditoria?.status);
  }

  /**
   * Recontagem por edição: a quantidade que vale para o SKU. O pop-up é o mesmo da tela de
   * Mapeamento (`editarQuantidade.js`); aqui, depois de salvar, os indicadores e a lista se refazem.
   */
  async #editarQuantidade(linha, { aoSalvar } = {}) {
    return abrirEdicaoDeQuantidadeTotal({
      auditoriaId: this.props.params.id,
      linha,
      aoSalvar: async (item) => {
        await this.#atualizarAposAjuste();
        aoSalvar?.(item);
      },
    });
  }

  /**
   * Depois de ajustar uma quantidade: refaz só o que mudou. Os indicadores do topo são trocados no
   * lugar e a tabela se atualiza mantendo os filtros, as páginas já carregadas e a rolagem
   * (`DataTable.atualizar`). Refazer a tela inteira (`#renderizar`) apagava os campos de filtro e
   * levava a pessoa de volta ao topo.
   */
  async #atualizarAposAjuste() {
    this.#indicadores = await resultadoApi.indicadores(this.props.params.id);
    const novo = this.#renderIndicadores();
    if (this.#refs.indicadores?.isConnected) {
      this.#refs.indicadores.replaceWith(novo);
      this.#refs.indicadores = novo;
    }
    await this.#tabela?.atualizar();
  }

  #botao(rotulo, classe, acao) {
    return el('button', {
      class: `btn ${classe}`,
      type: 'button',
      onclick: async (evento) => {
        const botao = evento.currentTarget;
        botao.disabled = true;
        try {
          await acao();
        } catch (erro) {
          toast.erro(mensagemDoErro(erro, 'Não foi possível concluir a operação.'));
        } finally {
          botao.disabled = false;
        }
      },
    }, rotulo);
  }

  // --- filtros e tabela -------------------------------------------------------

  #renderFiltros() {
    const busca = campoTexto({
      rotulo: 'Buscar produto', nome: 'q', placeholder: 'Código ou descrição',
    });
    const classificacao = campoSelecao({
      rotulo: 'Classificação', nome: 'classificacao', opcoes: CLASSIFICACOES,
    });
    const ordenar = campoSelecao({
      rotulo: 'Ordenar por', nome: 'ordenar', opcoes: ORDENACOES, valor: 'impacto_desc',
    });

    const categoria = campoSelecao({
      rotulo: 'Categoria', nome: 'categoria', vazio: 'Todas as categorias',
      opcoes: [{ valor: SEM_CATEGORIA, rotulo: 'Sem categoria' }],
    });
    produtos.categorias().then(({ data }) => {
      for (const c of data) categoria.input.append(el('option', { value: c }, c));
    }).catch(() => {});

    this.#refs.filtros = { busca, classificacao, categoria, ordenar };

    let temporizador;
    const aplicar = () => {
      Object.assign(this.#filtros, {
        q: busca.valor() || undefined,
        classificacao: classificacao.valor() || undefined,
        categoria: categoria.valor() || undefined,
        ordenar: ordenar.valor(),
        // Escolher uma classificação específica ignora o recorte de
        // divergentes: quem filtra por "Conforme" quer ver os conformes.
        apenas_divergentes: !classificacao.valor(),
      });
      this.#tabela?.recarregar();
      this.#barra.atualizar();
    };

    busca.input.addEventListener('input', () => {
      clearTimeout(temporizador);
      temporizador = setTimeout(aplicar, 300);
    });
    classificacao.input.addEventListener('change', aplicar);
    categoria.input.addEventListener('change', aplicar);
    ordenar.input.addEventListener('change', aplicar);

    this.#barra = barraFiltros({
      campos: [busca.elemento, classificacao.elemento, categoria.elemento, ordenar.elemento],
      estado: this.#filtros,
      // ordenar sempre tem valor (não restringe resultado); só q, classificação
      // e "faltam justificar" (escolhido em ordenar) de fato filtram o que aparece.
      chaves: ['q', 'classificacao', 'categoria', 'falta_justificar'],
      aoLimpar: () => {
        busca.definir('');
        classificacao.definir('');
        categoria.definir('');
        Object.assign(this.#filtros, {
          q: undefined, classificacao: undefined, categoria: undefined, falta_justificar: undefined, apenas_divergentes: true,
        });
        this.#tabela?.recarregar();
        this.#barra.atualizar();
      },
    });
    return this.#barra.elemento;
  }

  #renderTabela() {
    this.#tabela = this.filho(new DataTable({
      colunas: [
        {
          rotulo: 'Código / SKU',
          render: (l) => el('div', {}, [
            el('strong', { class: 'mono' }, l.produto.codigo_produto),
            // SKU de 5 dígitos de dentro do EAN-13; número que não é EAN-13 não tem SKU.
            skuCincoDigitos(l.produto.codigo_produto)
              ? el('span', { class: 'sub mono' }, `SKU ${skuCincoDigitos(l.produto.codigo_produto)}`)
              : null,
            el('span', { class: 'sub' }, l.produto.descricao),
          ]),
        },
        {
          rotulo: 'Saldo',
          alinhamento: 'direita',
          render: (l) => el('span', { class: 'mono' },
            numero(l.teorico.quantidade_teorica_ajustada)),
        },
        {
          rotulo: 'Lido',
          alinhamento: 'direita',
          // Editado (recontagem): vale o número editado; o bipado fica embaixo.
          // Com permissão, o número é clicável e se corrige ali mesmo (`lidoEditavel.js`).
          render: (l) => celulaLido({
            linha: l,
            auditoriaId: this.props.params.id,
            editavel: this.#podeAjustar,
            aoSalvar: () => this.#atualizarAposAjuste(),
          }),
        },
        {
          rotulo: 'Divergência',
          alinhamento: 'direita',
          render: (l) => el('span', {
            class: `mono ${Number(l.divergencia.quantidade) < 0 ? 'valor--falta' : 'valor--sobra'}`,
          }, comSinal(l.divergencia.quantidade, numero(l.divergencia.quantidade))),
        },
        {
          rotulo: 'Impacto',
          alinhamento: 'direita',
          render: (l) => el('span', {
            class: `mono ${Number(l.divergencia.valor_custo) < 0 ? 'valor--falta' : 'valor--sobra'}`,
          }, comSinal(l.divergencia.valor_custo, moeda(l.divergencia.valor_custo))),
        },
        {
          rotulo: 'Classificação',
          render: (l) => el('span', { class: `selo selo--${SELO_CLASSIFICACAO[l.classificacao] ?? 'neutro'}` },
            ROTULO_CLASSIFICACAO[l.classificacao] ?? l.classificacao),
        },
        {
          rotulo: 'Criticidade',
          render: (l) => (l.criticidade
            ? el('span', {
                class: 'selo',
                style: { color: l.criticidade.cor_hex, borderColor: l.criticidade.cor_hex },
              }, l.criticidade.nome)
            : '—'),
        },
        ...(this.#podeAjustar
          ? [{
              rotulo: 'Ações',
              alinhamento: 'direita',
              render: (l) => botaoMenuAcoes({
                rotulo: `Ações de ${l.produto.codigo_produto}`,
                itens: [
                  { rotulo: 'Editar quantidade (recontagem)', icone: 'editar', executar: () => this.#editarQuantidade(l) },
                  { rotulo: 'Ver cálculo completo', icone: 'buscar', executar: () => this.#abrirDetalhe(l.produto.id) },
                ],
              }),
            }]
          : []),
      ],
      carregar: (cursor) => resultadoApi.divergencias(this.props.params.id, {
        ...this.#filtros, cursor, limit: 50,
      }),
      aoClicarLinha: (linha) => this.#aoClicarLinha(linha),
      vazio: 'Nenhum item nesta seleção.',
    }));

    const container = el('div');
    this.#tabela.mount(container);
    return container;
  }

  /**
   * O clique na linha abre direto a edição da quantidade (19/11/2026); a conta completa
   * continua a um clique ("Ver cálculo completo"). Quando não dá para editar (auditoria
   * já finalizada ou fora da recontagem, perfil sem permissão), abre a conta, como antes.
   */
  #aoClicarLinha(linha) {
    return this.#abrirDetalhe(linha.produto.id);
  }

  // --- detalhe: o caminho até o número ----------------------------------------

  /**
   * O comparativo entre contagens.
   *
   * É a tela que responde "por que este produto está com falta de 12?". Mostra
   * o saldo importado, as movimentações que ajustaram o teórico, cada contagem
   * separada e qual delas prevaleceu — na ordem em que a conta acontece.
   */
  async #abrirDetalhe(produtoId) {
    const auditoriaId = this.props.params.id;

    // Sem justificativa nem evidência desde 18/11/2026: o detalhe é a conta do
    // item, as leituras e as recontagens.
    let detalhe;
    try {
      detalhe = await resultadoApi.item(auditoriaId, produtoId);
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível abrir o item.'));
      return;
    }

    const { item, movimentacoes, leituras, ajustes = [] } = detalhe;

    const linhaConta = (rotulo, valor, modificador) =>
      el('div', { class: `conta__linha${modificador ? ` conta__linha--${modificador}` : ''}` }, [
        el('span', {}, rotulo),
        el('span', { class: 'mono' }, valor),
      ]);

    // Fecha o modal atual e reabre com dados frescos, em vez de tentar remendar o
    // DOM existente. A lista de trás também é refeita: o que foi editado muda de lugar.
    const recarregar = () => {
      this.#tabela?.atualizar();
      modal.fechar();
      this.#abrirDetalhe(produtoId);
    };

    const conteudo = el('div', { class: 'pilha pilha--compacta' }, [
        el('p', { class: 'sub mono' }, skuCincoDigitos(item.produto.codigo_produto)
          ? `${item.produto.codigo_produto} · SKU ${skuCincoDigitos(item.produto.codigo_produto)}`
          : item.produto.codigo_produto),

        // Resumo compacto — o mesmo que a linha da tabela já mostrava, mas o
        // auditor perde a linha de vista assim que o modal abre por cima.
        // Repetir aqui poupa fechar o modal só para lembrar o que estava
        // olhando.
        el('div', { class: 'detalhe-item__resumo' }, [
          el('span', { class: `selo selo--${SELO_CLASSIFICACAO[item.classificacao] ?? 'neutro'}` },
            ROTULO_CLASSIFICACAO[item.classificacao] ?? item.classificacao),
          item.criticidade
            ? el('span', {
                class: 'selo',
                style: { color: item.criticidade.cor_hex, borderColor: item.criticidade.cor_hex },
              }, item.criticidade.nome)
            : null,
          el('span', {
            class: `mono ${Number(item.divergencia.quantidade) < 0 ? 'valor--falta' : 'valor--sobra'}`,
          }, `${Number(item.divergencia.quantidade) > 0 ? '+' : ''}${numero(item.divergencia.quantidade)} un.`),
          el('span', {
            class: `mono ${Number(item.divergencia.valor_custo) < 0 ? 'valor--falta' : 'valor--sobra'}`,
          }, moeda(item.divergencia.valor_custo)),
        ]),

        el('section', { class: 'conta' }, [
          el('h3', { class: 'conta__titulo' }, 'Como se chega ao teórico'),
          linhaConta('Saldo importado', numero(item.teorico.quantidade_snapshot)),
          linhaConta('+ Entradas durante a auditoria', numero(item.teorico.quantidade_entradas)),
          linhaConta('− Saídas durante a auditoria', numero(item.teorico.quantidade_saidas)),
          linhaConta('Teórico ajustado',
            numero(item.teorico.quantidade_teorica_ajustada), 'total'),
        ]),

        el('section', { class: 'conta' }, [
          el('h3', { class: 'conta__titulo' }, 'O que cada contagem encontrou'),
          ...[1, 2, 3].map((n) => {
            const valor = item.contagens[`c${n}`];
            if (valor === null || valor === undefined) return null;
            const prevaleceu = item.contagens.numero_final === n;
            return linhaConta(
              `Contagem ${n}${prevaleceu ? ' — prevaleceu' : ''}`,
              numero(valor),
              prevaleceu ? 'destaque' : null,
            );
          }).filter(Boolean),
          item.contagens.consenso
            ? el('p', { class: 'sub' }, `Consenso: ${rotuloConsenso(item.contagens.consenso)}`)
            : null,
          linhaConta('Quantidade final', numero(item.contagens.final), 'total'),
          this.#podeAjustar
            ? el('button', {
                type: 'button', class: 'btn btn--secundario',
                onclick: () => this.#editarQuantidade(item, { aoSalvar: () => recarregar() }),
              }, [icone('editar', { tamanho: 16 }), ' Editar quantidade'])
            : null,
        ]),

        ajustes.length
          ? el('section', { class: 'conta' }, [
              el('h3', { class: 'conta__titulo' }, 'Recontagens (quantidade editada)'),
              ...ajustes.map((a) => linhaConta(
                `${a.usuario_nome} · ${dataHora(a.created_at)}${a.motivo ? ` · ${a.motivo}` : ''}`,
                `${a.quantidade_anterior === null ? '—' : numero(a.quantidade_anterior)} → ${numero(a.quantidade_nova)}`,
              )),
            ])
          : null,

        el('section', { class: 'conta' }, [
          el('h3', { class: 'conta__titulo' }, 'Divergência'),
          linhaConta('Diferença de quantidade',
            comSinal(item.divergencia.quantidade, numero(item.divergencia.quantidade))),
          linhaConta('Custo unitário', moeda(item.valores.custo_unitario)),
          linhaConta('Impacto a custo',
            comSinal(item.divergencia.valor_custo, moeda(item.divergencia.valor_custo)), 'total'),
          linhaConta('Impacto a venda',
            comSinal(item.divergencia.valor_venda, moeda(item.divergencia.valor_venda))),
          item.valores.custo_estimado
            ? el('p', { class: 'aviso aviso--atencao' },
                'O custo não veio do saldo desta loja: é o último custo conhecido do '
                + 'produto. O impacto financeiro deste item é uma estimativa.')
            : null,
        ]),

        movimentacoes.length
          ? el('section', { class: 'conta' }, [
              el('h3', { class: 'conta__titulo' }, 'Movimentações registradas'),
              ...movimentacoes.map((m) => linhaConta(
                `${m.tipo === 'ENTRADA' ? 'Entrada' : 'Saída'} · ${m.documento ?? 'sem documento'}`
                  + `${m.considerada ? '' : ' (desconsiderada)'}`,
                numero(m.quantidade),
              )),
            ])
          : null,

        leituras.some((l) => l.scans.length)
          ? el('section', { class: 'conta' }, [
              el('h3', { class: 'conta__titulo' }, 'Leituras'),
              ...leituras.flatMap((l) => [
                el('p', { class: 'sub' }, `Contagem ${l.contagem.numero}`),
                // O SETOR abre a linha: numa divergência, saber onde a
                // leitura aconteceu vale mais que saber quem a fez — é o
                // endereço para onde mandar reconferir.
                ...l.scans.map((s) => linhaConta(
                  `${s.usuario_nome}`
                    + ` · ${dataHora(s.registrado_em)}`
                    + `${s.status === 'ESTORNADO' ? ' · estornada' : ''}`,
                  numero(s.quantidade_aplicada),
                )),
              ]),
            ])
          : null,

        // A história do item numa linha do tempo só (leituras e recontagens).
        historicoItem({ leituras, ajustes, justificativas: [], evidencias: [] }),

        this.#renderValidacaoManual({ auditoriaId, produtoId, item, recarregar }),
    ]);

    // Anterior / próximo: percorre os itens da lista sem fechar o modal e reabrir pela tabela.
    const posicaoNaLista = this.#tabela?.linhas.findIndex((l) => String(l.produto.id) === String(produtoId)) ?? -1;
    const total = this.#tabela?.linhas.length ?? 0;
    const irPara = async (passo) => {
      const alvo = await this.#vizinho(produtoId, passo);
      if (!alvo) {
        toast.info(this.#tabela?.linhas.some((l) => String(l.produto.id) === String(produtoId))
          ? 'Não há mais itens nessa direção.'
          : 'Este item saiu da lista atual (a lista foi atualizada).');
        return;
      }
      modal.fechar();
      this.#abrirDetalhe(alvo);
    };

    const acoes = [
      {
        rotulo: '‹ Anterior', classe: 'btn--secundario', fechaAoConcluir: false,
        desabilitado: posicaoNaLista <= 0, executar: () => irPara(-1),
      },
      {
        rotulo: 'Próximo ›', classe: 'btn--secundario', fechaAoConcluir: false,
        desabilitado: posicaoNaLista < 0 || (posicaoNaLista === total - 1 && !this.#tabela?.temMais),
        executar: () => irPara(1),
      },
    ];
    if (this.#podeAjustar) {
      acoes.push({
        rotulo: 'Editar quantidade',
        classe: 'btn--secundario',
        fechaAoConcluir: false,
        executar: async () => this.#editarQuantidade(item, { aoSalvar: () => recarregar() }),
      });
    }
    acoes.push({ rotulo: 'Fechar', classe: acoes.length ? 'btn--secundario' : 'btn--primario' });

    const modal = abrirModal({
      titulo: item.produto.descricao,
      largura: '44rem',
      conteudo,
      acoes,
    });

    // O par anterior/próximo fica junto, à esquerda; as ações do item, à direita.
    modal.botoes[1].style.marginRight = 'auto';
    if (posicaoNaLista >= 0) {
      modal.botoes[0].title = `Item ${posicaoNaLista + 1} de ${total}${this.#tabela?.temMais ? '+' : ''} da lista`;
    }
    // Setas do teclado, fora dos campos de texto.
    modal.elemento.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.target.closest('input, textarea, select, [contenteditable]')) return;
      e.preventDefault();
      irPara(e.key === 'ArrowRight' ? 1 : -1);
    });
  }

  /**
   * O produto vizinho na lista da tela (a ordem e os filtros que a pessoa está vendo).
   * Se o item é o último carregado e há mais páginas, carrega a próxima antes de decidir.
   */
  async #vizinho(produtoId, passo) {
    const tabela = this.#tabela;
    if (!tabela) return null;
    const ids = () => tabela.linhas.map((l) => String(l.produto.id));
    let lista = ids();
    const posicao = lista.indexOf(String(produtoId));
    if (posicao < 0) return null;
    if (passo > 0 && posicao === lista.length - 1 && tabela.temMais) {
      await tabela.carregarMais();
      lista = ids();
    }
    return lista[posicao + passo] ?? null;
  }

  // --- validação manual -------------------------------------------------------

  /**
   * Item SEM CONSENSO entre as três contagens: quem analisa confirma o valor final
   * (RN-20). É a única tratativa que sobrou no item desde 18/11/2026, quando a
   * justificativa da loja e as evidências saíram do sistema — e o encerramento
   * ainda exige que nenhum item fique sem consenso.
   */
  #renderValidacaoManual({ auditoriaId, produtoId, item, recarregar }) {
    if (item.contagens?.consenso !== 'SEM_CONSENSO' || !sessao.pode('auditoria.analisar')) return null;
    return el('section', { class: 'conta', id: 'secao-validacao' }, [
      el('h3', { class: 'conta__titulo' }, 'Validação manual'),
      this.#renderConfirmarValor(auditoriaId, produtoId, recarregar),
    ]);
  }

  #renderConfirmarValor(auditoriaId, produtoId, recarregar) {
    const observacao = campoArea({
      rotulo: 'Observação (opcional)', nome: 'observacao_validacao', linhas: 2,
    });

    const confirmarBotao = this.#botao('Confirmar valor', 'btn--secundario', async () => {
      await tratativaApi.itens.validar(auditoriaId, produtoId, {
        observacao: observacao.valor() || undefined,
      });
      toast.sucesso('Valor confirmado.');
      recarregar();
    });

    return el('div', { class: 'formulario__secao' }, [
      el('p', { class: 'formulario__titulo' }, 'Sem consenso entre as contagens'),
      el('p', { class: 'sub' },
        'As três contagens divergiram entre si. Confirme o valor final para liberar este item (RN-20).'),
      observacao.elemento,
      el('div', { class: 'formulario__acoes' }, [confirmarBotao]),
    ]);
  }

}

function faixaAcuracidade(valor) {
  if (valor === null || valor === undefined) return null;
  const n = Number(valor);
  if (n >= 98) return 'ok';
  if (n >= 90) return 'atencao';
  return 'erro';
}

function rotuloConsenso(consenso) {
  return {
    UNANIME: 'as contagens concordaram',
    MAIORIA: 'duas das três contagens concordaram',
    SEM_CONSENSO: 'as contagens não concordaram — exige validação manual',
  }[consenso] ?? consenso;
}
