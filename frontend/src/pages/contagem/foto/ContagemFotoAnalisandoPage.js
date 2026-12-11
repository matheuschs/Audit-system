import Component from '../../../core/Component.js';
import { el, limpar } from '../../../utils/dom.js';
import { icone } from '../../../components/ui/icones.js';
import contagemApi from '../../../services/api/contagemApi.js';
import fotoSessao from '../../../services/contagem/fotoSessao.js';
import { mensagemDoErro } from '../../../services/erros.js';

/**
 * VC03 — Contagem visual por IA: analisando / nova tentativa.
 *
 * Validado como mockup em `/mockups/auditorias/contagem/foto/analisando`
 * (aprovado). Diferença desta tela real: chama de verdade
 * `POST /contagem/foto/analisar` (via `contagemApi.analisarFoto`) — nada de
 * JSON bruto, prompt, tokens ou status HTTP chega ao auditor (regra 38); só
 * os campos que o serializer do backend já expõe (`count`, `quality`,
 * `confidence`, `retry_recommended`, `retry_reason`, `estimated`).
 *
 * Três desfechos, na resposta de uma única chamada:
 *   - `status: 'ANALISADA'` (com ou sem `estimated`) → segue para o VC04.
 *   - `status: 'REJEITADA_QUALIDADE'` → tela de nova tentativa aqui mesmo.
 *   - erro de rede/servidor (502, timeout) → falha técnica; "Tentar
 *     novamente" REENVIA A MESMA FOTO (retry técnico, regra 63) — não soma
 *     tentativa por qualidade, porque nem chega a ser avaliada pela IA.
 *
 * A foto capturada (Blob) vem de `fotoSessao`, não da URL — não seria
 * possível carregar um arquivo binário por querystring. Se o auditor chegar
 * aqui direto (reload, navegação fora do fluxo) sem captura em memória, volta
 * ao VC02 para fotografar de novo.
 */
export default class ContagemFotoAnalisandoPage extends Component {
  #captura = null;
  #estado = 'analisando'; // analisando | falha-tecnica | qualidade-ruim
  #motivo = null;
  #erroMensagem = null;
  #enviando = false;
  #tentativa = null; // vem da resposta do servidor (nunca do estado local — regra do limite de 3)
  #refs = {};

  render() {
    document.body.classList.add('modo-contagem');
    this.aoDestruir(() => document.body.classList.remove('modo-contagem'));

    this.#captura = fotoSessao.capturaAtual();
    this.#refs.raiz = el('div', { class: 'cfoto-cam' });

    if (!this.#captura) {
      this.#renderizarSemCaptura();
      return this.#refs.raiz;
    }

    this.#renderizar();
    this.#analisar();
    return this.#refs.raiz;
  }

