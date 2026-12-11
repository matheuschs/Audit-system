import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { el, limpar } from '../../utils/dom.js';
import toast from '../../components/ui/Toast.js';
import { icone } from '../../components/ui/icones.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import contagemApi from '../../services/api/contagemApi.js';
import scanQueue from '../../services/offline/scanQueue.js';
import { SyncEngine } from '../../services/offline/syncEngine.js';
import appStore from '../../core/store.js';
import { bloqueioPorRecusadasLocais } from '../../services/offline/politicaRecusadas.js';
import { mensagemDoErro } from '../../services/erros.js';
import { rotuloSetor } from '../../utils/setores.js';

/**
 * S05 — Finalizar setor.
 *
 * Composição validada como mockup em `/mockups/auditorias/setores/finalizar`
 * (aprovada antes desta implementação). Reaproveita integralmente
 * `POST /auditorias/:id/areas/:areaId/concluir` (`concluirArea`, já existente
 * — nenhuma rota nova) e a permissão `auditoria.area_concluir` (já no perfil
 * AUDITOR).
 *
 * Duas diferenças deliberadas em relação ao mockup:
 *
 * 1. **Sem card de "Tempo do setor"** — `auditoria_areas` só tem
 *    `concluida_em`, sem `iniciada_em`; não dá para calcular o tempo gasto
 *    de verdade sem inventar um número.
 * 2. **Códigos não identificados é aviso, não bloqueio** — o endpoint real
 *    (`GET /contagem/pendencias`) agrupa por código em toda a AUDITORIA, sem
 *    coluna de área; filtrar por setor exigiria mudar o backend, fora do
 *    escopo desta entrega. O que bloqueia de verdade aqui é só a fila
 *    offline do PRÓPRIO setor (`scanQueue.totalPorArea`, sem mudança de
 *    schema — `area_id` já é gravado por leitura desde a Fase 3). O backend
 *    (`concluirArea`) é sempre a validação final e autoritativa; esta tela
 *    só evita uma viagem ao servidor que ele recusaria de qualquer forma.
 */
export default class SetorFinalizarPage extends PaginaAutenticada {
  #auditoria = null;
  #contagem = null;
  #setor = null;
  #naFilaDoSetor = 0;
  /** Recusadas deste setor que ainda não subiram ao gestor (RN-70): bloqueiam terminar o setor. */
  #recusadasLocais = 0;
  #totalPendenciasAuditoria = 0;
  #confirmado = false;
  #finalizando = false;
  #corpo = null;
  #sync = null;
  #timerEnvio = null;
  #erroEnvio = null;
  // Setores atribuídos: produtos do setor, colegas que ainda contam nele e,
  // depois de terminar, o próximo setor do auditor.
  #contadosSetor = 0;
  #colegasAbertos = [];
  #terminou = null;

  get #atribuido() { return Boolean(this.#auditoria?.setores_atribuidos); }

  get titulo() { return 'Finalizar setor'; }

