import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { el, limpar } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import toast from '../../components/ui/Toast.js';
import appStore from '../../core/store.js';
import sessao from '../../services/sessao.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import contagemApi from '../../services/api/contagemApi.js';
import painelCache from '../../services/offline/painelCache.js';
import { mensagemDoErro } from '../../services/erros.js';
import { numero } from '../../utils/format.js';
import { detalheSelosStatus } from './detalheTrilha.js';
import { podeIniciarSetor, rotuloSetor, todosSetoresConcluidos } from '../../utils/setores.js';
import {
  abrirFormularioSetor, podeGerirSetores, removerSetor, usaRack,
} from './setorFormulario.js';

// Mesma guarda de "Adicionar área" em `AuditoriaDetalhePage.js` — reordenar
// é configuração de antes da contagem, não ação do dia da contagem.
const STATUS_ORGANIZAVEL = ['RASCUNHO', 'AGENDADA', 'PREPARANDO'];

/**
 * S01 — Visão geral dos setores da auditoria.
 *
 * Composição validada como mockup em `/mockups/auditorias/setores` (aprovada
 * antes desta implementação). "Setor" é o rótulo de produto para a entidade
 * real `auditoria_areas` — nenhuma renomeação no backend; esta página só
 * traduz `areas` para "Setores" na tela.
 *
 * Junta duas respostas: `GET /auditorias/:id` (nome/código/ordem/status de
 * cada área) e `GET /auditorias/:id/contagem/areas` (progresso agregado,
 * atrás do `blindCountGuard`) — os dois já existiam ou foram criados para
 * este mockup, nenhuma rota nova de "visão geral" foi necessária.
 *
 * "Continuar"/"Iniciar" levam à S03 (detalhe do setor), que por sua vez leva
 * à S04 (`/auditorias/:id/contagem/:areaId`) — mesma `ContagemPage.js` (T17),
 * com o setor já fixo no cabeçalho.
 *
 * SETORES LIVRES (`auditoria.setores_atribuidos`, revisto em 03/11/2026):
 * todo setor é de todo mundo — qualquer participante vê todos e bipa em
 * qualquer um, sem sequência. Auditor e gestor criam, editam (coluna e linha)
 * e removem setores aqui mesmo, até a auditoria encerrar. "Contar" já cai na
 * contagem; setor terminado não aceita mais leitura.
 */
export default class SetoresPage extends PaginaAutenticada {
  #auditoria = null;
  #setores = [];
  #corpo = null;

  get titulo() { return 'Setores'; }

