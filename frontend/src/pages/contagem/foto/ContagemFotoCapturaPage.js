import Component from '../../../core/Component.js';
import { el, limpar } from '../../../utils/dom.js';
import { icone } from '../../../components/ui/icones.js';
import contagemApi from '../../../services/api/contagemApi.js';
import fotoSessao from '../../../services/contagem/fotoSessao.js';
import { mensagemDoErro } from '../../../services/erros.js';

/**
 * VC02 — Contagem visual por IA: captura da fotografia.
 *
 * Validado como mockup em `/mockups/auditorias/contagem/foto/capturar`
 * (aprovado). A câmera aqui é dedicada à FOTO do produto — diferente da
 * `LeitorCamera.js` (leitor de código de barras), mas segue o mesmo padrão
 * de visor em tela cheia (`getUserMedia`, câmera traseira, `<video>`
 * cobrindo tudo) para a experiência ser consistente.
 *
 * "Usar esta foto" comprime o frame capturado (regra 15 do briefing: reduzir
 * dimensão/qualidade sem prejudicar a análise), gera `capture_uuid` (regra 59
 * — idempotência de captura) e segue para o VC03, que faz a chamada real de
 * análise.
 */
export default class ContagemFotoCapturaPage extends Component {
  #contexto = null; // { auditoria, contagem, area, produto } resolvido de contagemApi.acumuladoFoto
  #estado = 'carregando'; // carregando | visor | preview | sem-camera | erro
  #fotosNestaSku = 0;
  #stream = null;
  #destruido = false;
  #capturaBlob = null;
  #capturaUrl = null;
  #refs = {};

