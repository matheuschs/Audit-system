import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { el, limpar } from '../../utils/dom.js';
import toast from '../../components/ui/Toast.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import { listaReordenavel } from '../../components/ui/ListaReordenavel.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * S02 — Organizar/reordenar setores.
 *
 * Composição validada como mockup em `/mockups/auditorias/setores/reordenar`
 * (aprovada antes desta implementação, incluindo o lápis de renomear, pedido
 * à parte do desenho original da S02).
 *
 * Guarda de acesso: `auditoria.editar` (não `auditoria.contar`) — reordenar/
 * renomear setor é configuração, igual a "Adicionar área" em
 * `AuditoriaDetalhePage.js`. O backend valida de novo (`AREAS_NAO_EDITAVEIS`)
 * que a auditoria ainda está em RASCUNHO/AGENDADA/PREPARANDO; antes disso
 * nenhuma área tem status diferente de PENDENTE, então não existe ainda o
 * caso "setor em contagem/concluído fica fixo" — fica para quando a S02
 * precisar valer também depois do início da contagem.
 */
export default class SetoresReordenarPage extends PaginaAutenticada {
  #auditoria = null;
  #areas = [];
  #corpo = null;
  #salvando = false;

  get titulo() { return 'Organizar setores'; }

  get subtitulo() {
    if (!this.#auditoria) return null;
    return `${this.#auditoria.numero} — ${this.#auditoria.loja.nome_loja}`;
  }

  get acoes() {
    return [
      el('a', {
        class: 'btn btn--secundario',
        href: `/auditorias/${this.props.params.id}/setores`, 'data-rota': '',
      }, 'Cancelar'),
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
      const id = this.props.params.id;
      this.#auditoria = await auditorias.obter(id);
      this.#areas = [...(this.#auditoria.areas ?? [])].sort((a, b) => a.ordem - b.ordem);
      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(
        el('p', { class: 'login__erro' }, mensagemDoErro(erro, 'Não foi possível carregar os setores.')),
      );
    }
  }

  #renderizar() {
    const sub = this.elemento?.querySelector('.pagina-sub');
    if (sub) { sub.textContent = this.subtitulo ?? ''; sub.hidden = !this.subtitulo; }

    let ordemAtual = this.#areas.map((a) => a.id);

    const lista = listaReordenavel({
      itens: this.#areas.map((a) => ({ id: a.id, rotulo: a.nome })),
      aoReordenar: (novaOrdem) => { ordemAtual = novaOrdem; },
      aoRenomear: (id, novoRotulo) => this.#renomear(id, novoRotulo),
    });

    limpar(this.#corpo);
    this.#corpo.append(
      el('section', { class: 'cartao' }, [
        el('h2', { class: 'cartao__titulo' }, 'Organizar setores'),
        el('p', { class: 'sub' }, 'Defina a ordem em que os setores serão contados.'),
      ]),
      el('section', { class: 'cartao' }, [lista]),
      el('div', { class: 'barra-acoes' }, [
        el('button', {
          class: 'btn btn--primario', type: 'button',
          onclick: (e) => this.#salvarOrdem(e.currentTarget, ordemAtual),
        }, 'Salvar ordem'),
        el('a', {
          class: 'btn btn--secundario',
          href: `/auditorias/${this.#auditoria.id}/setores`, 'data-rota': '',
        }, 'Cancelar'),
      ]),
    );
  }

  async #salvarOrdem(botao, ordemAtual) {
    if (this.#salvando) return;
    this.#salvando = true;
    botao.disabled = true;
    try {
      await auditorias.reordenarAreas(this.#auditoria.id, ordemAtual);
      toast.sucesso('Ordem salva.');
      this.props.router.navegar(`/auditorias/${this.#auditoria.id}/setores`);
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível salvar a ordem.'));
    } finally {
      this.#salvando = false;
      botao.disabled = false;
    }
  }

  async #renomear(areaId, novoNome) {
    try {
      const areasAtualizadas = await auditorias.renomearArea(this.#auditoria.id, areaId, novoNome);
      this.#areas = [...areasAtualizadas.data].sort((a, b) => a.ordem - b.ordem);
      toast.sucesso('Nome atualizado.');
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível renomear o setor.'));
      this.#renderizar();
    }
  }
}