  get subtitulo() {
    if (!this.#auditoria) return null;
    return `${this.#auditoria.numero} — ${this.#auditoria.loja.nome_loja}`;
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha setores-pagina' }, el('p', { class: 'sub' }, 'Carregando…'));
    return this.#corpo;
  }

  async aoMontar() {
    // Voltou a rede: se a lista veio do aparelho, troca pela do servidor sem avisar.
    this.aoDestruir(appStore.observar('online', (online) => {
      if (online) this.#carregar({ silencioso: true });
    }));
    await this.#carregar();
  }

  async #carregar({ silencioso = false } = {}) {
    try {
      const id = this.props.params.id;
      // Sem rede (recarregar a página no meio da contagem), vale a lista que este usuário já recebeu.
      const [auditoria, progressoPorArea] = await painelCache.obterSetores(id, () => Promise.all([
        auditorias.obter(id),
        contagemApi.progressoPorArea(id),
      ]));

      this.#auditoria = auditoria;
      this.#setores = this.#combinar(auditoria.areas ?? [], progressoPorArea.areas ?? []);

      if (!auditoria.setores_atribuidos && todosSetoresConcluidos(this.#setores)) {
        this.props.router.navegar(`/auditorias/${id}/setores/concluido`, { substituir: true });
        return;
      }

      this.#renderizar();
    } catch (erro) {
      if (silencioso && this.#auditoria) return; // atualização em segundo plano falhou: a lista na tela segue valendo
      limpar(this.#corpo);
      this.#corpo.append(
        el('p', { class: 'login__erro' }, mensagemDoErro(erro, 'Não foi possível carregar os setores.')),
      );
    }
  }

  /** Uma linha por área: identidade de `auditoria.areas`, progresso do endpoint de contagem. */
  #combinar(areas, progresso) {
    const progressoPorId = new Map(progresso.map((p) => [p.id, p]));
    return [...areas]
      .sort((a, b) => a.ordem - b.ordem || Number(a.id) - Number(b.id))
      .map((area) => {
        const p = progressoPorId.get(area.id);
        return {
          id: area.id,
          nome: area.nome,
          linha: area.linha ?? null,
          rack: area.rack ?? null,
          tipo: area.tipo ?? 'SETOR',
          status: area.status,
          // Setores atribuídos: quem conta o setor e a parte de quem pediu.
          auditores: area.auditores ?? null,
          minha_parte: area.minha_parte ?? null,
          skus_esperados: p?.total_previsto ?? 0,
          skus_contados: p?.total_contado ?? 0,
          unidades_contadas: p?.unidades_contadas ?? 0,
        };
      });
  }

  #renderizar() {
    const a = this.#auditoria;
    // `.pagina-titulo` não muda (o título é fixo, "Setores"); só o
    // subtítulo depende do fetch e precisa ser atualizado depois de pronto.
    const sub = this.elemento?.querySelector('.pagina-sub');
    if (sub) { sub.textContent = this.subtitulo ?? ''; sub.hidden = !this.subtitulo; }

    if (a.setores_atribuidos) {
      this.#renderizarAtribuidos();
      return;
    }

    const progresso = this.#progressoAgregado();

    limpar(this.#corpo);
    this.#corpo.append(
      el('section', { class: 'cartao' }, [
        el('div', { class: 'cartao__cabecalho' }, [
          detalheSelosStatus(a),
          el('a', {
            class: 'btn btn--primario', href: `/auditorias/${a.id}`, 'data-rota': '',
          }, 'Voltar à auditoria'),
        ]),
      ]),
      el('section', { class: 'cartao' }, [
        el('h2', { class: 'cartao__titulo' }, 'Progresso da contagem'),
        el('div', { class: 'setores-progresso' }, [
          el('div', { class: 'setores-progresso__arco' }, [
            el('strong', { class: 'setores-progresso__percentual' }, `${progresso.percentual}%`),
          ]),
          el('dl', { class: 'resumo' }, [
            el('dt', {}, 'SKUs contadas'),
            el('dd', {}, `${progresso.skus_contados} de ${progresso.skus_esperados}`),
          ]),
        ]),
      ]),
      this.#renderListaSetores(),
    );
  }

  // --- setores atribuídos ------------------------------------------------

  #renderizarAtribuidos() {
    const a = this.#auditoria;
    const ehAuditor = (sessao.temPerfil('AUDITOR') || sessao.temPerfil('AJUDANTE')) && !sessao.pode('auditoria.finalizar_contagem');
    const aguardando = !['EM_CONTAGEM', 'EM_RECONTAGEM'].includes(a.status);
    const podeGerir = podeGerirSetores(a);
    const recarregar = () => this.#carregar();

    limpar(this.#corpo);
    this.#corpo.append(...[
      el('a', {
        class: 'btn btn--primario sa-voltar', 'data-rota': '',
        href: ehAuditor ? '/minhas-auditorias' : `/auditorias/${a.id}`,
      }, [icone('voltar', { tamanho: 16 }), ehAuditor ? 'Minhas auditorias' : 'Voltar à auditoria']),
      el('div', { class: 'sa-cabecalho' }, [
        el('h2', { class: 'sa-titulo' }, `Setores da auditoria (${this.#setores.length})`),
        podeGerir
          ? el('button', {
              class: 'btn btn--primario btn--pequeno',
              type: 'button',
              onclick: () => abrirFormularioSetor({ auditoriaId: a.id, comRack: usaRack(a), aoSalvar: recarregar }),
            }, [icone('adicionar', { tamanho: 16 }), 'Adicionar setor'])
          : null,
      ]),
      el('p', { class: 'sub' }, a.setores_livres
        ? 'Escolha qualquer setor e bipe.'
        : 'Nesta auditoria, cada setor é contado pelos auditores definidos no planejamento.'),
      aguardando
        ? el('p', { class: 'aviso aviso--neutro', role: 'status' },
          'A contagem ainda não começou. Quando o gestor iniciar, os setores liberam para bipar.')
        : null,
      this.#setores.length
        ? el('ul', { class: 'sa-lista' }, this.#setores.map((s) =>
          el('li', {}, this.#cartaoAtribuido(s, { aguardando, podeGerir }))))
        : el('div', { class: 'estado-vazio-cartao' }, [
            el('p', {}, 'Nenhum setor ainda.'),
            podeGerir ? el('p', { class: 'sub' }, 'Adicione o primeiro setor (a coluna) para começar a bipar.') : null,
          ]),
    ].filter(Boolean));
  }