  render() {
    document.body.classList.add('modo-contagem');
    this.aoDestruir(() => document.body.classList.remove('modo-contagem'));
    this.aoDestruir(() => { this.#destruido = true; this.#pararCamera(); });
    this.aoDestruir(() => { if (this.#capturaUrl) URL.revokeObjectURL(this.#capturaUrl); });

    this.#refs.raiz = el('div', { class: 'cfoto-cam' }, [
      el('p', { class: 'contagem__carregando' }, 'Abrindo a câmera…'),
    ]);
    this.#carregar();
    return this.#refs.raiz;
  }

  async #carregar() {
    const { produto: codigoProduto, area_id: areaId, contagem_id: contagemId } = this.props.query ?? {};
    if (!codigoProduto || !contagemId) {
      this.#estado = 'erro';
      this.#renderizar();
      return;
    }

    try {
      const [painel, acumulado] = await Promise.all([
        contagemApi.obter(this.props.params.id),
        contagemApi.acumuladoFoto(this.props.params.id, { codigoProduto, areaId, contagemId }),
      ]);
      const area = (painel.areas ?? []).find((a) => String(a.id) === String(areaId)) ?? null;

      this.#contexto = { auditoria: painel.auditoria, contagem: painel.contagem, area, produto: acumulado.produto };
      this.#fotosNestaSku = acumulado.fotos.length;
      this.#estado = 'visor';
      this.#renderizar();
      this.#iniciarCamera();
    } catch (erro) {
      this.#estado = 'erro';
      this.#renderizar(mensagemDoErro(erro, 'Não foi possível abrir a contagem por foto.'));
    }
  }

  #renderizar(mensagemErro) {
    limpar(this.#refs.raiz);
    if (this.#estado === 'erro') {
      this.#refs.raiz.append(this.#renderErroCarregamento(mensagemErro));
    } else if (this.#estado === 'preview') {
      this.#refs.raiz.append(this.#renderPreview());
    } else {
      this.#refs.raiz.append(this.#renderVisor());
    }
  }

  #renderErroCarregamento(mensagem) {
    return el('div', { class: 'cfoto-cam__erro', style: { position: 'relative', display: 'flex' } }, [
      icone('alerta', { tamanho: 28 }),
      el('p', {}, mensagem ?? 'Não foi possível abrir a câmera para esta SKU.'),
      el('a', { class: 'btn btn--primario', href: this.#voltarUrl(), 'data-rota': '' }, 'Voltar'),
    ]);
  }

  #renderVisor() {
    const produto = this.#contexto.produto;
    const contagem = this.#contexto.contagem;

    this.#refs.video = el('video', {
      class: 'cfoto-cam__video', autoplay: true, playsinline: true, muted: true,
    });

    this.#refs.moldura = el('div', { class: 'cfoto-cam__moldura' }, [
      el('span', { class: 'cfoto-cam__canto cfoto-cam__canto--tl' }),
      el('span', { class: 'cfoto-cam__canto cfoto-cam__canto--tr' }),
      el('span', { class: 'cfoto-cam__canto cfoto-cam__canto--bl' }),
      el('span', { class: 'cfoto-cam__canto cfoto-cam__canto--br' }),
    ]);

    this.#refs.erro = el('div', { class: 'cfoto-cam__erro', style: { display: 'none' } });

    const topo = el('div', { class: 'cfoto-cam__topo' }, [
      el('a', {
        class: 'cfoto-cam__botao', href: this.#voltarUrl(), 'data-rota': '',
        'aria-label': 'Cancelar e voltar', title: 'Cancelar e voltar',
      }, icone('fechar', { tamanho: 22 })),
      el('div', { class: 'cfoto-cam__produto' }, [
        el('strong', {}, produto.descricao),
        el('span', {}, [
          this.#contexto.area ? `${this.#contexto.area.nome} · ` : '',
          `${Number(contagem?.numero ?? 1)}ª contagem`,
        ].join('')),
      ]),
      this.#fotosNestaSku > 0
        ? el('span', { class: 'cfoto-cam__selo', title: `${this.#fotosNestaSku} foto(s) já confirmada(s) para esta SKU` }, [
            icone('confirmar', { tamanho: 14 }),
            `${this.#fotosNestaSku} foto${this.#fotosNestaSku > 1 ? 's' : ''}`,
          ])
        : null,
    ]);

    const legenda = el('div', { class: 'cfoto-cam__legenda' }, [
      el('p', { class: 'cfoto-cam__regra' }, [
        el('strong', {}, 'Só esta SKU.'),
        ' Enquadre no máximo ',
        el('strong', {}, '10 unidades'),
        ' por foto.',
      ]),
      el('p', { class: 'cfoto-cam__dica' }, 'Deixe os produtos completamente visíveis, sem sobrepor.'),
    ]);

    const botaoCapturar = el('button', {
      class: 'cfoto-cam__capturar', type: 'button',
      'aria-label': 'Capturar foto',
      onclick: () => this.#capturar(),
    }, el('span', { class: 'cfoto-cam__capturar-anel' }));

    const rodape = el('div', { class: 'cfoto-cam__rodape' }, [
      legenda,
      el('div', { class: 'cfoto-cam__acoes' }, botaoCapturar),
    ]);

    return el('div', { class: 'cfoto-cam__visor-tela' }, [
      this.#refs.video,
      el('div', { class: 'cfoto-cam__quadro' }, this.#refs.moldura),
      topo,
      rodape,
      this.#refs.erro,
    ]);
  }

  #renderPreview() {
    const produto = this.#contexto.produto;
    const foto = this.#capturaUrl
      ? el('img', { class: 'cfoto-cam__foto', src: this.#capturaUrl, alt: 'Prévia da fotografia capturada' })
      : el('div', { class: 'cfoto-cam__foto cfoto-cam__foto--mock' });

    return el('div', { class: 'cfoto-cam__preview-tela' }, [
      el('div', { class: 'cfoto-cam__preview-imagem' }, foto),
      el('div', { class: 'cfoto-cam__preview-rodape' }, [
        el('p', { class: 'cfoto-cam__preview-legenda' }, [
          el('strong', {}, produto.descricao),
          ' · confira antes de enviar para análise.',
        ]),
        el('div', { class: 'cfoto-cam__preview-acoes' }, [
          el('button', {
            class: 'btn btn--secundario btn--bloco', type: 'button',
            onclick: () => this.#tirarNovamente(),
          }, [icone('voltar', { tamanho: 20 }), 'Tirar novamente']),
          el('button', {
            class: 'btn btn--destaque btn--bloco', type: 'button',
            onclick: () => this.#usarFoto(),
          }, [icone('confirmar', { tamanho: 20 }), 'Usar esta foto']),
        ]),
      ]),
    ]);
  }

  async #iniciarCamera() {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 1280 } },
        audio: false,
      });
    } catch (erro) {
      this.#mostrarErroCamera(erro);
      return;
    }

    // A permissão pode resolver depois que o auditor já saiu da tela (ou
    // pediu "Tirar novamente" e saiu antes da segunda câmera abrir) — nesses
    // casos o stream precisa ser parado imediatamente, nunca guardado em
    // `this.#stream`, ou a câmera continua acesa sem nenhuma tela usando-a.
    if (this.#destruido || !this.#refs.video) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    this.#stream = stream;
    this.#refs.video.srcObject = this.#stream;
    await this.#refs.video.play().catch(() => {});
  }

  #pararCamera() {
    this.#stream?.getTracks().forEach((t) => t.stop());
    this.#stream = null;
  }

  #mostrarErroCamera(erro) {
    const mensagens = {
      NotAllowedError: 'Permissão de câmera negada. Ative nas configurações do navegador para fotografar.',
      NotFoundError: 'Nenhuma câmera encontrada neste aparelho.',
      NotReadableError: 'A câmera está sendo usada por outro aplicativo.',
    };
    if (!this.#refs.erro) return;
    limpar(this.#refs.erro);
    this.#refs.erro.append(
      icone('alerta', { tamanho: 28 }),
      el('p', {}, mensagens[erro?.name] ?? 'Não foi possível abrir a câmera.'),
      el('a', { class: 'btn btn--primario', href: this.#voltarUrl(), 'data-rota': '' }, 'Voltar'),
    );
    this.#refs.erro.style.display = 'flex';
    this.#refs.video.style.display = 'none';
  }

  /**
   * Captura o frame e já COMPRIME antes de guardar (regra 15): reduz para no
   * máximo 1600px no maior lado e reencode em JPEG qualidade 0.85 — grande o
   * bastante para a IA enxergar detalhe, pequeno o bastante para não mandar
   * o arquivo bruto da câmera (que pode passar de 10MB num aparelho recente).
   */
  #capturar() {
    const video = this.#refs.video;
    if (!video?.videoWidth) return;

    const MAIOR_LADO_MAX = 1600;
    const escala = Math.min(1, MAIOR_LADO_MAX / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * escala);
    canvas.height = Math.round(video.videoHeight * escala);
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob((blob) => {
      if (!blob) return;
      this.#capturaBlob = blob;
      this.#capturaUrl = URL.createObjectURL(blob);
      this.#pararCamera();
      this.#estado = 'preview';
      this.#renderizar();
    }, 'image/jpeg', 0.85);
  }

  #tirarNovamente() {
    if (this.#capturaUrl) URL.revokeObjectURL(this.#capturaUrl);
    this.#capturaUrl = null;
    this.#capturaBlob = null;
    this.#estado = 'visor';
    this.#renderizar();
    this.#iniciarCamera();
  }

  #usarFoto() {
    if (!this.#capturaBlob) return;

    const { auditoria, contagem, area, produto } = this.#contexto;
    fotoSessao.definirCaptura({
      blob: this.#capturaBlob,
      mimeType: 'image/jpeg',
      produto,
      area,
      contagem,
      auditoriaId: auditoria.id,
      captureUuid: crypto.randomUUID(),
    });

    const params = new URLSearchParams({ produto: produto.codigo_produto, contagem_id: contagem.id });
    if (area) params.set('area_id', area.id);
    this.props.router.navegar(`/auditorias/${this.props.params.id}/contagem/foto/analisando?${params.toString()}`);
  }

  #voltarUrl() {
    const { produto: codigoProduto, area_id: areaId, contagem_id: contagemId } = this.props.query ?? {};
    const params = new URLSearchParams({ produto: codigoProduto ?? '', contagem_id: contagemId ?? '' });
    if (areaId) params.set('area_id', areaId);
    return `/auditorias/${this.props.params.id}/contagem/foto?${params.toString()}`;
  }
}
