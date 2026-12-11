import Component from '../../../core/Component.js';
import { el, limpar } from '../../../utils/dom.js';
import { icone } from '../../../components/ui/icones.js';
import catalogoCache from '../../../services/offline/catalogoCache.js';

/**
 * VC06 — Contagem visual por IA: estado após finalizar a SKU.
 *
 * Validado como mockup em `/mockups/auditorias/contagem/foto/sucesso`
 * (aprovado). Última tela do subfluxo: confirma o total que o VC05 já
 * lançou no motor de contagem existente (`scanService.registrarLote`, via
 * `finalizarSkuFoto`) e oferece dois caminhos — contar a próxima SKU por
 * foto (volta ao VC01) ou voltar à contagem normal do setor, de onde o
 * auditor também pode bipar manualmente as próximas SKUs.
 *
 * Não é modal: o auditor está no meio de uma tarefa física (largar o
 * produto contado, pegar o próximo) — uma tela cheia de transição não
 * interrompe nada que já não tivesse parado.
 */
export default class ContagemFotoSucessoPage extends Component {
  #produto = null;
  #total = 0;
  #areaId = null;
  #refs = {};

  render() {
    document.body.classList.add('modo-contagem');
    this.aoDestruir(() => document.body.classList.remove('modo-contagem'));

    this.#refs.raiz = el('div', { class: 'cfoto cfoto--resultado' }, [
      el('p', { class: 'contagem__carregando' }, 'Carregando…'),
    ]);
    this.#carregar();
    return this.#refs.raiz;
  }

  async #carregar() {
    const { produto: codigoProduto, total, area_id: areaId } = this.props.query ?? {};
    this.#areaId = areaId ?? null;
    this.#total = Number(total ?? 0);

    if (!codigoProduto) {
      this.#renderizar();
      return;
    }

    // Só o nome/código do produto, do mesmo cache local que o resto da
    // contagem usa — nenhuma quantidade esperada nem saldo aqui (RN-07),
    // só o que este auditor mesmo acabou de lançar.
    const achado = await catalogoCache.resolver(codigoProduto).catch(() => null);
    this.#produto = achado?.produto
      ? { codigo_produto: achado.produto.codigo_produto, descricao: achado.produto.descricao }
      : { codigo_produto: codigoProduto, descricao: codigoProduto };

    this.#renderizar();
  }

  #renderizar() {
    limpar(this.#refs.raiz);
    this.#refs.raiz.append(
      this.#renderTopo(),
      this.#renderCorpo(),
      this.#renderRodape(),
    );
  }

  #renderTopo() {
    return el('header', { class: 'contagem__topo' }, [
      el('a', {
        class: 'contagem__sair', href: this.#voltarContagemUrl(), 'data-rota': '',
        'aria-label': 'Voltar à contagem', title: 'Voltar à contagem',
      }, icone('fechar')),
      el('div', { class: 'contagem__identidade' }, [
        el('strong', { class: 'cfoto__titulo' }, 'SKU finalizada'),
      ]),
    ]);
  }

  #renderCorpo() {
    const p = this.#produto;
    return el('main', { class: 'cfoto__corpo csuc__corpo' }, el('div', { class: 'csuc__miolo' }, [
      el('div', { class: 'csuc__selo', 'aria-hidden': 'true' }, icone('confirmar', { tamanho: 32 })),
      el('p', { class: 'csuc__titulo' }, 'Quantidade lançada'),
      p
        ? el('div', { class: 'csuc__produto' }, [
            el('div', { class: 'csuc__produto-foto csuc__produto-foto--vazia' }, icone('camera', { tamanho: 22 })),
            el('div', { class: 'csuc__produto-legenda' }, [
              el('strong', {}, p.descricao),
              el('span', {}, p.codigo_produto),
            ]),
            el('strong', { class: 'csuc__produto-qtd' }, `${this.#total} un`),
          ])
        : null,
    ]));
  }

  #renderRodape() {
    return el('footer', { class: 'cfoto__rodape csuc__rodape' }, [
      el('a', {
        class: 'btn btn--destaque btn--bloco',
        href: `/auditorias/${this.props.params.id}/contagem/foto${this.#areaId ? `?area_id=${this.#areaId}` : ''}`,
        'data-rota': '',
      }, [icone('adicionar', { tamanho: 20 }), 'Contar próxima SKU por foto']),
      el('a', {
        class: 'btn btn--primario btn--bloco',
        href: this.#voltarContagemUrl(),
        'data-rota': '',
      }, 'Voltar à contagem do setor'),
    ]);
  }

  #voltarContagemUrl() {
    const a = this.props.params.id;
    return this.#areaId ? `/auditorias/${a}/contagem/${this.#areaId}` : `/auditorias/${a}/contagem`;
  }
}
