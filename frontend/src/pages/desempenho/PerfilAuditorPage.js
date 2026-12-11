import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { campoArea, campoSelecao, campoTexto, aplicarErrosDaApi } from '../../components/ui/campos.js';
import { abrirModal } from '../../components/ui/Modal.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { el, limpar } from '../../utils/dom.js';
import desempenhoApi from '../../services/api/desempenhoApi.js';
import toast from '../../components/ui/Toast.js';
import { ErroHttp } from '../../services/http.js';
import { mensagemDoErro } from '../../services/erros.js';
import sessao from '../../services/sessao.js';
import {
  renderComplexidade, renderEtapas, renderEvolucao, renderFeedback, renderInsights,
  renderMetas, renderPendentes, renderResumo, renderSemDados,
} from './render.js';

/**
 * Perfil de desempenho de UM auditor, visto pelo Gestor (Fase 9, seção 32).
 *
 * Mesmos blocos de "Meu Desempenho" (`render.js`) — o gestor vê exatamente o
 * que o auditor veria de si mesmo — mais duas ações que só fazem sentido
 * aqui: definir uma meta e registrar um feedback para esta pessoa. Nenhuma
 * das duas existe em "Meu Desempenho": o auditor não define a própria meta
 * nem registra o próprio feedback (RN implícita das permissões
 * `desempenho.meta_gerenciar`/`desempenho.feedback_registrar`, que o perfil
 * AUDITOR não tem).
 *
 * O acesso em si (RN-35 — só auditores do escopo do gestor) é decidido no
 * backend (`equipeService.garantirAuditorNoEscopo`); esta página não
 * reimplementa a checagem, só reage a um 404 como qualquer outro.
 */

const METRICAS_META = [
  { valor: 'AUDITORIAS_CONCLUIDAS', rotulo: 'Auditorias concluídas' },
  { valor: 'QUALIDADE', rotulo: 'Qualidade' },
  { valor: 'AUDITORIAS_NO_PRAZO_PCT', rotulo: 'Auditorias sem atraso (%)' },
  { valor: 'EVIDENCIAS_APROVACAO_PCT', rotulo: 'Aprovação de evidências (%)' },
];

const PERIODOS_META = [
  { valor: 'MENSAL', rotulo: 'Mensal' },
  { valor: 'TRIMESTRAL', rotulo: 'Trimestral' },
  { valor: 'ANUAL', rotulo: 'Anual' },
];

const TIPOS_FEEDBACK = [
  { valor: 'GERAL', rotulo: 'Geral' },
  { valor: 'QUALIDADE', rotulo: 'Qualidade' },
  { valor: 'PRODUTIVIDADE', rotulo: 'Produtividade' },
  { valor: 'PRAZO', rotulo: 'Prazo' },
  { valor: 'RECONHECIMENTO', rotulo: 'Reconhecimento' },
];

export default class PerfilAuditorPage extends PaginaAutenticada {
  #corpo = null;
  #dados = null;

  get titulo() {
    return this.#dados ? this.#dados.usuario_nome : 'Perfil do auditor';
  }

