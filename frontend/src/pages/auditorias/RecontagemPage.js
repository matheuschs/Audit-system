import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { el, limpar } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import { estadoVazio, estadoErro, estadoCarregando } from '../../components/ui/Estados.js';
import toast from '../../components/ui/Toast.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import contagemApi from '../../services/api/contagemApi.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * Recontagem — o que recontar nos MEUS setores.
 *
 * Até aqui, quem recontava via só "0 de N SKUs" e tinha de adivinhar quais
 * produtos eram. A lista (`GET /contagem/recontagem`) traz só nome e código do
 * produto, por setor, e só dos setores do auditor — nada de saldo, nem do que
 * ele contou antes, nem por que o item voltou (RN-17: a recontagem é cega
 * igual à primeira). O único andamento mostrado é "já bipado nesta rodada".
 */
export default class RecontagemPage extends PaginaAutenticada {
  #corpo = null;
  #dados = null;

  get titulo() { return 'Recontagem'; }

  get subtitulo() {
    const n = this.#dados?.contagem?.numero;
    return n ? `${n}ª contagem` : null;
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha rc' }, estadoCarregando({ linhas: 4, altura: '3rem' }));
    return this.#corpo;
  }

  async aoMontar() {
    await this.#carregar();
  }

  async #carregar() {
    try {
      this.#dados = await contagemApi.listaRecontagem(this.props.params.id);
      const sub = this.elemento?.querySelector('.pagina-sub');
      if (sub) { sub.textContent = this.subtitulo ?? ''; sub.hidden = !this.subtitulo; }
      this.#desenhar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(estadoErro({
        mensagem: mensagemDoErro(erro, 'Não foi possível carregar a recontagem.'),
        aoTentarDeNovo: () => this.#carregar(),
      }));
    }
  }

  #desenhar() {
    limpar(this.#corpo);
    const { setores } = this.#dados;

    const voltar = el('a', { class: 'btn btn--primario sa-voltar', href: '/minhas-auditorias', 'data-rota': '' }, [
      icone('voltar', { tamanho: 16 }), 'Minhas auditorias',
    ]);

    if (!setores.length) {
      this.#corpo.append(voltar, estadoVazio({
        titulo: 'Nada a recontar nos seus setores',
        mensagem: 'Quando o gestor pedir uma recontagem de produtos dos seus setores, a lista aparece aqui.',
      }));
      return;
    }

    const total = setores.reduce((s, x) => s + x.total, 0);
    this.#corpo.append(
      voltar,
      el('section', { class: 'rc-aviso', role: 'status' }, [
        icone('notificacao', { tamanho: 20 }),
        el('div', {}, [
          el('strong', {}, `Recontar ${total} ${total === 1 ? 'produto' : 'produtos'}`),
          el('span', {}, 'Só produtos dos setores que são seus. Conte de novo do zero, sem olhar a contagem anterior.'),
        ]),
      ]),
      ...setores.map((s, i) => this.#setor(s, i === 0)),
    );
  }

  /** `principal`: só UM botão teal por tela (regra da marca); os outros setores em azul. */
  #setor(setor, principal) {
    const terminado = setor.minha_parte === 'CONCLUIDA';
    return el('section', { class: 'rc-setor' }, [
      el('h2', { class: 'rc-setor__titulo' },
        `${setor.nome} · ${setor.contados} de ${setor.total} ${setor.total === 1 ? 'produto' : 'produtos'}`),
      el('ul', { class: 'rc-lista' }, setor.itens.map((i) => el('li', {
        class: `rc-item${i.contado ? ' rc-item--contado' : ''}`,
      }, [
        el('div', { class: 'rc-item__texto' }, [
          el('strong', {}, i.descricao),
          el('span', { class: 'sub' }, `Código ${i.codigo}`),
        ]),
        i.contado ? el('span', { class: 'rc-item__ok', title: 'Já bipado nesta rodada' }, icone('confirmar', { tamanho: 18 })) : null,
      ]))),
      terminado
        ? el('p', { class: 'sub' }, 'Você já terminou este setor.')
        : el('button', {
          class: `btn ${principal ? 'btn--destaque' : 'btn--primario'} btn--bloco sf-confirmar`, type: 'button',
          onclick: (e) => this.#recontar(setor, e.currentTarget),
        }, [`Recontar em ${setor.nome}`, icone('avancar', { tamanho: 18 })]),
    ]);
  }

  async #recontar(setor, botao) {
    botao.disabled = true;
    try {
      if (setor.minha_parte === 'PENDENTE') await auditorias.iniciarArea(this.props.params.id, setor.id);
      this.props.router.navegar(`/auditorias/${this.props.params.id}/contagem/${setor.id}`);
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível começar este setor.'));
      botao.disabled = false;
    }
  }
}
