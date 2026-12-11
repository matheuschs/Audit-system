import Component from '../../../core/Component.js';
import { el, limpar } from '../../../utils/dom.js';
import { icone } from '../../../components/ui/icones.js';
import contagemApi from '../../../services/api/contagemApi.js';
import toast from '../../../components/ui/Toast.js';
import { mensagemDoErro } from '../../../services/erros.js';

/**
 * VC05 — Contagem visual por IA: acumulado da SKU.
 *
 * Validado como mockup em `/mockups/auditorias/contagem/foto/acumulado`
 * (aprovado). Diferença desta tela real: a lista de fotos e o total vêm de
 * `GET /contagem/foto/acumulado` (via `contagemApi.acumuladoFoto`) — dados
 * já persistidos pelo backend a cada confirmação (VC04), não acumulados em
 * memória do front.
 *
 * Regra central (49): o backend já soma só `confirmed_quantity` — esta tela
 * só exibe `total_confirmado` como veio, sem recalcular nada.
 *
 * "Adicionar outra foto" mantém a MESMA SKU (regras 46-47); "Finalizar SKU"
 * chama `POST /contagem/foto/finalizar-sku`, que lança um único scan
 * (tipo_entrada=CAMERA) no motor de contagem existente (regra 51) e segue
 * para o VC06.
 */
export default class ContagemFotoAcumuladoPage extends Component {
  #contexto = null; // { areaId, contagemId, codigoProduto }
  #acumulado = null;
  #finalizando = false;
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
    const { produto: codigoProduto, area_id: areaId, contagem_id: contagemId } = this.props.query ?? {};
    if (!codigoProduto || !contagemId) {
      this.#renderErro('Não encontramos o contexto desta SKU. Volte e identifique o produto novamente.');
      return;
    }
    this.#contexto = { codigoProduto, areaId, contagemId };

    try {
      this.#acumulado = await contagemApi.acumuladoFoto(this.props.params.id, {
        codigoProduto, areaId, contagemId,
      });
      if (!this.#acumulado.fotos.length) {
        this.#renderErro('Nenhuma foto confirmada ainda para esta SKU. Fotografe pelo menos uma vez.');
        return;
      }
      this.#renderizar();
    } catch (erro) {
      this.#renderErro(mensagemDoErro(erro, 'Não foi possível carregar o acumulado desta SKU.'));
    }
  }

  #renderErro(mensagem) {
    limpar(this.#refs.raiz);
    this.#refs.raiz.append(
      el('div', { class: 'contagem__erro' }, [
        el('h1', {}, 'Contagem por foto'),
        el('p', {}, mensagem),
        el('a', {
          class: 'btn btn--primario', href: this.#voltarContagemUrl(),
          'data-rota': '',
        }, 'Voltar à contagem'),
      ]),
    );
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
      }, icone('voltar')),
      el('div', { class: 'contagem__identidade' }, [
        el('strong', { class: 'cfoto__titulo' }, 'Contagem desta SKU'),
      ]),
    ]);
  }

  #renderCorpo() {
    const p = this.#acumulado.produto;
    const total = this.#acumulado.total_confirmado;

    return el('main', { class: 'cfoto__corpo cacu__corpo' }, [
      el('div', { class: 'cacu__produto' }, [
        p.foto_url
          ? el('img', { class: 'cacu__produto-foto', src: p.foto_url, alt: '' })
          : el('div', { class: 'cacu__produto-foto cacu__produto-foto--vazia' }, icone('camera', { tamanho: 22 })),
        el('div', { class: 'cacu__produto-legenda' }, [
          el('strong', {}, p.descricao),
          el('span', {}, p.codigo_produto),
        ]),
      ]),
      el('ul', { class: 'cacu__lista' }, this.#acumulado.fotos.map((f, i) => this.#renderItemFoto(f, i))),
      el('div', { class: 'cacu__total' }, [
        el('span', { class: 'cacu__total-rotulo' }, 'Total confirmado'),
        el('strong', { class: 'cacu__total-numero' }, `${total} un`),
      ]),
    ]);
  }

  #renderItemFoto(foto, indice) {
    return el('li', { class: 'cacu__item' }, [
      el('div', { class: 'cacu__item-miniatura' }, icone('camera', { tamanho: 16 })),
      el('div', { class: 'cacu__item-corpo' }, [
        el('span', { class: 'cacu__item-rotulo' }, `Foto ${indice + 1}`),
        foto.estimated ? el('span', { class: 'cacu__item-selo' }, 'Estimativa por IA') : null,
      ]),
      el('strong', { class: 'cacu__item-qtd' }, `${foto.confirmed_quantity} un`),
    ]);
  }

  #renderRodape() {
    const { codigoProduto, areaId, contagemId } = this.#contexto;
    const params = new URLSearchParams({ produto: codigoProduto, contagem_id: contagemId });
    if (areaId) params.set('area_id', areaId);

    this.#refs.finalizar = el('button', {
      class: 'btn btn--destaque btn--bloco', type: 'button',
      disabled: this.#finalizando,
      onclick: () => this.#finalizarSku(),
    }, [icone('confirmar', { tamanho: 20 }), this.#finalizando ? 'Finalizando…' : 'Finalizar SKU']);

    return el('footer', { class: 'cfoto__rodape cacu__rodape' }, [
      el('a', {
        class: 'btn btn--secundario btn--bloco',
        href: `/auditorias/${this.props.params.id}/contagem/foto/capturar?${params.toString()}`,
        'data-rota': '',
      }, [icone('camera', { tamanho: 20 }), 'Adicionar outra foto']),
      this.#refs.finalizar,
    ]);
  }

  async #finalizarSku() {
    if (this.#finalizando) return;
    this.#finalizando = true;
    this.#refs.finalizar.disabled = true;
    this.#refs.finalizar.textContent = 'Finalizando…';

    const { codigoProduto, areaId, contagemId } = this.#contexto;
    try {
      await contagemApi.finalizarSkuFoto(this.props.params.id, {
        codigo_produto: codigoProduto,
        area_id: areaId,
        contagem_id: contagemId,
        quantidade_total: this.#acumulado.total_confirmado,
      });

      const params = new URLSearchParams({
        produto: codigoProduto, total: this.#acumulado.total_confirmado,
      });
      // Sem o `area_id` a tela de Sucesso perdia o setor: "Contar próxima SKU"
      // caía na área padrão e as contagens seguintes iam para "Loja (geral)".
      if (areaId) params.set('area_id', areaId);
      this.props.router.navegar(
        `/auditorias/${this.props.params.id}/contagem/foto/sucesso?${params.toString()}`,
      );
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível finalizar a SKU.'));
      this.#finalizando = false;
      this.#refs.finalizar.disabled = false;
      this.#refs.finalizar.textContent = 'Finalizar SKU';
    }
  }

  #voltarContagemUrl() {
    const areaId = this.#contexto?.areaId;
    const a = this.props.params.id;
    return areaId ? `/auditorias/${a}/contagem/${areaId}` : `/auditorias/${a}/contagem`;
  }
}