  get subtitulo() {
    return 'Desempenho nos últimos 30 dias, com dados reais do sistema.';
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha' }, [
      el('div', { class: 'metricas metricas--principal', 'aria-hidden': 'true' },
        Array.from({ length: 4 }, () => el('div', { class: 'metrica' }, [
          blocoSkeleton({ altura: '.7rem', largura: '60%' }),
          blocoSkeleton({ altura: '1.5rem', largura: '50%' }),
        ]))),
      el('section', { class: 'cartao' }, [blocoSkeleton({ altura: '14rem' })]),
    ]);
    return this.#corpo;
  }

  async aoMontar() {
    await this.#carregar();
  }

  async #carregar() {
    try {
      this.#dados = await desempenhoApi.equipe.doAuditor(this.props.params.auditorId, { periodo: '30d' });
      this.#atualizarCabecalho();
      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(
        el('section', { class: 'cartao' }, [
          el('p', { class: 'login__erro', role: 'alert' },
            mensagemDoErro(erro, 'Não foi possível carregar o perfil deste auditor.')),
        ]),
      );
    }
  }

  /** Título só fica pronto depois do fetch — mesmo padrão de `EvolucaoLojaPage`. */
  #atualizarCabecalho() {
    const titulo = this.elemento?.querySelector('.pagina-titulo');
    if (titulo) titulo.textContent = this.titulo;
  }

  #renderizar() {
    limpar(this.#corpo);
    const { resumo } = this.#dados;

    if (resumo.auditorias.total === 0) {
      this.#corpo.append(renderSemDados({ pessoal: false }));
      return;
    }

    this.#corpo.append(
      renderResumo(this.#dados, { pessoal: false }),
      renderEtapas(this.#dados),
      renderComplexidade(this.#dados),
      renderEvolucao(this.#dados),
      renderInsights(this.#dados, { titulo: 'Insights da performance' }),
      renderMetas(this.#dados, {
        titulo: 'Metas',
        acoes: sessao.pode('desempenho.meta_gerenciar')
          ? el('button', {
            class: 'btn btn--secundario btn--pequeno', type: 'button',
            onclick: () => this.#abrirModalMeta(),
          }, 'Definir meta')
          : null,
      }),
      renderFeedback(this.#dados, {
        titulo: 'Feedback registrado',
        acoes: sessao.pode('desempenho.feedback_registrar')
          ? el('button', {
            class: 'btn btn--secundario btn--pequeno', type: 'button',
            onclick: () => this.#abrirModalFeedback(),
          }, 'Registrar feedback')
          : null,
      }),
      renderPendentes(this.#dados),
    );
  }

  // --- ações do gestor ---------------------------------------------------------

  #abrirModalMeta() {
    const campos = {
      metrica: campoSelecao({ rotulo: 'Métrica', nome: 'metrica', opcoes: METRICAS_META, obrigatorio: true }),
      alvo: campoTexto({
        rotulo: 'Alvo', nome: 'alvo', tipo: 'number', obrigatorio: true,
        dica: 'Mesma unidade da métrica: contagem, ou pontos percentuais/score.',
      }),
      periodo: campoSelecao({
        rotulo: 'Período', nome: 'periodo', opcoes: PERIODOS_META, valor: 'MENSAL', obrigatorio: true,
      }),
      observacao: campoTexto({ rotulo: 'Observação (opcional)', nome: 'observacao' }),
    };
    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });

    abrirModal({
      titulo: `Definir meta — ${this.#dados.usuario_nome}`,
      largura: '32rem',
      conteudo: el('div', { class: 'formulario' }, [
        alerta,
        el('div', { class: 'formulario__grade' }, Object.values(campos).map((c) => c.elemento)),
      ]),
      acoes: [
        { rotulo: 'Cancelar' },
        {
          rotulo: 'Salvar meta',
          classe: 'btn--primario',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            const dados = {
              usuario_id: this.props.params.auditorId,
              metrica: campos.metrica.valor(),
              alvo: campos.alvo.valor(),
              periodo: campos.periodo.valor(),
            };
            if (campos.observacao.valor()) dados.observacao = campos.observacao.valor();

            try {
              await desempenhoApi.metas.definir(dados);
              toast.sucesso('Meta definida.');
              fechar();
              this.#carregar();
            } catch (erro) {
              const casou = erro instanceof ErroHttp && aplicarErrosDaApi(erro, campos);
              if (!casou) {
                alerta.textContent = mensagemDoErro(erro, 'Não foi possível salvar a meta.');
                alerta.hidden = false;
              }
            }
          },
        },
      ],
    });
  }

  #abrirModalFeedback() {
    const campos = {
      tipo: campoSelecao({ rotulo: 'Tipo', nome: 'tipo', opcoes: TIPOS_FEEDBACK, valor: 'GERAL', obrigatorio: true }),
      conteudo: campoArea({
        rotulo: 'Feedback', nome: 'conteudo', linhas: 4, obrigatorio: true,
        dica: 'Mínimo de 10 caracteres. A pessoa verá isto na própria tela de desempenho.',
      }),
    };
    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });

    abrirModal({
      titulo: `Registrar feedback — ${this.#dados.usuario_nome}`,
      largura: '32rem',
      conteudo: el('div', { class: 'formulario' }, [
        alerta,
        el('div', { class: 'formulario__grade' }, Object.values(campos).map((c) => c.elemento)),
      ]),
      acoes: [
        { rotulo: 'Cancelar' },
        {
          rotulo: 'Registrar',
          classe: 'btn--primario',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            try {
              await desempenhoApi.feedback.registrar({
                auditor_id: this.props.params.auditorId,
                tipo: campos.tipo.valor(),
                conteudo: campos.conteudo.valor(),
              });
              toast.sucesso('Feedback registrado.');
              fechar();
              this.#carregar();
            } catch (erro) {
              const casou = erro instanceof ErroHttp && aplicarErrosDaApi(erro, campos);
              if (!casou) {
                alerta.textContent = mensagemDoErro(erro, 'Não foi possível registrar o feedback.');
                alerta.hidden = false;
              }
            }
          },
        },
      ],
    });
  }
}
