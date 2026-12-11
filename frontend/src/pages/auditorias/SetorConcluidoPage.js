import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { el, limpar } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import contagemApi from '../../services/api/contagemApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import { indiceSetorAtual, todosSetoresConcluidos } from '../../utils/setores.js';

/**
 * S06 — Setor finalizado / próximo setor.
 *
 * Tela de transição depois que a S05 finaliza um setor com sucesso — sem
 * endpoint novo: reaproveita as mesmas duas respostas que a S01 já busca
 * (`GET /auditorias/:id`, `GET /auditorias/:id/contagem/areas`) para achar o
 * próximo setor elegível (`indiceSetorAtual`). Se não sobrar nenhum,
 * redireciona para a S07 (todos os setores concluídos).
 */
export default class SetorConcluidoPage extends PaginaAutenticada {
  #auditoria = null;
  #setor = null;
  #proximoSetor = null;
  #corpo = null;

  get titulo() { return 'Setor finalizado'; }

  get subtitulo() {
    if (!this.#auditoria) return null;
    return `${this.#auditoria.numero} — ${this.#auditoria.loja.nome_loja}`;
  }

  get acoes() {
    return [
      el('a', {
        class: 'btn btn--secundario',
        href: `/auditorias/${this.props.params.id}/setores`, 'data-rota': '',
      }, 'Ver setores'),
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
      const [auditoria, progressoPorArea] = await Promise.all([
        auditorias.obter(id),
        contagemApi.progressoPorArea(id),
      ]);

      this.#auditoria = auditoria;
      const setores = this.#combinar(auditoria.areas ?? [], progressoPorArea.areas ?? []);
      this.#setor = setores.find((s) => String(s.id) === String(areaId));

      if (!this.#setor) throw new Error('SETOR_NAO_ENCONTRADO');

      if (todosSetoresConcluidos(setores)) {
        this.props.router.navegar(`/auditorias/${id}/setores/concluido`, { substituir: true });
        return;
      }

      const indiceProximo = indiceSetorAtual(setores);
      this.#proximoSetor = indiceProximo !== -1 ? setores[indiceProximo] : null;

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

  /** Mesma combinação de `SetoresPage.js`/`SetorDetalhePage.js`. */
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

    limpar(this.#corpo);
    this.#corpo.append(
      this.#renderConfirmacao(),
      this.#renderProximo(),
    );
  }

  #renderConfirmacao() {
    return el('section', { class: 'cartao setor-concluido__confirmacao' }, [
      icone('confirmar', { tamanho: 40, classe: 'setor-concluido__icone' }),
      el('h2', { class: 'cartao__titulo' }, 'Setor finalizado com sucesso!'),
      el('p', { class: 'sub' }, `${this.#setor.nome} concluído.`),
      el('div', { class: 'metricas' }, [
        el('div', { class: 'metrica' }, [
          el('span', { class: 'metrica__rotulo' }, 'SKUs contadas'),
          el('strong', { class: 'metrica__valor' }, String(this.#setor.skus_contados)),
        ]),
      ]),
    ]);
  }

  #renderProximo() {
    if (!this.#proximoSetor) {
      // Não deveria acontecer (todos concluídos já redireciona antes), mas
      // sequência parametrizável (`exigirSequencia`) pode um dia deixar todos
      // os setores restantes bloqueados por outro motivo — sem CTA quebrado.
      return el('section', { class: 'cartao' }, [
        el('p', { class: 'sub' }, 'Nenhum próximo setor liberado no momento.'),
      ]);
    }

    return el('section', { class: 'cartao' }, [
      el('p', { class: 'aviso aviso--ok' }, 'O próximo setor agora está liberado para contagem.'),
      el('div', { class: 'barra-acoes' }, [
        el('a', {
          class: 'btn btn--secundario',
          href: `/auditorias/${this.#auditoria.id}/setores`, 'data-rota': '',
        }, 'Ver próximos setores'),
        el('a', {
          class: 'btn btn--primario',
          href: `/auditorias/${this.#auditoria.id}/setores/${this.#proximoSetor.id}`, 'data-rota': '',
        }, ['Ir para próximo setor ', icone('avancar', { tamanho: 16 })]),
      ]),
    ]);
  }
}
