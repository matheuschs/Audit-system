import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { abrirModal, confirmar } from '../../components/ui/Modal.js';
import { campoArea } from '../../components/ui/campos.js';
import { el, limpar } from '../../utils/dom.js';
import { dataHora, rotuloStatus } from '../../utils/format.js';
import { icone } from '../../components/ui/icones.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import {
  encerramento,
  reaberturas as reaberturasApi,
} from '../../services/api/tratativaApi.js';
import { resultado as resultadoApi } from '../../services/api/resultadoApi.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import { mensagemDoErro } from '../../services/erros.js';
import { detalheSelosStatus } from './detalheTrilha.js';
import { checklistEncerramento } from '../../components/encerramento/ChecklistEncerramento.js';
import { resumoFinanceiroAuditoria } from '../../components/encerramento/ResumoFinanceiroAuditoria.js';

/**
 * Encerramento da auditoria.
 *
 * Desde 18/11/2026 não há justificativa da loja nem aprovação: encerrada a
 * contagem/recontagem, o Auditor ou o Gestor de Auditoria clica em "Finalizar
 * auditoria" e o resultado é congelado. A página mostra o que falta (checklist),
 * o resumo do resultado, o texto opcional de contexto e o botão; depois de
 * FINALIZADA, a planilha de lançamento e a reabertura.
 */

/** Status de onde a auditoria pode ser finalizada (o mesmo do servidor). */
const FINALIZAVEIS = ['CONTAGEM_FINALIZADA', 'EM_ANALISE'];

export default class EncerramentoPage extends PaginaAutenticada {
  #auditoria = null;
  #pendencias = null;
  #reaberturas = null;
  #indicadores = null;
  #resumoDivergencias = null;
  #campoJustificativa = null;
  #corpo = null;

  get titulo() {
    return this.#auditoria ? `Encerramento · ${this.#auditoria.numero}` : 'Encerramento';
  }