  /** Um setor: quem já bipou nele, quanto foi contado, e as ações. */
  #cartaoAtribuido(setor, { aguardando, podeGerir }) {
    const a = this.#auditoria;
    const meuId = String(appStore.get('usuario')?.id ?? '');
    const estado = setor.status;
    const rotuloEstado = { PENDENTE: 'Não começou', EM_CONTAGEM: 'Contando', CONCLUIDA: 'Terminado' }[estado] ?? estado;
    const seloClasse = estado === 'CONCLUIDA' ? 'selo--ok' : estado === 'EM_CONTAGEM' ? 'selo--info' : 'selo--neutro';
    const quem = (setor.auditores ?? []).map((x) => (String(x.usuario_id) === meuId ? 'você' : x.nome));
    const recarregar = () => this.#carregar();

    const texto = el('div', { class: 'sa-cartao__texto' }, [
      el('div', { class: 'sa-cartao__linha' }, [
        el('strong', { class: 'sa-cartao__nome' }, rotuloSetor(setor)),
        el('span', { class: `selo ${seloClasse}` }, rotuloEstado),
      ]),
      el('span', { class: 'sub' }, quem.length ? `Bipando: ${quem.join(', ')}` : 'Ninguém bipou ainda'),
      el('span', { class: 'sub' }, setor.skus_contados > 0
        ? `${numero(setor.unidades_contadas)} ${setor.unidades_contadas === 1 ? 'produto' : 'produtos'} `
          + `de ${numero(setor.skus_contados)} ${setor.skus_contados === 1 ? 'SKU' : 'SKUs'}`
        : 'Nenhum produto contado'),
    ]);

    const destino = `/auditorias/${a.id}/contagem/${setor.id}`;
    // Setor terminado: "Revisar" reabre o setor enquanto a contagem está
    // aberta — dá para conferir, bipar o que faltou ou desfazer (04/11/2026).
    // Modelo atribuído antigo: só conta quem tem parte, e setor fechado não reabre.
    const livre = Boolean(a.setores_livres);
    const revisar = livre && estado === 'CONCLUIDA';
    const podeContar = !aguardando && (livre || (setor.minha_parte && estado !== 'CONCLUIDA'));
    const contar = podeContar
      ? el('button', {
          class: `btn ${revisar ? 'btn--secundario' : 'btn--primario'} btn--pequeno sa-cartao__contar`,
          type: 'button',
          onclick: async (e) => {
            const botao = e.currentTarget;
            botao.disabled = true;
            try {
              // Marca o início (e a parte de quem entra no setor) e já cai na contagem.
              if (revisar || setor.minha_parte !== 'EM_CONTAGEM') await auditorias.iniciarArea(a.id, setor.id);
              this.props.router.navegar(destino);
            } catch (erro) {
              toast.erro(mensagemDoErro(erro, 'Não foi possível abrir este setor.'));
              botao.disabled = false;
            }
          },
        }, [revisar ? 'Revisar' : estado === 'PENDENTE' ? 'Começar' : 'Contar', icone('avancar', { tamanho: 16 })])
      : null;

    const editar = podeGerir
      ? el('button', {
          class: 'btn-icone', type: 'button',
          'aria-label': `Editar ${rotuloSetor(setor)}`, title: 'Editar o nome do setor',
          onclick: () => abrirFormularioSetor({
            auditoriaId: a.id, setor, comRack: usaRack(a), aoSalvar: recarregar,
          }),
        }, icone('editar', { tamanho: 18 }))
      : null;
    // Apagar leva junto o que foi bipado (RN-64): a confirmação avisa.
    const remover = podeGerir
      ? el('button', {
          class: 'btn-icone btn-icone--perigo', type: 'button',
          'aria-label': `Apagar ${rotuloSetor(setor)}`, title: setor.tipo === 'CAIXA' ? 'Apagar caixa' : 'Apagar setor',
          onclick: () => removerSetor({ auditoriaId: a.id, setor, aoSalvar: recarregar }),
        }, icone('excluir', { tamanho: 18 }))
      : null;

