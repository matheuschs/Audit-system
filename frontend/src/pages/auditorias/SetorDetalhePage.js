import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { el, limpar } from '../../utils/dom.js';
import toast from '../../components/ui/Toast.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import contagemApi from '../../services/api/contagemApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import { podeIniciarSetor } from '../../utils/setores.js';

/**
 * S03 — Detalhe do setor / iniciar contagem.
 *
 * Composição validada como mockup em `/mockups/auditorias/setores/detalhe`
 * (aprovada antes desta implementação). Diferença deliberada em relação ao
 * mockup: a seção "Produtos do setor" foi omitida aqui — não existe hoje
 * nenhum mapeamento real SKU→setor no backend (o catálogo de produtos é
 * global), então mostrar essa lista com dado de verdade não é possível
 * ainda (ver nota do plano sobre o mapeamento SKU→setor).
 *
 * "Iniciar"/"Continuar contagem" levam a `/auditorias/:id/contagem/:areaId`
 * (S04) — mesma `ContagemPage.js` (T17), com o setor fixo no cabeçalho em
 * vez do `<select>` livre de área.
 */
export default class SetorDetalhePage extends PaginaAutenticada {
  #auditoria = null;
  #setores = [];
  #setor = null;
  #liberado = false;
  #corpo = null;
  #iniciando = false;

  get titulo() { return 'Setor'; }

  get subtitulo() {
    if (!this.#auditoria) return null;
    return `${this.#auditoria.numero} — ${this.#auditoria.loja.nome_loja}`;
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
      const [auditoria, progressoPorArea] = await Promise.all([
        auditorias.obter(id),
        contagemApi.progressoPorArea(id),
      ]);

      this.#auditoria = auditoria;
      this.#setores = this.#combinar(auditoria.areas ?? [], progressoPorArea.areas ?? []);
      const indice = this.#setores.findIndex((s) => s.id === areaId);

      if (indice === -1) {
        throw new Error('SETOR_NAO_ENCONTRADO');
      }

      this.#setor = this.#setores[indice];
      this.#liberado = podeIniciarSetor(this.#setores, indice);
      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(
        el('p', { class: 'login__erro' },
          erro.message === 'SETOR_NAO_ENCONTRADO'
            ? 'Este setor não existe nesta auditoria.'
            : mensagemDoErro(erro, 'Não foi possível carregar o setor.')),
      );
    }
  }

  /** Mesma combinação de `SetoresPage.js` — identidade de `areas`, progresso de `contagem/areas`. */
  #combinar(areas, progresso) {
    const progressoPorId = new Map(progresso.map((p) => [p.id, p]));
    return [...areas]
      .sort((a, b) => a.ordem - b.ordem || Number(a.id) - Number(b.id))
      .map((area) => {
        const p = progressoPorId.get(area.id);
        return {
          id: area.id,
          nome: area.nome,
          status: area.status,
          skus_esperados: p?.total_previsto ?? 0,
          skus_contados: p?.total_contado ?? 0,
        };
      });
  }

  #renderizar() {
    const sub = this.elemento?.querySelector('.pagina-sub');
    if (sub) { sub.textContent = this.subtitulo ?? ''; sub.hidden = !this.subtitulo; }

    const setor = this.#setor;
    const partes = [this.#renderCabecalho(setor), this.#renderResumo(setor)];

    if (setor.status === 'PENDENTE' && !this.#liberado) {
      partes.push(el('div', { class: 'aviso aviso--atencao' }, 'Finalize o setor anterior para liberar este.'));
    } else if (setor.status === 'PENDENTE' && this.#liberado) {
      partes.push(this.#renderInstrucoes());
    }

    partes.push(this.#renderAcao(setor));

    limpar(this.#corpo);
    this.#corpo.append(...partes);
  }

  #renderCabecalho(setor) {
    return el('section', { class: 'cartao' }, [
      el('div', { class: 'setor-detalhe__cabecalho' }, [
        el('div', {}, [
          el('h2', { class: 'cartao__titulo', style: { margin: '0' } }, `Setor: ${setor.nome}`),
          el('p', { class: 'sub' }, this.subtitulo),
        ]),
        el('span', { class: `selo ${this.#seloClasse(setor.status)}` }, this.#seloRotulo(setor.status)),
      ]),
    ]);
  }

  #renderResumo(setor) {
    const retomando = setor.status === 'EM_CONTAGEM';
    const percentual = setor.skus_esperados > 0
      ? Math.round((Math.min(setor.skus_contados, setor.skus_esperados) / setor.skus_esperados) * 100)
      : 0;

    return el('section', { class: 'cartao' }, [
      el('div', { class: 'metricas' }, [
        el('div', { class: 'metrica' }, [
          el('span', { class: 'metrica__rotulo' }, 'SKUs do setor'),
          el('strong', { class: 'metrica__valor' }, String(setor.skus_esperados)),
        ]),
        retomando
          ? el('div', { class: 'metrica' }, [
              el('span', { class: 'metrica__rotulo' }, 'Progresso'),
              el('strong', { class: 'metrica__valor' }, `${percentual}%`),
              el('span', { class: 'sub' }, `${setor.skus_contados} de ${setor.skus_esperados} SKUs`),
            ])
          : null,
      ]),
    ]);
  }

  #renderInstrucoes() {
    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Instruções'),
      el('ul', { class: 'lista-simples lista-numerada' }, [
        el('li', {}, 'Conte todas as SKUs do setor.'),
        el('li', {}, 'Utilize o coletor para bipar antes de iniciar um novo setor.'),
        el('li', {}, 'Em caso de dúvidas, consulte o gestor para liberar o próximo.'),
      ]),
    ]);
  }

  #renderAcao(setor) {
    const voltarBotao = el('a', {
      class: 'btn btn--primario',
      href: `/auditorias/${this.#auditoria.id}/setores`, 'data-rota': '',
    }, 'Voltar aos setores');

    const hrefContagem = `/auditorias/${this.#auditoria.id}/contagem/${setor.id}`;

    if (setor.status === 'CONCLUIDA') {
      return el('div', { class: 'barra-acoes' }, [
        voltarBotao,
        el('a', {
          class: 'btn btn--primario', href: hrefContagem, 'data-rota': '',
        }, 'Revisar setor'),
      ]);
    }

    if (setor.status === 'EM_CONTAGEM') {
      return el('div', { class: 'barra-acoes' }, [
        voltarBotao,
        el('a', {
          class: 'btn btn--primario', href: hrefContagem, 'data-rota': '',
        }, 'Continuar contagem'),
      ]);
    }

    return el('div', { class: 'barra-acoes' }, [
      voltarBotao,
      el('button', {
        class: 'btn btn--primario', type: 'button',
        disabled: !this.#liberado,
        title: this.#liberado ? null : 'Finalize o setor anterior para liberar este.',
        onclick: (e) => this.#iniciar(e.currentTarget),
      }, 'Iniciar contagem'),
    ]);
  }

  async #iniciar(botao) {
    if (this.#iniciando) return;
    this.#iniciando = true;
    botao.disabled = true;
    try {
      await auditorias.iniciarArea(this.#auditoria.id, this.#setor.id);
      this.props.router.navegar(`/auditorias/${this.#auditoria.id}/contagem/${this.#setor.id}`);
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível iniciar a contagem deste setor.'));
      this.#iniciando = false;
      botao.disabled = false;
    }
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
