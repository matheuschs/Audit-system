import Component from '../../../core/Component.js';
import { el, limpar } from '../../../utils/dom.js';
import { icone } from '../../../components/ui/icones.js';
import LeitorCamera from '../../../components/contagem/LeitorCamera.js';
import contagemApi from '../../../services/api/contagemApi.js';
import catalogoCache from '../../../services/offline/catalogoCache.js';
import toast from '../../../components/ui/Toast.js';
import { mensagemDoErro } from '../../../services/erros.js';

/**
 * VC01 — Contagem visual por IA: identificar a SKU antes de fotografar.
 *
 * Validado como mockup em `/mockups/auditorias/contagem/foto` (aprovado).
 * Diferença desta tela real: dados vêm da auditoria de verdade
 * (`contagemApi.obter`) e a resolução do código usa o MESMO cache offline
 * que a bipagem normal (`catalogoCache.resolver`) — sem duplicar catálogo.
 *
 * NÃO substitui `/auditorias/:id/contagem` nem cria outro motor de
 * contagem: é a porta de entrada de um novo MODO de entrada, que no fim
 * alimenta o mesmo `scanService.registrarLote` (via VC05→VC06,
 * `finalizarSkuFoto`).
 *
 * A contagem por foto exige SKU identificada — diferente da bipagem normal,
 * código desconhecido aqui não vai para a fila: sem produto, não há o que
 * mandar para a análise da imagem.
 *
 * A análise exige conexão (regra 60 do briefing): sem rede, o CTA
 * "Contar por foto" fica desabilitado, mas a IDENTIFICAÇÃO continua
 * funcionando (vem do catálogo local).
 */
export default class ContagemFotoIdentificarPage extends Component {
  #auditoria = null;
  #contagem = null;
  #area = null;
  #progresso = null;
  #produto = null;
  #codigoNaoEncontrado = null;
  #online = navigator.onLine;
  #refs = {};

