import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { campoSelecao } from '../../components/ui/campos.js';
import { barraFiltros } from '../../components/ui/filtros.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { el, limpar } from '../../utils/dom.js';
import desempenhoApi from '../../services/api/desempenhoApi.js';
import sessao from '../../services/sessao.js';
import { mensagemDoErro } from '../../services/erros.js';
import { renderEquipe } from './renderEquipe.js';

/**
 * Dashboard do Gestor — visão da PRÓPRIA equipe (Fase 9, seções 29, 30 e 31).
 *
 * Cada linha é o MESMO cálculo que "Meu Desempenho" faz para uma pessoa só
 * (`desempenhoService.agregarResumo`/`agregarQualidade`), só que rodado para
 * toda a equipe do escopo do gestor de uma vez — nunca uma segunda fórmula.
 * Os blocos de tabela/ranking moram em `renderEquipe.js`, compartilhados com
 * `EquipeOrganizacaoPage` (Diretoria/Admin navegando a equipe de OUTRO
 * gestor) — mesma leitura visual não importa quem está olhando.
 */

const PERIODOS = [
  { valor: 'hoje', rotulo: 'Hoje' },
  { valor: '7d', rotulo: 'Últimos 7 dias' },
  { valor: '30d', rotulo: 'Últimos 30 dias' },
  { valor: '90d', rotulo: 'Últimos 90 dias' },
  { valor: 'mes', rotulo: 'Este mês' },
  { valor: 'mes_anterior', rotulo: 'Mês anterior' },
  { valor: 'ano', rotulo: 'Este ano' },
];

export default class EquipeDesempenhoPage extends PaginaAutenticada {
  #corpo = null;
  #dados = null;
  #periodo = '30d';
  #barra = null;

  get titulo() {
    // Mesma tela para GESTOR_AUDITORIA/GESTOR_LOJA/ADMIN; só o rótulo do
    // Gestor de Auditoria muda para "Equipes" (pedido pontual de nomenclatura).
    return sessao.temPerfil('GESTOR_AUDITORIA') ? 'Equipes' : 'Desempenho da Equipe';
  }

  get subtitulo() {
    return 'Indicadores agregados dos auditores do seu escopo, com dados reais do sistema.';
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha' }, [
      el('div', { class: 'metricas metricas--principal', 'aria-hidden': 'true' },
        Array.from({ length: 4 }, () => el('div', { class: 'metrica' }, [
          blocoSkeleton({ altura: '.7rem', largura: '60%' }),
          blocoSkeleton({ altura: '1.5rem', largura: '50%' }),
        ]))),
      el('section', { class: 'cartao' }, [blocoSkeleton({ altura: '18rem' })]),
    ]);
    return this.#corpo;
  }

  async aoMontar() {
    await this.#carregar();
  }

  async #carregar() {
    try {
      this.#dados = await desempenhoApi.equipe.resumo({ periodo: this.#periodo });
      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(
        this.#renderFiltros(),
        el('section', { class: 'cartao' }, [
          el('p', { class: 'login__erro', role: 'alert' },
            mensagemDoErro(erro, 'Não foi possível carregar o desempenho da equipe.')),
          el('button', {
            class: 'btn btn--secundario btn--pequeno', type: 'button',
            onclick: () => this.#carregar(),
          }, 'Tentar novamente'),
        ]),
      );
    }
  }

  #renderFiltros() {
    const selectPeriodo = campoSelecao({
      rotulo: 'Período', nome: 'periodo', opcoes: PERIODOS, valor: this.#periodo,
    });
    selectPeriodo.input.addEventListener('change', () => {
      this.#periodo = selectPeriodo.input.value;
      this.#carregar();
      this.#barra.atualizar();
    });

    this.#barra = barraFiltros({
      campos: [selectPeriodo.elemento],
      estado: { periodo: this.#periodo === '30d' ? '' : this.#periodo },
      aoLimpar: () => {
        this.#periodo = '30d';
        selectPeriodo.definir('30d');
        this.#carregar();
        this.#barra.atualizar();
      },
    });
    return this.#barra.elemento;
  }

  #renderizar() {
    limpar(this.#corpo);
    this.#corpo.append(
      this.#renderFiltros(),
      ...renderEquipe(this.#dados, {
        aoClicarAuditor: (usuarioId) => this.props.router.navegar(`/desempenho/equipe/${usuarioId}`),
      }),
    );
  }
}