  get subtitulo() {
    if (!this.#auditoria) return null;
    return `${this.#auditoria.numero} — ${this.#auditoria.loja.nome_loja}`;
  }

  get acoes() {
    return [
      el('a', {
        class: 'btn btn--primario',
        href: `/auditorias/${this.props.params.id}/contagem/${this.props.params.areaId}`, 'data-rota': '',
      }, 'Voltar'),
    ];
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha setores-pagina' }, el('p', { class: 'sub' }, 'Carregando…'));
    return this.#corpo;
  }

  async aoMontar() {
    await this.#carregar();
  }

  async #carregar() {
    try {
      const { id, areaId } = this.props.params;
      const [auditoria, painel, pendencias] = await Promise.all([
        auditorias.obter(id),
        contagemApi.obter(id),
        contagemApi.pendencias(id),
      ]);

      this.#auditoria = auditoria;
      this.#contagem = painel.contagem;
      this.#setor = (auditoria.areas ?? []).find((a) => String(a.id) === String(areaId));

      if (!this.#setor) {
        throw new Error('SETOR_NAO_ENCONTRADO');
      }
      if (!this.#contagem) {
        throw new Error('SEM_CONTAGEM_ATIVA');
      }

      this.#totalPendenciasAuditoria = pendencias.data.reduce((soma, p) => soma + p.total_leituras, 0);
      this.#naFilaDoSetor = await scanQueue.totalPorArea(
        this.#auditoria.id, this.#contagem.id, areaId,
        { usuarioId: appStore.get('usuario')?.id ?? '' },
      );

      this.#recusadasLocais = await this.#contarRecusadasLocais();

      if (this.#atribuido) {
        // Setores livres: qualquer um termina qualquer setor (sem parte, o
        // servidor cria e já fecha). Setor inteiro terminado volta à lista.
        if (this.#setor.status === 'CONCLUIDA' || this.#setor.minha_parte === 'CONCLUIDA') {
          this.props.router.navegar(`/auditorias/${id}/setores`, { substituir: true });
          return;
        }
        // Setores livres: terminar um setor em que você passou mas não
        // bipou é legítimo (conferiu e não havia nada). O servidor cria a
        // parte no próprio "terminei", então a ausência dela não barra.
        if (!this.#setor.minha_parte && !this.#auditoria?.setores_livres) {
          throw new Error('SETOR_NAO_E_MEU');
        }
        const meuId = String(appStore.get('usuario')?.id ?? '');
        this.#colegasAbertos = (this.#setor.auditores ?? []).filter(
          (x) => String(x.usuario_id) !== meuId && x.status !== 'CONCLUIDA',
        );
        try {
          const prog = await contagemApi.progressoPorArea(id);
          this.#contadosSetor = Number(
            (prog.areas ?? []).find((a) => String(a.id) === String(areaId))?.total_contado ?? 0,
          );
        } catch { /* sem número: a tela funciona sem ele */ }
      }

      this.#renderizar();
      if (this.#naFilaDoSetor > 0 || this.#recusadasLocais > 0) this.#enviarPendentes();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(
        el('p', { class: 'login__erro' }, this.#mensagemErroCarregar(erro)),
      );
    }
  }

  async #contarRecusadasLocais() {
    return (await scanQueue.recusadasNaoEnviadas(
      this.#auditoria.id, this.#contagem.id,
      { usuarioId: appStore.get('usuario')?.id ?? '', areaId: this.#setor.id },
    )).length;
  }

  /**
   * Envia daqui mesmo o que ainda está na fila deste setor e reconta.
   *
   * O motor de envio da contagem para ao sair daquela tela; antes, esta tela
   * pedia "aguarde a sincronização" mas nada sincronizava nem recontava — o
   * único jeito era voltar, esperar e tentar de novo.
   */
  #enviarPendentes() {
    if (this.#sync) return;
    this.#sync = new SyncEngine({
      auditoriaId: this.#auditoria.id, contagemId: this.#contagem.id, areaId: this.#setor.id,
    });
    this.#sync.addEventListener('rejeitados', (e) => {
      if (e.detail.definitivo) this.#erroEnvio = e.detail.mensagem;
    });
    this.#sync.addEventListener('pausada', () => {
      this.#erroEnvio = 'A contagem está pausada. As leituras sobem quando ela for retomada.';
    });
    this.aoDestruir(() => clearInterval(this.#timerEnvio));

    const ciclo = async () => {
      await this.#sync.sincronizar();
      this.#naFilaDoSetor = await scanQueue.totalPorArea(
        this.#auditoria.id, this.#contagem.id, this.#setor.id, { usuarioId: appStore.get('usuario')?.id ?? '' },
      );
      this.#recusadasLocais = await this.#contarRecusadasLocais();
      if (this.#naFilaDoSetor === 0 && this.#recusadasLocais === 0) {
        clearInterval(this.#timerEnvio);
        this.#erroEnvio = null;
      }
      if (this.elemento) this.#renderizar();
    };
    ciclo();
    this.#timerEnvio = setInterval(ciclo, 4000);
  }

  #mensagemErroCarregar(erro) {
    if (erro.message === 'SETOR_NAO_ENCONTRADO') return 'Este setor não existe nesta auditoria.';
    if (erro.message === 'SEM_CONTAGEM_ATIVA') return 'Esta auditoria não tem contagem aberta.';
    if (erro.message === 'SETOR_NAO_E_MEU') return 'Este setor não está atribuído a você.';
    return mensagemDoErro(erro, 'Não foi possível carregar o setor.');
  }

  #renderizar() {
    const sub = this.elemento?.querySelector('.pagina-sub');
    if (sub) { sub.textContent = this.subtitulo ?? ''; sub.hidden = !this.subtitulo; }

    if (this.#atribuido) {
      this.#renderizarAtribuido();
      return;
    }

    const filaVazia = this.#naFilaDoSetor === 0;
    const podeFinalizar = filaVazia && this.#recusadasLocais === 0 && this.#confirmado;

    limpar(this.#corpo);
    this.#corpo.append(...[
      this.#renderCabecalho(),
      this.#renderResumo(),
      this.#renderChecklist(filaVazia),
      this.#renderAvisoRecusadas(),
      this.#renderConfirmacao(filaVazia),
      this.#renderAcoes(podeFinalizar, filaVazia),
    ].filter(Boolean));
  }

  // --- setores atribuídos: terminar a minha parte em um toque ---------------

  #renderizarAtribuido() {
    const titulo = this.elemento?.querySelector('.pagina-titulo');
    if (titulo) titulo.textContent = this.#terminou ? `${rotuloSetor(this.#setor)} terminado` : `Terminar ${rotuloSetor(this.#setor)}`;
    // O "Voltar" do cabeçalho repetia o "Voltar e continuar contando" de baixo.
    const acoes = this.elemento?.querySelector('.pagina-acoes');
    if (acoes) acoes.hidden = true;

    limpar(this.#corpo);
    this.#corpo.append(...(this.#terminou ? this.#telaTerminou() : this.#telaConfirmar()));
  }

  #telaConfirmar() {
    const filaVazia = this.#naFilaDoSetor === 0;
    const enviando = !filaVazia && !this.#erroEnvio && navigator.onLine;

    return [
      el('section', { class: 'cartao sf-envio', role: 'status', 'aria-live': 'polite' }, [
        el('div', { class: 'sf-envio__topo' }, [
          filaVazia
            ? icone('confirmar', { tamanho: 20, classe: 'setor-finalizar__ok' })
            : (enviando ? el('span', { class: 'sf-giro', 'aria-hidden': 'true' }) : icone('alerta', { tamanho: 20, classe: 'setor-finalizar__pendente' })),
          el('strong', {}, filaVazia
            ? 'Todas as leituras foram enviadas'
            : enviando
              ? `Enviando as últimas ${this.#naFilaDoSetor} leituras…`
              : this.#erroEnvio
                ? `${this.#naFilaDoSetor} leituras ainda não subiram`
                : `Sem conexão: ${this.#naFilaDoSetor} leituras guardadas neste aparelho`),
        ]),
        !filaVazia && (this.#erroEnvio || !navigator.onLine)
          ? el('p', { class: 'sub' }, this.#erroEnvio ?? 'Elas sobem assim que a rede voltar; a tela libera sozinha.')
          : null,
      ].filter(Boolean)),
      el('dl', { class: 'sf-numero' }, [
        el('dt', {}, 'Produtos neste setor'),
        el('dd', {}, String(this.#contadosSetor)),
      ]),
      this.#renderAvisoRecusadas(),
      this.#colegasAbertos.length
        ? el('p', { class: 'aviso aviso--neutro' },
          `${this.#colegasAbertos.map((x) => x.nome).join(', ')} ainda ${this.#colegasAbertos.length > 1 ? 'contam' : 'conta'} este setor. `
          + 'Ele só fecha quando todos terminarem a parte deles.')
        : null,
      this.#totalPendenciasAuditoria > 0
        ? el('p', { class: 'aviso aviso--atencao' },
          `Há ${this.#totalPendenciasAuditoria} leitura(s) de código não reconhecido na auditoria. `
          + 'Não impede terminar; o gestor resolve antes de encerrar a contagem.')
        : null,
      el('p', { class: 'sub' }, 'Depois de terminar, escolha outro setor para continuar contando. Se faltou algo aqui, volte e continue.'),
      el('button', {
        class: 'btn btn--destaque btn--bloco sf-confirmar', type: 'button', disabled: !filaVazia || this.#recusadasLocais > 0,
        onclick: (e) => this.#finalizar(e.currentTarget),
      }, filaVazia && this.#recusadasLocais === 0 ? `Confirmar: terminei ${rotuloSetor(this.#setor)}` : 'Aguarde o envio…'),
      el('a', {
        class: 'btn btn--primario btn--bloco', 'data-rota': '',
        href: `/auditorias/${this.#auditoria.id}/contagem/${this.#setor.id}`,
      }, 'Voltar e continuar contando'),
    ].filter(Boolean);
  }

  #renderAvisoRecusadas() {
    if (!this.#recusadasLocais) return null;
    return el('p', { class: 'aviso aviso--atencao', role: 'status' }, bloqueioPorRecusadasLocais(this.#recusadasLocais));
  }

  /**
   * Terminou: setores livres — a pessoa escolhe QUALQUER outro setor ainda
   * aberto para continuar (não só os que já tinha começado).
   */
  #telaTerminou() {
    const { abertos } = this.#terminou;
    return [
      el('section', { class: 'sf-feito' }, [
        el('span', { class: 'sf-feito__icone', 'aria-hidden': 'true' }, icone('confirmar', { tamanho: 32 })),
        el('p', { class: 'sub' }, `${this.#contadosSetor} produtos neste setor.`),
      ]),
      el('section', { class: 'sf-proximo' }, [
        el('span', { class: 'sf-proximo__rotulo' }, abertos.length ? 'Escolha o próximo setor' : 'Todos os setores terminaram'),
        ...abertos.map((setor) => el('button', {
          class: 'btn btn--secundario btn--bloco sf-proximo__opcao', type: 'button',
          onclick: (e) => this.#comecar(setor, e.currentTarget),
        }, [`Contar ${rotuloSetor(setor)}`, icone('avancar', { tamanho: 18 })])),
        el('a', {
          class: `btn ${abertos.length ? 'btn--fantasma' : 'btn--primario'} btn--bloco`, href: `/auditorias/${this.#auditoria.id}/setores`, 'data-rota': '',
        }, abertos.length ? 'Ver todos os setores' : 'Voltar aos setores'),
      ]),
      // Revisar: reabre este setor para conferir e ajustar, enquanto a
      // contagem não for encerrada pelo gestor (só setores livres).
      this.#auditoria.setores_livres
        ? el('button', {
            class: 'btn btn--secundario btn--bloco sf-revisar', type: 'button',
            onclick: (e) => this.#comecar({ ...this.#setor, status: 'CONCLUIDA' }, e.currentTarget),
          }, [icone('editar', { tamanho: 16 }), ` Revisar ${rotuloSetor(this.#setor)}`])
        : null,
    ].filter(Boolean);
  }

  async #comecar(setor, botao) {
    botao.disabled = true;
    try {
      // Marca a entrada no setor (ganha a parte) e já cai na contagem.
      if (setor.status === 'CONCLUIDA' || setor.minha_parte !== 'EM_CONTAGEM') {
        await auditorias.iniciarArea(this.#auditoria.id, setor.id);
      }
      this.props.router.navegar(`/auditorias/${this.#auditoria.id}/contagem/${setor.id}`);
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível começar este setor.'));
      botao.disabled = false;
    }
  }

  #renderCabecalho() {
    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, `Finalizar setor: ${this.#setor.nome}`),
      el('p', { class: 'sub' }, 'Revise as informações abaixo antes de confirmar.'),
    ]);
  }

  #renderResumo() {
    return el('section', { class: 'cartao' }, [
      el('div', { class: 'metricas' }, [
        el('div', { class: 'metrica' }, [
          el('span', { class: 'metrica__rotulo' }, 'Setor'),
          el('strong', { class: 'metrica__valor' }, this.#setor.nome),
        ]),
        el('div', { class: `metrica ${this.#naFilaDoSetor === 0 ? 'metrica--ok' : 'metrica--atencao'}` }, [
          el('span', { class: 'metrica__rotulo' }, 'Fila local deste setor'),
          el('strong', { class: 'metrica__valor' }, String(this.#naFilaDoSetor)),
        ]),
      ]),
    ]);
  }

  #renderChecklist(filaVazia) {
    const itens = [
      { ok: filaVazia, texto: 'Nenhuma leitura deste setor pendente de sincronização' },
    ];

    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Validações'),
      el('ul', { class: 'lista-simples' }, itens.map((item) =>
        el('li', { class: 'setor-finalizar__item' }, [
          icone(item.ok ? 'confirmar' : 'alerta', {
            tamanho: 16, classe: item.ok ? 'setor-finalizar__ok' : 'setor-finalizar__pendente',
          }),
          el('span', {}, item.texto),
        ]))),
      !filaVazia
        ? el('p', { class: 'aviso aviso--atencao', role: 'status' },
            this.#erroEnvio
              ? `${this.#naFilaDoSetor} leitura(s) deste setor ainda não subiram: ${this.#erroEnvio}`
              : navigator.onLine
                ? `Enviando ${this.#naFilaDoSetor} leitura(s) deste setor… a tela libera sozinha quando terminar.`
                : `Sem conexão: ${this.#naFilaDoSetor} leitura(s) deste setor guardadas no aparelho. Elas sobem assim que a rede voltar.`)
        : null,
      this.#totalPendenciasAuditoria > 0
        ? el('p', { class: 'aviso aviso--atencao' }, [
            `Esta auditoria tem ${this.#totalPendenciasAuditoria} leitura(s) com código não `
            + 'reconhecido (de qualquer setor). Não impede finalizar este setor, mas o gestor '
            + 'precisa resolvê-las antes de encerrar a contagem inteira.',
          ])
        : null,
    ]);
  }

  #renderConfirmacao(filaVazia) {
    const checkbox = el('input', {
      type: 'checkbox', id: 'confirmar-revisao', checked: this.#confirmado, disabled: !filaVazia,
      onchange: (e) => { this.#confirmado = e.target.checked; this.#renderizar(); },
    });

    return el('section', { class: 'cartao' }, [
      el('label', { class: 'setor-finalizar__confirmacao', for: 'confirmar-revisao' }, [
        checkbox,
        'Confirmo que revisei os produtos deste setor.',
      ]),
    ]);
  }

  #renderAcoes(podeFinalizar, filaVazia) {
    return el('div', { class: 'barra-acoes' }, [
      el('a', {
        class: 'btn btn--primario',
        href: `/auditorias/${this.#auditoria.id}/contagem/${this.#setor.id}`, 'data-rota': '',
      }, 'Voltar'),
      el('button', {
        class: 'btn btn--primario', type: 'button',
        disabled: !podeFinalizar,
        title: filaVazia && this.#recusadasLocais === 0 ? null : 'Aguarde a fila deste setor sincronizar antes de finalizar.',
        onclick: (e) => this.#finalizar(e.currentTarget),
      }, 'Finalizar setor'),
    ]);
  }

  async #finalizar(botao) {
    if (this.#finalizando) return;
    this.#finalizando = true;
    botao.disabled = true;
    try {
      const resposta = await auditorias.concluirArea(this.#auditoria.id, this.#setor.id);
      toast.sucesso(`${rotuloSetor(this.#setor)} concluído.`);

      if (this.#atribuido) {
        // Setores livres: o servidor devolve TODOS os setores; os ainda
        // abertos (menos este) são o "próximo" — qualquer um deles.
        const abertos = (resposta.data ?? []).filter(
          (s) => String(s.id) !== String(this.#setor.id) && s.status !== 'CONCLUIDA',
        );
        this.#terminou = { abertos };
        this.#renderizar();
        return;
      }

      this.props.router.navegar(`/auditorias/${this.#auditoria.id}/setores/${this.#setor.id}/concluido`);
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível finalizar o setor.'));
      this.#finalizando = false;
      botao.disabled = false;
    }
  }
}