    return el('div', { class: `sa-cartao sa-cartao--${estado.toLowerCase()}` }, [
      texto,
      el('div', { class: 'sa-cartao__acoes' }, [contar, editar, remover]),
    ]);
  }

  #progressoAgregado() {
    const skus_esperados = this.#setores.reduce((soma, s) => soma + s.skus_esperados, 0);
    const skus_contados = this.#setores.reduce(
      (soma, s) => soma + Math.min(s.skus_contados, s.skus_esperados), 0,
    );
    return {
      skus_contados,
      skus_esperados,
      percentual: skus_esperados > 0 ? Math.round((skus_contados / skus_esperados) * 100) : 0,
    };
  }

  #renderListaSetores() {
    if (!this.#setores.length) {
      return el('section', { class: 'cartao' }, [
        el('h2', { class: 'cartao__titulo' }, 'Setores da auditoria'),
        el('p', { class: 'estado-vazio-cartao' }, 'Esta auditoria não tem setores configurados.'),
      ]);
    }

    const podeReordenar = sessao.pode('auditoria.editar')
      && STATUS_ORGANIZAVEL.includes(this.#auditoria.status);

    return el('section', { class: 'cartao' }, [
      el('div', { class: 'cartao__cabecalho' }, [
        el('h2', { class: 'cartao__titulo', style: { margin: '0' } }, `Setores da auditoria (${this.#setores.length})`),
        podeReordenar
          ? el('a', {
              class: 'btn btn--secundario btn--pequeno',
              href: `/auditorias/${this.#auditoria.id}/setores/reordenar`, 'data-rota': '',
            }, 'Reordenar setores')
          : null,
      ]),
      el('div', { class: 'setores-lista' }, this.#setores.map((setor, indice) =>
        this.#renderCardSetor(setor, indice))),
    ]);
  }

  #renderCardSetor(setor, indice) {
    const percentual = setor.skus_esperados > 0
      ? Math.round((Math.min(setor.skus_contados, setor.skus_esperados) / setor.skus_esperados) * 100)
      : 0;
    const liberado = podeIniciarSetor(this.#setores, indice);

    return el('div', { class: 'setor-card', dataset: { status: setor.status.toLowerCase() } }, [
      el('div', { class: 'setor-card__ordem' }, String(indice + 1)),
      el('div', { class: 'setor-card__corpo' }, [
        el('div', { class: 'setor-card__cabecalho' }, [
          el('strong', {}, setor.nome),
          el('span', { class: `selo ${this.#seloClasse(setor.status)}` }, this.#seloRotulo(setor.status)),
        ]),
        el('div', { class: 'setor-card__progresso' }, [
          el('div', { class: 'setores-barra' }, [
            el('div', { class: 'setores-barra__preenchimento', style: { width: `${percentual}%` } }),
          ]),
          el('span', { class: 'setor-card__contagem mono' }, `${setor.skus_contados} de ${setor.skus_esperados} SKUs · ${percentual}%`),
        ]),
      ]),
      this.#renderAcaoSetor(setor, liberado),
    ]);
  }

  #renderAcaoSetor(setor, liberado) {
    const href = `/auditorias/${this.#auditoria.id}/setores/${setor.id}`;

    if (setor.status === 'CONCLUIDA') {
      return el('a', {
        class: 'btn btn--secundario btn--pequeno', href, 'data-rota': '',
      }, 'Revisar');
    }
    if (setor.status === 'EM_CONTAGEM') {
      return el('a', {
        class: 'btn btn--primario btn--pequeno', href, 'data-rota': '',
      }, 'Continuar');
    }
    if (!liberado) {
      return el('button', {
        class: 'btn btn--primario btn--pequeno', type: 'button', disabled: true,
        title: 'Finalize o setor anterior para liberar este.',
      }, 'Iniciar');
    }
    return el('a', {
      class: 'btn btn--primario btn--pequeno', href, 'data-rota': '',
    }, 'Iniciar');
  }

  #seloClasse(status) {
    if (status === 'CONCLUIDA') return 'selo--ok';
    if (status === 'EM_CONTAGEM') return 'selo--ativo';
    return 'selo--info';
  }

  #seloRotulo(status) {
    if (status === 'CONCLUIDA') return 'Concluído';
    if (status === 'EM_CONTAGEM') return 'Em contagem';
    return 'Pendente';
  }
}
