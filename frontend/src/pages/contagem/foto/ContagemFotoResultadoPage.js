import Component from '../../../core/Component.js';
import { el, limpar } from '../../../utils/dom.js';
import { icone } from '../../../components/ui/icones.js';
import contagemApi from '../../../services/api/contagemApi.js';
import fotoSessao from '../../../services/contagem/fotoSessao.js';
import toast from '../../../components/ui/Toast.js';
import { mensagemDoErro } from '../../../services/erros.js';

/**
 * VC04 — Contagem visual por IA: resultado da análise (quantidade,
 * confiança, confirmação e correção).
 *
 * Validado como mockup em `/mockups/auditorias/contagem/foto/resultado`
 * (aprovado). Continua de onde o VC03 parou: uma foto foi analisada com
 * sucesso (`analise_id` na URL — o backend já persistiu `ANALISADA`).
 *
 * Regra central (78): a resposta da IA NUNCA é lançada como quantidade
 * definitiva. O Auditor confirma ou corrige aqui; só então
 * `POST /contagem/foto/:analiseId/confirmar` grava `confirmed_quantity` ao
 * lado do `ai_detected_quantity` já existente — o backend nunca sobrescreve
 * um pelo outro (regras 42-43). O limite 0-10 (não um genérico "99") é o
 * mesmo que o backend aplica (regra 27) — a UI não pode prometer um valor
 * que a API vai rejeitar.
 */
const MAX_POR_FOTO = 10;

export default class ContagemFotoResultadoPage extends Component {
  #captura = null;
  #analiseId = null;
  #estimada = false;
  #iaDetectou = 0;
  #confirmada = 0;
  #enviando = false;
  #refs = {};