  get subtitulo() {
    if (!this.#auditoria) return null;
    const { loja } = this.#auditoria;
    return `${loja.codigo_loja} — ${loja.nome_loja}`;
  }

  get acoes() {
    return [
      el('a', {
        class: 'btn btn--primario',
        href: `/auditorias/${this.props.params.id}`,
        'data-rota': '',
      }, 'Voltar à auditoria'),
    ];
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha' }, el('p', { class: 'texto-suave' }, 'Carregando…'));
    return el('div', { class: 'trat-pagina fa-pagina' }, [this.#corpo]);
  }

  async aoMontar() {
    await this.#carregar();
  }

  async #carregar() {
    try {
      this.#auditoria = await auditorias.obter(this.props.params.id);
      const id = this.#auditoria.id;
      const comResultado = [...FINALIZAVEIS, 'FINALIZADA'].includes(this.#auditoria.status)
        && Boolean(this.#auditoria.snapshot_id ?? this.#auditoria.snapshot);

      // As chamadas são independentes; nenhuma derruba a página inteira se
      // falhar sozinha (ex.: usuário sem `relatorio.visualizar` ainda assim
      // vê o checklist, mas não o resumo financeiro).
      const [pendencias, infoReaberturas, indicadores, resumoDivergencias] = await Promise.all([
        auditorias.pendencias(id).catch(() => null),
        this.#auditoria.status === 'FINALIZADA'
          ? reaberturasApi.listar(id).catch(() => ({ data: [] }))
          : Promise.resolve(null),
        comResultado ? resultadoApi.indicadores(id).catch(() => null) : Promise.resolve(null),
        comResultado ? resultadoApi.resumo(id).catch(() => null) : Promise.resolve(null),
      ]);

      this.#pendencias = pendencias;
      this.#reaberturas = infoReaberturas;
      this.#indicadores = indicadores;
      this.#resumoDivergencias = resumoDivergencias;

      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(
        el('p', { class: 'login__erro' }, mensagemDoErro(erro, 'Não foi possível carregar a auditoria.')),
      );
    }
  }

  #renderizar() {
    const a = this.#auditoria;
    limpar(this.#corpo);
    this.#campoJustificativa = null;

    const titulo = this.elemento?.querySelector('.pagina-titulo');
    if (titulo) titulo.textContent = this.titulo;
    const sub = this.elemento?.querySelector('.pagina-sub');
    if (sub) { sub.textContent = this.subtitulo ?? ''; sub.hidden = !this.subtitulo; }

    const acoes = this.elemento?.querySelector('.pagina-acoes');
    if (acoes) {
      acoes.querySelector('[data-lancamento]')?.remove();
      const botaoLancamento = this.#botaoLancamento(a);
      if (botaoLancamento) acoes.prepend(botaoLancamento);
    }

    const partes = [
      this.#renderCabecalho(a),
      checklistEncerramento({
        auditoriaId: a.id,
        pendencias: this.#pendencias,
        aoNavegar: (rota) => this.props.router.navegar(rota),
      }),
    ];

    if (this.#indicadores && this.#resumoDivergencias) {
      partes.push(resumoFinanceiroAuditoria({
        indicadores: this.#indicadores, resumoDivergencias: this.#resumoDivergencias,
      }));
      partes.push(this.#renderDivergenciasPorSetor());
    }

    // O texto de contexto vem ANTES do botão que o usa.
    if (FINALIZAVEIS.includes(a.status) || a.justificativa_encerramento) {
      partes.push(this.#renderJustificativaEncerramento(a));
    }
    partes.push(this.#renderFinalizar(a));
    partes.push(this.#renderReabertura(a));

    this.#corpo.append(...partes.filter(Boolean));
  }

  #renderCabecalho(a) {
    return el('section', { class: 'cartao' }, [
      el('div', { class: 'enc-checklist__cabecalho' }, [
        el('div', {}, [
          el('h2', { class: 'cartao__titulo', style: { margin: '0' } }, a.numero),
          el('p', { class: 'sub' }, `${a.loja.nome_loja} (${a.loja.estado ?? '—'}) · ${a.data_prevista}`),
        ]),
        detalheSelosStatus(a),
      ]),
    ]);
  }

  /**
   * Onde as divergências se concentram, por setor.
   *
   * Esta tela não tem lista de item nenhum — só contadores —, então o encaixe
   * honesto do "procure no setor X" é um agregado: antes de encerrar, quem
   * finaliza vê que 12 das divergências caíram na Perfumaria e 4 no Estoque, e
   * decide se ainda vale uma recontagem. O item a item fica em Divergências.
   *
   * Uma SKU bipada em dois setores conta nos dois: a pergunta é onde ela pode
   * estar, não de quem é a culpa.
   */
  #renderDivergenciasPorSetor() {
    const linhas = this.#resumoDivergencias?.por_setor ?? [];
    if (!linhas.length) return null;

    const maior = Math.max(...linhas.map((l) => l.skus_divergentes));

    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Onde estão as divergências'),
      el('p', { class: 'sub' },
        'Setores em que as SKUs divergentes foram bipadas — por onde começar a reconferência.'),
      el('ul', { class: 'lista-simples', role: 'list' }, linhas.map((l) => el('li', {
        class: 'setor-divergencia',
      }, [
        el('span', { class: 'setor-divergencia__nome' }, l.nome),
        el('span', {
          class: 'setor-divergencia__barra',
          role: 'img',
          'aria-label': `${l.skus_divergentes} SKU(s) com divergência em ${l.nome}`,
        }, el('span', {
          class: 'setor-divergencia__preenchimento',
          style: { width: `${Math.round((l.skus_divergentes / maior) * 100)}%` },
        })),
        el('strong', { class: 'setor-divergencia__valor' }, String(l.skus_divergentes)),
      ]))),
    ]);
  }

  // --- finalizar -------------------------------------------------------------

  /** "Finalizar auditoria": um botão só, sem justificativa da loja nem aprovação. */
  #renderFinalizar(a) {
    if (!FINALIZAVEIS.includes(a.status) || !sessao.pode('auditoria.finalizar')) return null;

    const pendencias = this.#pendencias?.pendencias ?? [];
    const pode = pendencias.length === 0;

    const botao = this.#botao('Finalizar auditoria', pode ? 'btn--destaque' : 'btn--secundario', async () => {
      const ok = await confirmar({
        titulo: `Finalizar ${a.numero}?`,
        mensagem: 'O resultado da contagem fica congelado e a auditoria é encerrada. '
          + 'Depois disso, só a reabertura (restrita) permite alterar algo.',
        rotuloConfirmar: 'Finalizar auditoria',
      });
      if (!ok) return;
      await encerramento.finalizar(a.id, this.#campoJustificativa?.valor() || undefined);
      toast.sucesso('Auditoria finalizada.');
      await this.#carregar();
    }, {
      disabled: !pode,
      title: pode ? null : `Resolva antes: ${pendencias.map((p) => p.mensagem).join(' ')}`,
    });

    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Finalizar'),
      el('p', { class: 'sub' }, pode
        ? 'Contagem e recontagem concluídas. Ao finalizar, o resultado é congelado.'
        : 'Resolva os itens do checklist acima para poder finalizar.'),
      el('div', { class: 'barra-acoes' }, [botao]),
    ]);
  }