  render() {
    document.body.classList.add('modo-contagem');
    this.aoDestruir(() => document.body.classList.remove('modo-contagem'));

    this.ouvir(window, 'online', () => { this.#online = true; this.#renderizar(); });
    this.ouvir(window, 'offline', () => { this.#online = false; this.#renderizar(); });

    this.#refs.raiz = el('div', { class: 'cfoto' }, [
      el('p', { class: 'contagem__carregando' }, 'Abrindo…'),
    ]);
    this.#carregar();
    return this.#refs.raiz;
  }

  async #carregar() {
    try {
      const painel = await contagemApi.obter(this.props.params.id);
      this.#auditoria = painel.auditoria;
      this.#contagem = painel.contagem;
      this.#progresso = painel.progresso;

      const areaId = this.props.params.areaId ?? this.props.query?.area_id;
      this.#area = (painel.areas ?? []).find((a) => String(a.id) === String(areaId))
        ?? (painel.areas ?? []).find((a) => a.padrao)
        ?? (painel.areas ?? [])[0]
        ?? null;

      if (!this.#contagem) {
        this.#renderErro('Esta auditoria não tem contagem aberta.');
        return;
      }

      this.#renderizar();
    } catch (erro) {
      this.#renderErro(mensagemDoErro(erro, 'Não foi possível abrir a contagem.'));
    }
  }

  #renderizar() {
    const codigoAtual = this.#refs.campo?.value ?? '';
    limpar(this.#refs.raiz);
    this.#refs.raiz.append(...[
      this.#renderTopo(),
      this.#renderProgresso(),
      this.#online ? null : this.#renderAvisoOffline(),
      this.#produto ? this.#renderProduto() : this.#renderIdentificar(codigoAtual),
      this.#renderRodape(),
    ].filter(Boolean));
    this.#refs.campo?.focus();
  }

  #renderTopo() {
    const a = this.#auditoria;
    const selo = this.#online
      ? el('span', { class: 'sinc sinc--sincronizado' }, [
          el('span', { class: 'sinc__ponto' }), el('span', { class: 'sinc__texto' }, 'Conectado'),
        ])
      : el('span', { class: 'sinc sinc--offline' }, [
          el('span', { class: 'sinc__ponto' }), el('span', { class: 'sinc__texto' }, 'Sem conexão'),
        ]);

    return el('header', { class: 'contagem__topo' }, [
      el('a', {
        class: 'contagem__sair', href: this.#voltarUrl(), 'data-rota': '',
        'aria-label': 'Voltar à contagem', title: 'Voltar à contagem',
      }, icone('voltar')),
      el('div', { class: 'contagem__identidade' }, [
        el('strong', { class: 'cfoto__titulo' }, 'Contar produto'),
        el('span', {}, `${a.numero} · ${a.loja.codigo_loja} · ${a.loja.nome_loja}`),
      ]),
      selo,
      this.#area
        ? el('div', { class: 'contagem__setor-fixo cfoto__setor' }, [
            icone('categoria', { tamanho: 14 }),
            el('span', {}, `Setor ${this.#area.nome}`),
            Number(this.#contagem.numero) >= 2
              ? el('span', { class: 'contagem__rodada cfoto__rodada' }, `${this.#contagem.numero}ª contagem`)
              : null,
          ])
        : null,
    ]);
  }

  #renderProgresso() {
    // Mesmo agregado que a tela de contagem já mostra — nada de saldo
    // esperado por produto (RN-07), só o "quanto já andou" da área/auditoria.
    const p = this.#progresso;
    if (!p) return null;
    const pct = Number(p.percentual ?? 0);
    return el('section', { class: 'progresso' }, [
      el('div', {
        class: 'progresso__trilho', role: 'progressbar',
        'aria-label': 'Progresso da contagem',
        'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(pct)),
      }, el('div', { class: 'progresso__preenchimento', style: { width: `${pct}%` } })),
      el('div', { class: 'progresso__linha' }, [
        el('span', { class: 'progresso__texto' }, `${p.skus_contados} de ${p.skus_esperados} SKUs`),
      ]),
    ]);
  }

  #renderAvisoOffline() {
    return el('div', { class: 'cfoto__aviso', role: 'status' }, [
      icone('alerta', { tamanho: 18 }),
      el('p', {}, [
        el('strong', {}, 'Contagem por foto requer conexão com a internet.'),
        ' A bipagem normal continua funcionando sem sinal.',
      ]),
    ]);
  }

  #renderIdentificar(codigoAtual) {
    const erro = this.#codigoNaoEncontrado;

    this.#refs.campo = el('input', {
      id: 'cfoto-codigo', class: 'cfoto__campo', type: 'text', name: 'codigo',
      value: erro ?? codigoAtual,
      placeholder: 'Digite o código da SKU',
      autocomplete: 'off', autocorrect: 'off', autocapitalize: 'characters', spellcheck: false,
      enterkeyhint: 'search',
      'aria-describedby': erro ? 'cfoto-erro' : 'cfoto-ajuda',
      'aria-invalid': erro ? 'true' : null,
      oninput: () => this.#atualizarContinuar(),
    });

    const formulario = this.#refs.formulario = el('form', {
      class: 'cfoto__busca', novalidate: true,
      onsubmit: (e) => { e.preventDefault(); this.#buscar(this.#refs.campo.value); },
    }, [
      el('label', { class: 'cfoto__rotulo', for: 'cfoto-codigo' }, 'Código do produto'),
      this.#refs.campo,
      erro
        ? el('div', { class: 'cfoto__erro', id: 'cfoto-erro', role: 'alert' }, [
            el('strong', {}, 'Código não encontrado neste aparelho.'),
            el('span', {}, 'Confira os dígitos ou leia o código de barras.'),
          ])
        : el('p', { class: 'cfoto__ajuda', id: 'cfoto-ajuda' }, 'Código interno ou EAN da etiqueta.'),
    ]);

    const bipar = LeitorCamera.suportado()
      ? el('button', {
          class: 'btn btn--secundario btn--bloco cfoto__bipar', type: 'button',
          onclick: () => this.#abrirLeitor(),
        }, [icone('camera', { tamanho: 22 }), 'Ler código de barras'])
      : null;

    return el('main', { class: 'cfoto__corpo' }, [
      formulario,
      bipar ? el('p', { class: 'cfoto__ou', 'aria-hidden': 'true' }, 'ou') : null,
      bipar,
    ]);
  }

  #renderProduto() {
    const p = this.#produto;
    const foto = p.foto_url
      ? el('img', { class: 'cfoto__imagem', src: p.foto_url, alt: `Foto de cadastro: ${p.descricao}` })
      : el('div', { class: 'cfoto__imagem cfoto__imagem--vazia' }, [
          icone('produto', { tamanho: 28 }),
          el('span', {}, 'Sem foto no cadastro'),
        ]);

    return el('main', { class: 'cfoto__corpo' }, [
      el('section', { class: 'cfoto__produto', 'aria-labelledby': 'cfoto-nome', 'aria-live': 'polite' }, [
        foto,
        el('div', { class: 'cfoto__dados' }, [
          el('h1', { class: 'cfoto__nome', id: 'cfoto-nome' }, p.descricao),
          el('dl', { class: 'cfoto__codigos' }, [
            el('div', {}, [el('dt', {}, 'Código'), el('dd', {}, p.codigo_produto)]),
          ]),
        ]),
      ]),
      el('p', { class: 'cfoto__confira' }, 'Confira se é este o produto que você vai fotografar.'),
      el('button', {
        class: 'cfoto__trocar', type: 'button',
        onclick: () => this.#trocar(),
      }, 'Trocar produto'),
      el('div', { class: 'cfoto__regra' }, [
        icone('camera', { tamanho: 18 }),
        el('p', {}, [
          'Em cada foto, só este produto e ',
          el('strong', {}, 'no máximo 10 unidades'),
          '. Tem mais? Você tira outra foto e o sistema soma.',
        ]),
      ]),
    ]);
  }

  #renderRodape() {
    if (this.#produto) {
      const p = this.#produto;
      return el('footer', { class: 'cfoto__rodape' }, [
        el('a', {
          class: `btn btn--bloco cfoto__cta${this.#online ? '' : ' cfoto__cta--desabilitado'}`,
          href: this.#online ? this.#capturarUrl(p) : null,
          'data-rota': this.#online ? '' : null,
          'aria-disabled': this.#online ? null : 'true',
          tabindex: this.#online ? null : '-1',
          'aria-describedby': this.#online ? null : 'cfoto-cta-motivo',
        }, [icone('camera', { tamanho: 22 }), 'Contar por foto']),
        this.#online
          ? null
          : el('p', { class: 'cfoto__motivo', id: 'cfoto-cta-motivo' }, 'Disponível quando a conexão voltar.'),
      ]);
    }

    this.#refs.continuar = el('button', {
      class: 'btn btn--primario btn--bloco cfoto__continuar', type: 'button',
      disabled: !this.#refs.campo?.value.trim(),
      onclick: () => this.#refs.formulario.requestSubmit(),
    }, 'Continuar');
    return el('footer', { class: 'cfoto__rodape' }, this.#refs.continuar);
  }

  #atualizarContinuar() {
    if (this.#refs.continuar) this.#refs.continuar.disabled = !this.#refs.campo.value.trim();
    if (this.#codigoNaoEncontrado !== null && this.#refs.campo.value !== this.#codigoNaoEncontrado) {
      this.#codigoNaoEncontrado = null;
      const valor = this.#refs.campo.value;
      this.#renderizar();
      this.#refs.campo.value = valor;
      this.#refs.campo.focus();
      this.#atualizarContinuar();
    }
  }

  async #buscar(codigo) {
    const limpo = String(codigo ?? '').trim();
    if (!limpo) return;

    const achado = await catalogoCache.resolver(limpo).catch(() => null);
    if (achado?.produto) {
      this.#produto = {
        produto_id: achado.produto_id,
        codigo_produto: achado.produto.codigo_produto,
        descricao: achado.produto.descricao,
        foto_url: null,
      };
      this.#codigoNaoEncontrado = null;
    } else {
      this.#produto = null;
      this.#codigoNaoEncontrado = limpo;
    }

    this.#renderizar();
    if (!this.#produto) this.#refs.campo.focus();
  }

  #trocar() {
    this.#produto = null;
    this.#codigoNaoEncontrado = null;
    if (this.#refs.campo) this.#refs.campo.value = '';
    this.#renderizar();
    this.#refs.campo.focus();
  }

  #abrirLeitor() {
    const leitor = LeitorCamera.abrir({
      aoDetectar: (codigo) => {
        leitor.fechar();
        this.#buscar(codigo);
      },
      aoDigitar: () => this.#refs.campo?.focus(),
    });
    this.aoDestruir(() => leitor.fechar());
  }

  #voltarUrl() {
    const a = this.props.params.id;
    return this.#area ? `/auditorias/${a}/contagem/${this.#area.id}` : `/auditorias/${a}/contagem`;
  }

  #capturarUrl(produto) {
    const a = this.props.params.id;
    const params = new URLSearchParams({
      produto: produto.codigo_produto,
      contagem_id: this.#contagem.id,
    });
    if (this.#area) params.set('area_id', this.#area.id);
    return `/auditorias/${a}/contagem/foto/capturar?${params.toString()}`;
  }

  #renderErro(mensagem) {
    limpar(this.#refs.raiz);
    this.#refs.raiz.append(
      el('div', { class: 'contagem__erro' }, [
        el('h1', {}, 'Contagem por foto indisponível'),
        el('p', {}, mensagem),
        el('a', {
          class: 'btn btn--primario',
          href: `/auditorias/${this.props.params.id}`,
          'data-rota': '',
        }, 'Voltar à auditoria'),
      ]),
    );
  }
}
