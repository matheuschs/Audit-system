import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import DataTable from '../../components/data/DataTable.js';
import { el } from '../../utils/dom.js';
import { dataHora, inteiro, moeda, numero } from '../../utils/format.js';
import { auditorias, snapshot } from '../../services/api/auditoriaApi.js';
import { metrica } from '../../components/ui/Metricas.js';
import { icone } from '../../components/ui/icones.js';

/**
 * Saldo teórico importado (snapshot).
 *
 * Tela de conferência do gestor: mostra quantidade e valor, exatamente o que a
 * contagem cega esconde. Durante EM_CONTAGEM/EM_RECONTAGEM o servidor não entrega
 * isso ao Auditor (`snapshot.saldo_oculto`): ele vê só "N SKUs" (RN-07).
 */
export default class SaldoPage extends PaginaAutenticada {
  #auditoria = null;
  #resumo = null;
  #tabela = null;
  #filtro = '';

  get titulo() {
    return 'Saldo importado';
  }

  get subtitulo() {
    return this.#auditoria ? `${this.#auditoria.numero} — ${this.#auditoria.loja.nome_loja}` : null;
  }

  get acoes() {
    return [
      el('a', {
        class: 'btn btn--primario',
        href: `/auditorias/${this.props.params.id}`, 'data-rota': '',
      }, 'Voltar'),
    ];
  }

  renderConteudo() {
    this.cabecalho = el('div');
    this.corpo = el('div', { class: 'pilha' });
    return el('div', { class: 'pilha fa-pagina sld-pagina' }, [this.cabecalho, this.corpo]);
  }

  /** A lista de itens só existe para quem pode ver o saldo; o servidor recusa o resto. */
  #montarTabela() {
    this.#tabela = this.filho(
      new DataTable({
        colunas: [
          {
            rotulo: 'Produto',
            render: (i) =>
              el('div', {}, [
                el('strong', {}, i.produto.descricao ?? '—'),
                el('span', { class: 'sub mono' }, i.produto.codigo),
              ]),
          },
          { rotulo: 'Quantidade', alinhamento: 'direita', render: (i) => numero(i.quantidade) },
          { rotulo: 'Custo unit.', alinhamento: 'direita', render: (i) => moeda(i.custo_unitario) },
          { rotulo: 'Preço venda', alinhamento: 'direita', render: (i) => moeda(i.preco_venda) },
          { rotulo: 'Total a custo', alinhamento: 'direita', render: (i) => moeda(i.valor_total_custo) },
        ],
        carregar: (cursor) =>
          snapshot.itens(this.props.params.id, {
            cursor, limit: 50, ...(this.#filtro ? { q: this.#filtro } : {}),
          }),
        vazio: 'Nenhum item no saldo importado.',
      }),
    );

    const busca = el('input', {
      type: 'search', class: 'campo sld-busca__campo',
      placeholder: 'Buscar por código ou descrição…', 'aria-label': 'Buscar item do saldo',
    });
    let temporizador;
    busca.addEventListener('input', () => {
      clearTimeout(temporizador);
      temporizador = setTimeout(() => {
        this.#filtro = busca.value.trim();
        this.#tabela.recarregar();
      }, 350);
    });
    this.aoDestruir(() => clearTimeout(temporizador));

    this.corpo.append(el('label', { class: 'sld-busca' }, [icone('buscar', { tamanho: 18 }), busca]));
    this.#tabela.mount(this.corpo);
  }

  async aoMontar() {
    try {
      this.#auditoria = await auditorias.obter(this.props.params.id);
      const sub = this.elemento?.querySelector('.pagina-sub');
      if (sub) { sub.textContent = this.subtitulo ?? ''; sub.hidden = !this.subtitulo; }

      const { snapshot: s } = await snapshot.resumo(this.props.params.id);
      this.#resumo = s;
      if (s) this.#renderResumo(s);
      if (s && !s.saldo_oculto) this.#montarTabela();
    } catch {
      this.cabecalho.append(
        el('p', { class: 'texto-suave' }, 'Não foi possível carregar o resumo do saldo.'),
      );
    }
  }

  #renderResumo(s) {
    this.cabecalho.append(...[
      el('div', { class: 'metricas sld-kpis' }, [
        metrica({ rotulo: 'SKUs', valor: inteiro(s.total_skus), nomeIcone: 'produto' }),
        ...(s.saldo_oculto
          ? []
          : [
              metrica({ rotulo: 'Quantidade teórica', valor: numero(s.total_quantidade), nomeIcone: 'auditoria' }),
              metrica({ rotulo: 'Valor a custo', valor: moeda(s.total_valor_custo), nomeIcone: 'relatorio' }),
              metrica({ rotulo: 'Valor a venda', valor: moeda(s.total_valor_venda), nomeIcone: 'indicadores' }),
            ]),
      ]),
      s.saldo_oculto
        ? el('p', { class: 'aviso aviso--neutro' },
            'Durante a contagem você vê quantos SKUs devem estar no estoque. As quantidades aparecem nas divergências, na recontagem (RN-07).')
        : null,
      el('p', { class: 'sld-versao' }, [
        icone('historico', { tamanho: 15 }),
        el('span', {}, [
          `Versão v${s.versao} · gerado em ${dataHora(s.gerado_em)} · `,
          s.congelado_em
            ? el('strong', {}, `congelado em ${dataHora(s.congelado_em)}`)
            : el('span', {}, 'ainda editável'),
        ]),
      ]),
    ].filter(Boolean));
  }
}