  /**
   * Texto de contexto do encerramento. Editável enquanto a auditoria pode ser
   * finalizada; somente leitura depois, porque vai junto do "Finalizar" e fica
   * gravado no histórico.
   */
  #renderJustificativaEncerramento(a) {
    const editavel = FINALIZAVEIS.includes(a.status) && sessao.pode('auditoria.finalizar');
    const somenteLeitura = !editavel;

    const campo = campoArea({
      rotulo: 'Descreva o contexto do encerramento, se relevante.', nome: 'justificativa_encerramento', linhas: 3,
      valor: a.justificativa_encerramento ?? '',
      dica: somenteLeitura ? null : 'Opcional. Fica registrada no histórico ao finalizar.',
    });
    campo.input.readOnly = somenteLeitura;
    if (editavel) this.#campoJustificativa = campo;

    const contador = el('span', { class: 'trat-contador mono', hidden: somenteLeitura },
      `${(a.justificativa_encerramento ?? '').length} caracteres`);
    campo.input.addEventListener('input', () => {
      contador.textContent = `${campo.input.value.length} caracteres`;
    });

    return el('section', { class: 'cartao' }, [
      el('div', { class: 'trat-rotulo-linha' }, [
        el('h2', { class: 'cartao__titulo', style: { margin: '0' } }, 'Contexto do encerramento'),
        contador,
      ]),
      campo.elemento,
    ]);
  }

  // --- planilha de lançamento ---------------------------------------------------

  /**
   * Único arquivo oferecido aqui: a planilha de lançamento (CSV loja;SKU;quantidade
   * final) que alimenta o ERP externo. Fica em destaque no cabeçalho da página,
   * só depois de FINALIZADA. Os relatórios PDF/XLSX/CSV e o zip de evidências
   * saíram desta tela a pedido do usuário (19/11/2026).
   */
  #botaoLancamento(a) {
    if (a.status !== 'FINALIZADA') return null;
    const podeExportar = sessao.pode('relatorio.exportar');
    return el('button', {
      class: 'btn btn--destaque btn--exportar',
      type: 'button',
      dataset: { lancamento: '' },
      disabled: !podeExportar,
      title: podeExportar
        ? 'CSV com loja, SKU e quantidade final, no formato que o ERP externo importa.'
        : 'Seu perfil não tem permissão para exportar.',
      onclick: async (evento) => {
        const botao = evento.currentTarget;
        botao.disabled = true;
        try {
          await auditorias.baixarLancamento(a.id, a.numero);
          toast.sucesso('Planilha de lançamento exportada.');
        } catch (erro) {
          toast.erro(mensagemDoErro(erro, 'Não foi possível exportar a planilha de lançamento.'));
        } finally {
          botao.disabled = !podeExportar;
        }
      },
    }, [icone('baixar', { tamanho: 18 }), ' Planilha de lançamento (CSV)']);
  }

  // --- reabertura --------------------------------------------------------------

  #renderReabertura(a) {
    if (a.status !== 'FINALIZADA') return null;

    const linhas = this.#reaberturas?.data ?? [];

    const secao = el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Reabertura'),
      el('p', { class: 'aviso aviso--ok' },
        'O resultado desta auditoria está congelado como prova de auditoria — indicadores e itens '
        + 'não podem mais ser alterados.'),
      linhas.length
        ? el('ol', { class: 'trat-timeline' }, linhas.map((r) => el('li', {
            class: 'trat-timeline__item', dataset: { tom: 'atencao' },
          }, [
            el('span', { class: 'trat-timeline__marco', 'aria-hidden': 'true' }),
            el('div', { class: 'trat-timeline__corpo' }, [
              el('p', { class: 'trat-timeline__titulo' }, [
                el('strong', {}, `Reaberta de ${rotuloStatus(r.status_anterior)}`),
                ` · ${r.autorizado_por?.nome ?? '—'}`,
              ]),
              el('p', { class: 'trat-timeline__quando mono' },
                dataHora(r.created_at)
                  + (r.reencerrada_em ? ` · reencerrada em ${dataHora(r.reencerrada_em)}` : '')),
              el('p', { class: 'trat-timeline__detalhe' }, r.motivo),
            ]),
          ])))
        : el('p', { class: 'texto-suave' }, 'Esta auditoria nunca foi reaberta.'),
    ]);

    if (sessao.pode('auditoria.reabrir')) {
      secao.append(
        el('button', {
          class: 'btn btn--perigo cartao__nota', type: 'button',
          onclick: () => this.#abrirReabertura(a),
        }, 'Reabrir auditoria'),
      );
    }

    return secao;
  }

  #abrirReabertura(a) {
    const motivo = campoArea({
      rotulo: 'Motivo da reabertura', nome: 'motivo', linhas: 4, obrigatorio: true,
      dica: 'Mínimo de 20 caracteres. Fica registrado permanentemente no histórico.',
    });

    abrirModal({
      titulo: `Reabrir ${a.numero}`,
      conteudo: el('div', { class: 'formulario' }, [
        el('p', { class: 'aviso aviso--erro' },
          'Reabrir NÃO apaga nem edita o histórico já registrado: ele continua íntegro e consultável. '
          + 'A reabertura arquiva uma cópia congelada do resultado atual em um novo registro de '
          + 'reabertura e volta o status para "Em análise". '
          + 'É uma ação sensível — normalmente restrita a quem administra o sistema.'),
        motivo.elemento,
      ]),
      acoes: [
        { rotulo: 'Cancelar' },
        {
          rotulo: 'Reabrir auditoria',
          classe: 'btn--perigo',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            if (motivo.valor().length < 20) {
              motivo.definirErro('Descreva o motivo com pelo menos 20 caracteres.');
              return;
            }
            try {
              await reaberturasApi.reabrir(a.id, motivo.valor());
              toast.sucesso('Auditoria reaberta. Ela está em análise novamente.');
              fechar();
              await this.#carregar();
            } catch (erro) {
              motivo.definirErro(mensagemDoErro(erro, 'Não foi possível reabrir.'));
            }
          },
        },
      ],
    });
  }

  // --- utilitário ----------------------------------------------------------

  #botao(rotulo, classe, acao, { disabled = false, title = null } = {}) {
    return el('button', {
      class: `btn ${classe}`,
      type: 'button',
      disabled,
      title,
      onclick: async (evento) => {
        const botao = evento.currentTarget;
        botao.disabled = true;
        try {
          await acao();
        } catch (erro) {
          toast.erro(mensagemDoErro(erro, 'Não foi possível concluir a operação.'));
        } finally {
          botao.disabled = disabled;
        }
      },
    }, rotulo);
  }
}