  render() {
    document.body.classList.add('modo-contagem');
    this.aoDestruir(() => document.body.classList.remove('modo-contagem'));

    this.#captura = fotoSessao.capturaAtual();
    const { estimated, count, analise_id: analiseId } = this.props.query ?? {};

    this.#refs.raiz = el('div', { class: 'cfoto cfoto--resultado' }, [
      el('p', { class: 'contagem__carregando' }, 'Carregando…'),
    ]);

    if (!this.#captura || !analiseId) {
      this.#renderizarSemContexto();
      return this.#refs.raiz;
    }

    this.#analiseId = analiseId;
    // `estimated`/`count` chegam na URL vindos do VC03 logo após a análise
    // (evita uma segunda chamada só para reler o que a IA acabou de dizer).
    this.#estimada = estimated === '1' || estimated === 'true';
    this.#iaDetectou = Math.min(MAX_POR_FOTO, Math.max(0, Number(count) || 0));
    this.#confirmada = this.#iaDetectou;

    this.#renderizar();
    return this.#refs.raiz;
  }

  #renderizarSemContexto() {
    limpar(this.#refs.raiz);
    this.#refs.raiz.append(
      el('div', { class: 'contagem__erro' }, [
        el('h1', {}, 'Resultado indisponível'),
        el('p', {}, 'Não encontramos a análise desta foto. Volte e fotografe novamente.'),
        el('a', {
          class: 'btn btn--primario', href: `/auditorias/${this.props.params.id}/contagem/foto`,
          'data-rota': '',
        }, 'Voltar'),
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
    const { auditoriaId, produto, area, contagem } = this.#captura;
    const params = new URLSearchParams({ produto: produto.codigo_produto, contagem_id: contagem.id });
    if (area) params.set('area_id', area.id);

    return el('header', { class: 'contagem__topo' }, [
      el('a', {
        class: 'contagem__sair',
        href: `/auditorias/${this.props.params.id}/contagem/foto/capturar?${params.toString()}`,
        'data-rota': '',
        'aria-label': 'Cancelar e voltar à câmera', title: 'Cancelar e voltar à câmera',
      }, icone('fechar')),
      el('div', { class: 'contagem__identidade' }, [
        el('strong', { class: 'cfoto__titulo' }, 'Resultado da foto'),
      ]),
      el('div', { class: 'contagem__setor-fixo cfoto__setor' }, [
        icone('categoria', { tamanho: 14 }),
        el('span', {}, area ? `Setor ${area.nome}` : 'Sem setor'),
        el('span', { class: 'contagem__rodada cfoto__rodada' }, `${Number(contagem?.numero ?? 1)}ª contagem`),
      ]),
    ]);
  }

  #renderCorpo() {
    const p = this.#captura.produto;
    const foto = p.foto_url
      ? el('img', { class: 'cres__foto', src: p.foto_url, alt: `Fotografia usada na análise: ${p.descricao}` })
      : el('div', { class: 'cres__foto cres__foto--vazia' }, icone('camera', { tamanho: 28 }));

    return el('main', { class: 'cfoto__corpo cres__corpo' }, el('div', { class: 'cres__miolo' }, [
      el('div', { class: 'cres__midia' }, [
        foto,
        el('div', { class: 'cres__midia-legenda' }, [
          el('strong', {}, p.descricao),
          el('span', {}, p.codigo_produto),
        ]),
      ]),
      this.#estimada ? this.#renderBadgeEstimativa() : null,
      el('div', { class: 'cres__numero', 'aria-live': 'polite' }, [
        this.#refs.numero = el('strong', {}, String(this.#confirmada)),
        el('span', {}, this.#estimada ? 'unidades estimadas' : 'unidades identificadas'),
      ]),
      this.#estimada
        ? el('p', { class: 'cres__explicacao' },
            'A imagem não permitiu uma identificação totalmente precisa. Confira a quantidade antes de confirmar.')
        : null,
      el('div', { class: 'cres__ajuste' }, [
        el('span', { class: 'cres__ajuste-rotulo' }, 'Confirme ou corrija'),
        el('div', { class: 'cres__stepper' }, [
          el('button', {
            class: 'cres__stepper-botao', type: 'button',
            'aria-label': 'Diminuir uma unidade',
            disabled: this.#confirmada <= 0,
            onclick: () => this.#ajustar(-1),
          }, '−'),
          this.#refs.campo = el('input', {
            class: 'cres__stepper-campo', type: 'number', inputmode: 'numeric',
            min: '0', max: String(MAX_POR_FOTO), value: String(this.#confirmada),
            'aria-label': 'Quantidade confirmada',
            oninput: () => this.#definir(Number(this.#refs.campo.value)),
          }),
          el('button', {
            class: 'cres__stepper-botao', type: 'button',
            'aria-label': 'Aumentar uma unidade',
            disabled: this.#confirmada >= MAX_POR_FOTO,
            onclick: () => this.#ajustar(1),
          }, '+'),
        ]),
        this.#confirmada !== this.#iaDetectou
          ? el('p', { class: 'cres__corrigido' }, [
              icone('editar', { tamanho: 14 }),
              `A IA identificou ${this.#iaDetectou}; você ajustou para ${this.#confirmada}.`,
            ])
          : null,
      ]),
    ]));
  }

  #renderBadgeEstimativa() {
    return el('div', { class: 'cres__badge' }, [icone('alerta', { tamanho: 14 }), 'Estimativa por IA']);
  }

  #renderRodape() {
    this.#refs.confirmar = el('button', {
      class: 'btn btn--destaque btn--bloco cres__confirmar', type: 'button',
      disabled: this.#enviando,
      onclick: () => this.#confirmar(),
    }, this.#enviando
      ? 'Confirmando…'
      : `Confirmar ${this.#confirmada} unidade${this.#confirmada === 1 ? '' : 's'}`);
    return el('footer', { class: 'cfoto__rodape' }, this.#refs.confirmar);
  }

  #ajustar(delta) {
    this.#definir(this.#confirmada + delta);
  }

  #definir(valor) {
    const limpo = Number.isFinite(valor) ? Math.max(0, Math.min(MAX_POR_FOTO, Math.round(valor))) : this.#confirmada;
    if (limpo === this.#confirmada) { this.#refs.campo.value = String(this.#confirmada); return; }
    this.#confirmada = limpo;
    this.#renderizar();
  }

  async #confirmar() {
    if (this.#enviando) return;
    this.#enviando = true;
    this.#refs.confirmar.disabled = true;
    this.#refs.confirmar.textContent = 'Confirmando…';

    try {
      const forma = new FormData();
      forma.append('confirmed_quantity', String(this.#confirmada));
      // A mesma foto usada na análise vira a evidência (regra 54) — o
      // backend só grava a evidência formal no fechamento da SKU (VC05→VC06),
      // mas já precisa do arquivo aqui para guardá-lo junto da confirmação.
      forma.append('arquivo', this.#captura.blob, 'foto.jpg');

      await contagemApi.confirmarFoto(this.#captura.auditoriaId, this.#analiseId, forma);
      fotoSessao.limparCaptura();

      const { produto, area, contagem } = this.#captura;
      const params = new URLSearchParams({ produto: produto.codigo_produto, contagem_id: contagem.id });
      if (area) params.set('area_id', area.id);
      this.props.router.navegar(
        `/auditorias/${this.props.params.id}/contagem/foto/acumulado?${params.toString()}`,
      );
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível confirmar a quantidade.'));
      this.#enviando = false;
      this.#refs.confirmar.disabled = false;
      this.#refs.confirmar.textContent = `Confirmar ${this.#confirmada} unidade${this.#confirmada === 1 ? '' : 's'}`;
    }
  }
}
