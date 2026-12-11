import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { el, limpar } from '../../utils/dom.js';
import desempenhoApi from '../../services/api/desempenhoApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import { renderListaEquipes } from './renderOrganizacao.js';

/**
 * Nível 2 da navegação organizacional (Diretoria/Admin): as equipes
 * (regional ou loja) de UM gestor específico. "Equipe" aqui é o vínculo
 * REGIONAL/LOJA que o próprio gestor tem em `usuarios_perfis` — não existe
 * uma tabela de equipe no sistema (ver `organizacaoService.js`).
 */
export default class OrganizacaoEquipesPage extends PaginaAutenticada {
  #corpo = null;
  #gestorNome = null;

  get titulo() {
    return this.#gestorNome ? `Equipes de ${this.#gestorNome}` : 'Equipes do gestor';
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha' }, [
      el('a', { class: 'btn btn--secundario btn--pequeno', href: '/desempenho/organizacao', 'data-rota': '' },
        '← Gestores'),
      el('section', { class: 'cartao' }, [blocoSkeleton({ altura: '14rem' })]),
    ]);
    return this.#corpo;
  }

  async aoMontar() {
    const { gestorId } = this.props.params;
    try {
      const { gestor, equipes } = await desempenhoApi.organizacao.equipesDoGestor(gestorId);
      this.#gestorNome = gestor.nome;
      this.#atualizarCabecalho();
      limpar(this.#corpo);
      this.#corpo.append(
        el('a', { class: 'btn btn--secundario btn--pequeno', href: '/desempenho/organizacao', 'data-rota': '' },
          '← Gestores'),
        renderListaEquipes(equipes, {
          aoClicar: (equipe) => this.props.router.navegar(
            `/desempenho/organizacao/${gestorId}/${equipe.tipo}/${equipe.id}`,
          ),
        }),
      );
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(
        el('a', { class: 'btn btn--secundario btn--pequeno', href: '/desempenho/organizacao', 'data-rota': '' },
          '← Gestores'),
        el('section', { class: 'cartao' }, [
          el('p', { class: 'login__erro', role: 'alert' },
            mensagemDoErro(erro, 'Não foi possível carregar as equipes deste gestor.')),
        ]),
      );
    }
  }

  /** Título só fica pronto depois do fetch — mesmo padrão de `PerfilAuditorPage`. */
  #atualizarCabecalho() {
    const titulo = this.elemento?.querySelector('.pagina-titulo');
    if (titulo) titulo.textContent = this.titulo;
  }
}
