import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { el, limpar } from '../../utils/dom.js';
import desempenhoApi from '../../services/api/desempenhoApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import { renderEquipe } from './renderEquipe.js';

const PERIODOS = [
  { valor: 'hoje', rotulo: 'Hoje' },
  { valor: '7d', rotulo: 'Últimos 7 dias' },
  { valor: '30d', rotulo: 'Últimos 30 dias' },
  { valor: '90d', rotulo: 'Últimos 90 dias' },
  { valor: 'mes', rotulo: 'Este mês' },
  { valor: 'mes_anterior', rotulo: 'Mês anterior' },
  { valor: 'ano', rotulo: 'Este ano' },
];

/**
 * Nível 3 da navegação organizacional (Diretoria/Admin): o ranking de UMA
 * equipe específica, de um gestor que não é quem está olhando. Reaproveita
 * `renderEquipe.js` inteiro — a MESMA leitura que `EquipeDesempenhoPage`
 * mostra ao próprio gestor, nunca uma segunda fórmula (o backend prova isso
 * com `assert.deepEqual` nos testes de integração).
 *
 * Clicar num auditor vai para a rota já existente
 * `/desempenho/equipe/:auditorId` (`PerfilAuditorPage`, inalterada) — a
 * Diretoria alcança porque também tem `desempenho.equipe_visualizar`
 * (ver `constants.js`), sem duplicar página nem cálculo.
 */
export default class EquipeOrganizacaoPage extends PaginaAutenticada {
  #corpo = null;
  #dados = null;
  #periodo = '30d';
  #nomeEquipe = null;

  // O backend já devolve o nome completo ("Equipe de Fulano").
  get titulo() {
    return this.#nomeEquipe ?? 'Equipe';
  }

  get subtitulo() {
    return 'Indicadores agregados dos auditores desta equipe, com dados reais do sistema.';
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha' }, [
      this.#renderBarra(),
      el('div', { class: 'metricas metricas--principal', 'aria-hidden': 'true' },
        Array.from({ length: 4 }, () => el('div', { class: 'metrica' }, [
          blocoSkeleton({ altura: '.7rem', largura: '60%' }),
          blocoSkeleton({ altura: '1.5rem', largura: '50%' }),
        ]))),
      el('section', { class: 'cartao' }, [blocoSkeleton({ altura: '18rem' })]),
    ]);
    return this.#corpo;
  }

  #renderVoltar() {
    return el('a', {
      class: 'btn btn--primario btn--pequeno', href: '/desempenho/organizacao', 'data-rota': '',
    }, '← Equipes');
  }

  async aoMontar() {
    const { gestorId } = this.props.params;
    try {
      const { equipes } = await desempenhoApi.organizacao.equipesDoGestor(gestorId);
      const { tipo, equipeId } = this.props.params;
      const equipe = equipes.find((e) => e.tipo === tipo && String(e.id) === String(equipeId));
      this.#nomeEquipe = equipe?.nome ?? null;
      this.#atualizarCabecalho();
    } catch {
      // Sem nome bonito, mas o resumo abaixo ainda carrega normalmente —
      // não é motivo para impedir a tela.
    }
    await this.#carregar();
  }

  async #carregar() {
    const { gestorId, tipo, equipeId } = this.props.params;
    try {
      this.#dados = await desempenhoApi.organizacao.resumoDaEquipe(gestorId, tipo, equipeId, { periodo: this.#periodo });
      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(
        this.#renderBarra(),
        el('section', { class: 'cartao' }, [
          el('p', { class: 'login__erro', role: 'alert' },
            mensagemDoErro(erro, 'Não foi possível carregar o desempenho desta equipe.')),
          el('button', {
            class: 'btn btn--secundario btn--pequeno', type: 'button',
            onclick: () => this.#carregar(),
          }, 'Tentar novamente'),
        ]),
      );
    }
  }

  /** Uma barra só: voltar no canto esquerdo e o período logo ao lado. */
  #renderBarra() {
    const periodo = el('select', {
      class: 'campo equipe-barra__periodo', 'aria-label': 'Período',
      onchange: (evento) => {
        this.#periodo = evento.target.value;
        this.#carregar();
      },
    }, PERIODOS.map((p) => el('option', { value: p.valor, selected: p.valor === this.#periodo }, p.rotulo)));

    return el('div', { class: 'equipe-barra' }, [this.#renderVoltar(), periodo]);
  }

  #renderizar() {
    limpar(this.#corpo);
    this.#corpo.append(
      this.#renderBarra(),
      ...renderEquipe(this.#dados, {
        aoClicarAuditor: (usuarioId) => this.props.router.navegar(`/desempenho/equipe/${usuarioId}`),
      }),
    );
  }

  /** Título só fica pronto depois do fetch — mesmo padrão de `PerfilAuditorPage`. */
  #atualizarCabecalho() {
    const titulo = this.elemento?.querySelector('.pagina-titulo');
    if (titulo) titulo.textContent = this.titulo;
  }
}