  #renderizarSemCaptura() {
    limpar(this.#refs.raiz);
    this.#refs.raiz.append(
      el('div', { class: 'cfoto-cam__erro', style: { position: 'relative', display: 'flex' } }, [
        icone('alerta', { tamanho: 28 }),
        el('p', {}, 'A fotografia não está mais disponível. Tire uma nova foto.'),
        el('a', {
          class: 'btn btn--primario', href: `/auditorias/${this.props.params.id}/contagem/foto`,
          'data-rota': '',
        }, 'Voltar'),
      ]),
    );
  }

  async #analisar() {
    if (this.#enviando) return; // não permite envio duplicado da mesma foto
    this.#enviando = true;
    this.#estado = 'analisando';
    this.#renderizar();

    try {
      const forma = new FormData();
      forma.append('codigo_produto', this.#captura.produto.codigo_produto);
      if (this.#captura.area) forma.append('area_id', this.#captura.area.id);
      forma.append('contagem_id', this.#captura.contagem.id);
      forma.append('capture_uuid', this.#captura.captureUuid);
      forma.append('arquivo', this.#captura.blob, 'foto.jpg');

      const analise = await contagemApi.analisarFoto(this.#captura.auditoriaId, forma);
      this.#tentativa = analise.tentativa;

      if (analise.status === 'REJEITADA_QUALIDADE') {
        this.#motivo = analise.retry_reason;
        this.#estado = 'qualidade-ruim';
        this.#renderizar();
        return;
      }

      // ANALISADA (com ou sem estimated): segue para a confirmação humana.
      // `count`/`estimated` vão na URL para o VC04 não precisar de uma
      // segunda chamada só para reler o que esta resposta já trouxe.
      const params = new URLSearchParams({
        produto: this.#captura.produto.codigo_produto,
        contagem_id: this.#captura.contagem.id,
        analise_id: analise.id,
        count: String(analise.count),
        estimated: analise.estimated ? '1' : '0',
      });
      if (this.#captura.area) params.set('area_id', this.#captura.area.id);
      this.props.router.navegar(
        `/auditorias/${this.props.params.id}/contagem/foto/resultado?${params.toString()}`,
      );
    } catch (erro) {
      this.#estado = 'falha-tecnica';
      this.#erroMensagem = mensagemDoErro(erro, 'Não foi possível analisar a imagem.');
      this.#renderizar();
    } finally {
      this.#enviando = false;
    }
  }

  #renderizar() {
    limpar(this.#refs.raiz);
    if (this.#estado === 'analisando') this.#refs.raiz.append(this.#renderAnalisando());
    else if (this.#estado === 'falha-tecnica') this.#refs.raiz.append(this.#renderFalhaTecnica());
    else this.#refs.raiz.append(this.#renderQualidadeRuim());
  }

  #renderCabecalho() {
    const produto = this.#captura.produto;
    return el('div', { class: 'cfoto-an__cabecalho' }, [
      el('strong', {}, produto.descricao),
      el('span', {}, [
        this.#captura.area ? `${this.#captura.area.nome} · ` : '',
        `${Number(this.#captura.contagem?.numero ?? 1)}ª contagem`,
      ].join('')),
    ]);
  }

  #renderAnalisando() {
    return el('div', { class: 'cfoto-an__tela cfoto-an__tela--escura' }, [
      this.#renderCabecalho(),
      el('div', { class: 'cfoto-an__miolo' }, [
        el('div', { class: 'cfoto-an__spinner', role: 'status' }, el('span', { class: 'sr-only' }, 'Carregando')),
        el('p', { class: 'cfoto-an__titulo' }, 'Analisando imagem...'),
        el('p', { class: 'cfoto-an__texto' }, 'Estamos contando os produtos visíveis.'),
      ]),
    ]);
  }

  #renderFalhaTecnica() {
    return el('div', { class: 'cfoto-an__tela cfoto-an__tela--escura' }, [
      this.#renderCabecalho(),
      el('div', { class: 'cfoto-an__miolo' }, [
        icone('alerta', { tamanho: 40 }),
        el('p', { class: 'cfoto-an__titulo' }, 'Não foi possível analisar a imagem.'),
        el('p', { class: 'cfoto-an__texto' },
          this.#erroMensagem ?? 'Verifique sua conexão e tente novamente. A foto não foi perdida.'),
      ]),
      el('div', { class: 'cfoto-an__acoes' }, [
        el('button', {
          class: 'btn btn--secundario btn--bloco', type: 'button',
          onclick: () => this.#analisar(),
        }, [icone('voltar', { tamanho: 20 }), 'Tentar novamente']),
        el('a', {
          class: 'btn btn--primario btn--bloco', href: this.#voltarCapturaUrl(), 'data-rota': '',
        }, 'Voltar'),
      ]),
    ]);
  }

  #renderQualidadeRuim() {
    return el('div', { class: 'cfoto-an__tela' }, [
      this.#renderCabecalho(),
      el('div', { class: 'cfoto-an__conteudo' }, [
        el('div', { class: 'cfoto-an__badge' }, [
          icone('alerta', { tamanho: 16 }),
          `Tentativa ${this.#tentativa ?? '?'} de 3`,
        ]),
        el('h1', { class: 'cfoto-an__motivo-titulo' },
          'Não conseguimos identificar a quantidade com segurança.'),
        el('div', { class: 'cfoto-an__motivo-caixa' }, [
          el('p', { class: 'cfoto-an__motivo-rotulo' }, 'Motivo'),
          el('p', { class: 'cfoto-an__motivo-texto' }, this.#motivo ?? 'A imagem não permitiu uma leitura segura.'),
        ]),
      ]),
      el('div', { class: 'cfoto-an__acoes cfoto-an__acoes--clara' }, [
        el('a', {
          class: 'btn btn--destaque btn--bloco', href: this.#novaFotoUrl(), 'data-rota': '',
        }, [icone('camera', { tamanho: 22 }), 'Tirar outra foto']),
      ]),
    ]);
  }

  #voltarCapturaUrl() {
    const { auditoriaId, produto, area, contagem } = this.#captura;
    const params = new URLSearchParams({ produto: produto.codigo_produto, contagem_id: contagem.id });
    if (area) params.set('area_id', area.id);
    return `/auditorias/${auditoriaId}/contagem/foto/capturar?${params.toString()}`;
  }

  #novaFotoUrl() {
    const { produto, area, contagem } = this.#captura;
    fotoSessao.limparCaptura();
    const params = new URLSearchParams({ produto: produto.codigo_produto, contagem_id: contagem.id });
    if (area) params.set('area_id', area.id);
    return `/auditorias/${this.props.params.id}/contagem/foto/capturar?${params.toString()}`;
  }
}
