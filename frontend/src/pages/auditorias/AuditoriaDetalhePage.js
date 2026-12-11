import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { abrirDrawer } from '../../components/ui/Drawer.js';
import { abrirModal, confirmar } from '../../components/ui/Modal.js';
import { aplicarErrosDaApi, campoArea, campoSelecao, campoTexto } from '../../components/ui/campos.js';
import { icone } from '../../components/ui/icones.js';
import { el, limpar } from '../../utils/dom.js';
import {
  dataHora, grupoStatus, inteiro, moeda, percentual, rotuloStatus,
} from '../../utils/format.js';
import { auditorias } from '../../services/api/auditoriaApi.js';
import contagemApi from '../../services/api/contagemApi.js';
import scanQueue from '../../services/offline/scanQueue.js';
import { mensagemFilaPendente } from '../../services/offline/politicaDeEnvio.js';
import {
  bloqueioPorRecusadasLocais, mensagemBloqueioDoServidor, recusadasDaPendencia,
} from '../../services/offline/politicaRecusadas.js';
import { resultado as resultadoApi } from '../../services/api/resultadoApi.js';
import { usuarios as usuariosApi } from '../../services/api/usuariosApi.js';
import { listarTudo } from '../../services/api/listagemCompleta.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import { mensagemDoErro } from '../../services/erros.js';
import { detalheSelosStatus } from './detalheTrilha.js';
import { detalheProgresso } from './detalheProgresso.js';
import { temContagemAtiva } from './detalheContagemRegras.js';
import { detalheChecklist } from './detalheChecklist.js';
import {
  areasJaProntas, conduzAuditoria, marcarAreasProntas, passoAtual, passosDaAuditoria, renderGuia,
} from './detalheGuia.js';
import { detalheSetores } from './detalheSetores.js';
import { detalheHorarios } from './detalheHorarios.js';
import { carregarRecusadasAbertas, detalheRecusadas } from './detalheRecusadas.js';
import { detalheEquipeLista } from './detalheEquipeDrawer.js';
import { PAPEIS, agruparPorPapel, resumoPorPapel } from './papeisEquipe.js';

/**
 * Horário previsto de término, em hora local do navegador — não em UTC.
 * `data_prevista` chega como 'AAAA-MM-DD' "sem fuso" (mesmo tratamento de
 * `format.js:data`); sem `hora_fim_prevista`, libera a partir da meia-noite
 * do dia previsto (RN dos parâmetros congelados não define horário — quando
 * ele falta, o dia inteiro já conta como "no prazo").
 */
function momentoFinalPrevisto(a) {
  if (!a.data_prevista) return null;
  const [ano, mes, dia] = a.data_prevista.split('-').map(Number);
  const [hora, minuto] = (a.hora_fim_prevista ?? '00:00').split(':').map(Number);
  return new Date(ano, mes - 1, dia, hora, minuto);
}

/** Fases em que a auditoria ainda pode ser cancelada (espelha `statusMachine.CANCELAVEIS`). */
const CANCELAVEIS = [
  'RASCUNHO', 'AGENDADA', 'PREPARANDO', 'EM_CONTAGEM', 'CONTAGEM_FINALIZADA',
  'EM_RECONTAGEM', 'EM_ANALISE', 'AGUARDANDO_JUSTIFICATIVA', 'AGUARDANDO_APROVACAO',
];

/** Perfil AUDITOR sem nenhum perfil de gestão/administração. */
function ehSomenteAuditor() {
  return (sessao.temPerfil('AUDITOR') || sessao.temPerfil('AJUDANTE'))
    && !['ADMIN', 'GESTOR_AUDITORIA', 'DIRETORIA', 'GESTOR_REGIONAL', 'GESTOR_LOJA']
      .some((p) => sessao.temPerfil(p));
}

export default class AuditoriaDetalhePage extends PaginaAutenticada {
  #auditoria = null;
  #corpo = null;
  #recusadas = [];

  get titulo() {
    return this.#auditoria ? this.#auditoria.numero : 'Auditoria';
  }

  get subtitulo() {
    if (!this.#auditoria) return null;
    const { loja } = this.#auditoria;
    return `${loja.codigo_loja} — ${loja.nome_loja}`;
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'aud-det' }, el('p', { class: 'sub' }, 'Carregando…'));
    return this.#corpo;
  }

  async aoMontar() {
    await this.#carregar();
  }

  async #carregar() {
    try {
      this.#auditoria = await auditorias.obter(this.props.params.id);
      // Leituras que o aparelho teve recusadas e o gestor ainda não decidiu (RN-70).
      this.#recusadas = sessao.pode('auditoria.analisar') || sessao.pode('auditoria.finalizar_contagem')
        ? await carregarRecusadasAbertas(this.props.params.id)
        : [];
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

    // O cabeçalho da página é montado no render inicial; como o título só
    // fica conhecido depois do carregamento, atualizamos o DOM diretamente.
    const titulo = this.elemento?.querySelector('.pagina-titulo');
    if (titulo) titulo.textContent = a.numero;
    const sub = this.elemento?.querySelector('.pagina-sub');
    if (sub) { sub.textContent = this.subtitulo ?? ''; sub.hidden = !this.subtitulo; }

    const guiado = conduzAuditoria() && !['FINALIZADA', 'CANCELADA'].includes(a.status);
    const passos = guiado ? passosDaAuditoria(a, this.#acoesDoGuia(a)) : [];
    const atual = guiado ? passoAtual(passos) : null;

    // `append(null)` escreve o texto "null" na tela: filtra o que não renderiza.
    this.#corpo.append(...[
      detalheSelosStatus(a),
      guiado ? renderGuia(passos) : null,
      this.#renderAcoes(a, atual?.chave ?? null),

      el('div', { class: 'aud-det__grade-principal' }, [
        this.#renderProgresso(a),
        this.#renderEquipe(a),
      ]),

      detalheRecusadas(a, this.#recusadas, () => this.#carregar()),
      this.#renderAreas(a),
      // Horários reais (04/11/2026): o previsto saiu; só aparece depois de começar.
      a.marcos?.iniciada_em ? detalheHorarios(a) : null,

      // Snapshot, contagem, checklist e informações gerais são visão de gestão:
      // quem é só Auditor não os vê.
      ehSomenteAuditor() ? null : el('div', { class: 'aud-det__grade-secundaria' }, [
        this.#renderSnapshot(a),
        this.#renderContagem(a),
        this.#renderChecklist(a),
        this.#renderInformacoes(a),
      ]),

      this.#renderApuracao(a),
      this.#renderObservacoes(a),
      this.#renderHistorico(a),
    ].filter(Boolean));

    // O card que executa o passo atual ganha destaque na própria tela. Sem
    // pop-up: o guia no topo já diz o que fazer, e o pop-up repetia o mesmo.
    if (atual) {
      this.#corpo.querySelectorAll(`[data-passo="${atual.chave}"]`)
        .forEach((alvo) => alvo.classList.add('aud-guia-alvo'));
    }
  }

  /** O que cada passo do guia executa — as mesmas ações dos botões da tela. */
  #acoesDoGuia(a) {
    const tentar = async (acao, falha) => {
      try {
        await acao();
      } catch (erro) {
        toast.erro(mensagemDoErro(erro, falha), {
          titulo: erro.codigo === 'PENDENCIAS' ? 'Pendências impedem a operação' : undefined,
        });
        this.#mostrarPendencias(erro);
      }
    };
    const ir = (caminho) => () => this.props.router.navegar(caminho);

    return {
      adicionarArea: () => this.#abrirNovaArea(a),
      dividirEmAreas: () => tentar(async () => {
        await auditorias.atualizar(a.id, { usa_areas: true });
        toast.sucesso('Divisão em áreas ativada. Cadastre as áreas da loja.');
        await this.#carregar();
      }, 'Não foi possível ativar a divisão em áreas.'),
      areasProntas: () => {
        marcarAreasProntas(a.id);
        this.#renderizar();
      },
      gerenciarEquipe: () => this.#abrirDrawerEquipe(a),
      incluirMeNaContagem: () => tentar(async () => {
        await auditorias.adicionarParticipante(a.id, { usuario_id: sessao.usuario.id, papel: 'AUDITOR' });
        toast.sucesso('Você entrou na equipe como quem conta.');
        await this.#carregar();
      }, 'Não foi possível incluir você na equipe.'),
      agendar: () => tentar(async () => {
        await auditorias.agendar(a.id);
        toast.sucesso('Auditoria agendada.');
        await this.#carregar();
      }, 'Não foi possível agendar.'),
      importarSaldo: ir(`/auditorias/${a.id}/importacao`),
      iniciar: () => tentar(() => this.#iniciarContagem(a), 'Não foi possível iniciar a contagem.'),
      finalizarContagem: () => {
        const previsto = momentoFinalPrevisto(a);
        if (previsto && Date.now() < previsto.getTime()) {
          toast.aviso(`A contagem só pode ser finalizada a partir de ${previsto.toLocaleString('pt-BR', {
            dateStyle: 'short', timeStyle: 'short',
          })}.`);
          return;
        }
        this.#finalizarContagem(a);
      },
      verDivergencias: ir(`/auditorias/${a.id}/divergencias`),
      encerramento: ir(`/auditorias/${a.id}/encerramento`),
    };
  }

  async #iniciarContagem(a) {
    const confirmado = await confirmar({
      titulo: 'Iniciar a auditoria',
      mensagem:
        'O saldo importado será congelado e não poderá mais ser alterado. ' +
        'Os parâmetros vigentes ficam gravados nesta auditoria. Confirma?',
      rotuloConfirmar: 'Iniciar',
    });
    if (!confirmado) return;

    await auditorias.iniciar(a.id);
    toast.sucesso('Auditoria iniciada. O snapshot foi congelado.');
    await this.#carregar();
  }

  /** "Observações" — string única hoje (não plural/datada); mostrada como
   * está, sem fingir um histórico de autor que a API não tem. */
  #renderObservacoes(a) {
    return el('section', { class: 'cartao aud-det__card' }, [
      el('h2', { class: 'cartao__titulo' }, 'Observações'),
      a.observacoes
        ? el('p', { class: 'aud-det__observacao' }, a.observacoes)
        : el('p', { class: 'sub' }, 'Nenhuma observação registrada.'),
    ]);
  }

  /** Snapshot do saldo — o mesmo conteúdo que `#renderResumo` mostrava num
   * `<dl>`, agora num card compacto ao lado de Contagem/Checklist. */
  #renderSnapshot(a) {
    const s = a.snapshot;
    if (!s) {
      return el('section', { class: 'cartao aud-det__card' }, [
        el('h2', { class: 'cartao__titulo' }, 'Snapshot do saldo'),
        el('p', { class: 'sub' }, 'Saldo de estoque ainda não importado.'),
      ]);
    }

    return el('section', { class: 'cartao aud-det__card' }, [
      el('div', { class: 'aud-det__card-topo' }, [
        el('h2', { class: 'cartao__titulo' }, 'Snapshot do saldo'),
        s.congelado_em
          ? el('span', { class: 'selo selo--ok' }, 'Congelado')
          : el('span', { class: 'selo selo--atencao' }, 'Ainda editável'),
      ]),
      el('div', { class: 'aud-det__numeros' }, [
        el('div', {}, [el('strong', {}, inteiro(s.total_skus)), el('span', { class: 'sub' }, 'Produtos')]),
        s.saldo_oculto
          ? el('div', {}, [el('strong', { class: 'aud-det__oculto' }, '—'), el('span', { class: 'sub' }, 'Valor a custo')])
          : el('div', {}, [el('strong', {}, moeda(s.total_valor_custo)), el('span', { class: 'sub' }, 'Valor a custo')]),
      ]),
      s.saldo_oculto
        ? el('p', { class: 'sub aud-det__oculto-nota' },
            [icone('senha', { tamanho: 13 }), ' Valores ocultos durante a contagem cega (RN-07/RN-08).'])
        : null,
      el('p', { class: 'sub' }, `Última atualização ${dataHora(s.gerado_em)}`),
      a.motivo_cancelamento
        ? el('p', { class: 'aviso aviso--neutro' }, [el('strong', {}, 'Cancelada: '), a.motivo_cancelamento])
        : null,
    ]);
  }

  /** Progresso do ciclo — card com trilha/etapa ou arco real conforme
   * permissão (`detalheProgresso.js`); carrega o progresso real quando quem
   * está olhando tem `auditoria.contar`, mesma fonte que `#renderContagem`. */
  #renderProgresso(a) {
    const podeVerProgressoReal = sessao.pode('auditoria.contar');
    const relevante = temContagemAtiva(a.status);

    const secao = detalheProgresso({ auditoria: a, progresso: null, podeVerProgressoReal });
    if (!podeVerProgressoReal || !relevante) return secao;

    contagemApi.progresso(a.id).then((progresso) => {
      secao.replaceWith(detalheProgresso({ auditoria: a, progresso, podeVerProgressoReal: true }));
    }).catch(() => {
      secao.replaceWith(detalheProgresso({ auditoria: a, progresso: null, podeVerProgressoReal: true }));
    });

    return secao;
  }

  /** Checklist da próxima etapa — `GET .../pendencias-encerramento`, endpoint
   * já existente no client (`auditorias.pendencias`) que nenhuma tela chamava. */
  #renderChecklist(a) {
    const secao = el('section', { class: 'cartao aud-det__card' }, [
      el('h2', { class: 'cartao__titulo' }, 'Checklist da próxima etapa'),
      el('p', { class: 'sub' }, 'Carregando…'),
    ]);

    auditorias.pendencias(a.id).then((pendenciasResp) => {
      secao.replaceWith(detalheChecklist(pendenciasResp));
    }).catch(() => {
      limpar(secao);
      secao.append(
        el('h2', { class: 'cartao__titulo' }, 'Checklist da próxima etapa'),
        el('p', { class: 'sub' }, 'Não foi possível carregar o checklist.'),
      );
    });

    return secao;
  }

  /**
   * O resultado da auditoria em quatro números.
   *
   * Acuracidade (unidades) e financeira dizem se a operação está sob controle;
   * líquida e absoluta aparecem sempre juntas (RN-25), porque a líquida
   * sozinha transformaria mil de falta com mil de sobra em "tudo certo".
   */
  #renderApuracao(a) {
    const apurada = ['CONTAGEM_FINALIZADA', 'EM_RECONTAGEM', 'EM_ANALISE',
      'AGUARDANDO_JUSTIFICATIVA', 'AGUARDANDO_APROVACAO', 'FINALIZADA'].includes(a.status);

    if (!apurada || !(sessao.pode('auditoria.analisar') || sessao.pode('relatorio.visualizar'))) {
      return el('div');
    }

    const secao = el('section', { class: 'cartao aud-det__card aud-det__card--largo' }, [
      el('h2', { class: 'cartao__titulo' }, 'Apuração'),
      el('p', { class: 'sub' }, 'Carregando…'),
    ]);

    resultadoApi.indicadores(a.id).then((i) => {
      limpar(secao);
      secao.append(el('h2', { class: 'cartao__titulo' }, 'Apuração'));

      if (!i.total_skus) {
        secao.append(el('p', { class: 'sub' }, 'Nada apurado ainda.'));
        return;
      }

      const metrica = (rotulo, valor, sub) =>
        el('div', { class: 'metrica' }, [
          el('span', { class: 'metrica__rotulo' }, rotulo),
          el('strong', { class: 'metrica__valor' }, valor),
          sub ? el('span', { class: 'sub' }, sub) : null,
        ]);

      secao.append(
        el('div', { class: 'indicadores-resumo' }, [
          metrica(
            'Acuracidade (unidades)',
            i.acuracidade_sku === null ? '—' : percentual(i.acuracidade_sku),
            `${inteiro(i.skus_divergentes)} divergentes`,
          ),
          metrica(
            'Acuracidade financeira',
            i.acuracidade_financeira_custo === null
              ? '—'
              : percentual(i.acuracidade_financeira_custo),
            i.acuracidade_custo_anomala ? 'divergência maior que o estoque' : 'a custo',
          ),
          metrica('Divergência líquida', moeda(i.divergencia_liquida_custo), 'faltas − sobras'),
          metrica('Divergência absoluta', moeda(i.divergencia_absoluta_custo), 'faltas + sobras'),
        ]),
        el('a', {
          class: 'btn btn--secundario btn--pequeno cartao__nota',
          href: `/auditorias/${a.id}/divergencias`,
          'data-rota': '',
        }, 'Abrir divergências'),
      );
    }).catch(() => {
      limpar(secao);
      secao.append(
        el('h2', { class: 'cartao__titulo' }, 'Apuração'),
        el('p', { class: 'sub' }, 'Não foi possível carregar os indicadores.'),
      );
    });

    return secao;
  }

  /**
   * Andamento da contagem, para quem acompanha de fora do corredor.
   *
   * Mostra o agregado e quanto cada auditor bipou — nada por produto, nada de
   * quantidade esperada: esta tela é aberta pelo gestor com o auditor ao lado
   * (RN-07/RN-08).
   */
  #renderContagem(a) {
    const relevante = temContagemAtiva(a.status);
    if (!relevante) {
      return el('section', { class: 'cartao aud-det__card' }, [
        el('h2', { class: 'cartao__titulo' }, 'Contagem'),
        el('p', { class: 'sub' }, 'Nenhuma contagem aberta no momento.'),
      ]);
    }
    if (!sessao.pode('auditoria.contar')) {
      return el('section', { class: 'cartao aud-det__card' }, [
        el('h2', { class: 'cartao__titulo' }, 'Contagem'),
        el('p', { class: 'sub' }, 'Visível para quem está conduzindo a contagem.'),
      ]);
    }

    const secao = el('section', { class: 'cartao aud-det__card' }, [
      el('h2', { class: 'cartao__titulo' }, 'Contagem'),
      el('p', { class: 'sub' }, 'Carregando…'),
    ]);

    Promise.all([
      contagemApi.progresso(a.id).catch(() => null),
      contagemApi.auditores(a.id).catch(() => ({ data: [] })),
    ]).then(([progresso, { data: auditores }]) => {
      limpar(secao);
      secao.append(el('h2', { class: 'cartao__titulo' }, 'Contagem'));

      if (!progresso) {
        secao.append(el('p', { class: 'sub' }, 'Nenhuma contagem aberta no momento.'));
        return;
      }

      secao.append(
        el('dl', { class: 'resumo' }, [
          el('dt', {}, 'SKUs contados'),
          el('dd', {}, `${inteiro(progresso.skus_contados)} de ${inteiro(progresso.skus_esperados)}`),
          el('dt', {}, 'Leituras'),
          el('dd', {}, inteiro(progresso.total_scans)),
          el('dt', {}, 'Fora do saldo'),
          el('dd', {}, inteiro(progresso.skus_inesperados)),
          el('dt', {}, 'Não identificados'),
          el('dd', {}, progresso.pendencias > 0
            ? el('span', { class: 'selo selo--atencao' }, inteiro(progresso.pendencias))
            : inteiro(0)),
          el('dt', {}, 'Última leitura'),
          el('dd', {}, dataHora(progresso.ultima_leitura_em)),
        ]),
      );

      if (auditores.length) {
        secao.append(
          el('div', { class: 'pilha pilha--compacta cartao__nota' }, auditores.map((r) =>
            el('div', { class: 'linha-item' }, [
              el('div', {}, [
                el('strong', {}, r.usuario.nome),
                el('span', { class: 'sub' },
                  `${inteiro(r.skus)} SKUs · última em ${dataHora(r.ultima_leitura_em)}`),
              ]),
              el('span', { class: 'mono' }, `${inteiro(r.total_scans)} leituras`),
            ]))),
        );
      }
    });

    return secao;
  }

  /** Informações gerais — tipo, categorias, janela prevista, marco de início e
   * hash de integridade do snapshot. O que `#renderProgresso`/`#renderSnapshot`
   * não cobrem porque são cards focados em uma única frente cada. */
  #renderInformacoes(a) {
    const itens = [
      ['Tipo', a.tipo],
      ['Iniciada em', dataHora(a.marcos.iniciada_em)],
    ];
    if (a.categorias?.length) itens.splice(1, 0, ['Categorias', a.categorias.join(', ')]);

    return el('section', { class: 'cartao aud-det__card' }, [
      el('h2', { class: 'cartao__titulo' }, 'Informações gerais'),
      el('dl', { class: 'resumo' }, itens.flatMap(([rotulo, valor]) => [
        el('dt', {}, rotulo),
        el('dd', {}, valor),
      ])),
      a.snapshot?.hash
        ? el('p', { class: 'sub mono' }, [
            'Hash de integridade: ',
            el('span', { title: a.snapshot.hash }, `${a.snapshot.hash.slice(0, 16)}…`),
          ])
        : null,
    ]);
  }

  #renderAcoes(a, passoAtualChave = null) {
    const acoes = [];
    const emPreparacao = ['RASCUNHO', 'AGENDADA', 'PREPARANDO'].includes(a.status);
    const contando = ['EM_CONTAGEM', 'EM_RECONTAGEM'].includes(a.status);

    // A contagem é a ação principal enquanto ela existir, para o auditor e
    // para o gestor (que também bipa): fica sempre à vista, nunca dentro de
    // "Mais ações". Com setores, leva à mesma lista que os auditores veem.
    const botaoContar = contando && sessao.pode('auditoria.contar')
      ? el('a', {
          class: 'btn btn--primario aud-det__contar-botao',
          href: a.usa_areas ? `/auditorias/${a.id}/setores` : `/auditorias/${a.id}/contagem`,
          'data-rota': '',
        }, [icone('avancar', { tamanho: 18 }), ' Contar'])
      : null;

    if (contando && sessao.pode('auditoria.finalizar_contagem')) {
      acoes.push(
        el('a', {
          class: 'btn btn--secundario',
          href: `/auditorias/${a.id}/contagem/pendencias`,
          'data-rota': '',
        }, 'Códigos não identificados'),
      );
      acoes.push(this.#botaoFinalizarContagem(a));
    }

    // Depois de a contagem fechar, a divergência é o assunto principal.
    const apurada = ['CONTAGEM_FINALIZADA', 'EM_RECONTAGEM', 'EM_ANALISE',
      'AGUARDANDO_JUSTIFICATIVA', 'AGUARDANDO_APROVACAO', 'FINALIZADA'].includes(a.status);

    const leResultado = sessao.pode('auditoria.analisar') || sessao.pode('relatorio.visualizar');
    // O auditor também vê as divergências (e recontagem por edição) desde 03/11/2026.
    if (apurada && (leResultado || sessao.pode('auditoria.ajustar_quantidade'))) {
      acoes.push(
        el('a', {
          class: `btn ${contando ? 'btn--secundario' : 'btn--primario'}`,
          href: `/auditorias/${a.id}/divergencias`,
          'data-rota': '',
          'data-passo': 'divergencias',
        }, 'Ver divergências'),
      );
    }

    // Mapeamento (03/11/2026): saldo, bipado, divergência e quem bipou onde, por
    // SKU. Desde 16/11/2026 sai já no fim da contagem, para a equipe ir atrás das
    // divergências na recontagem; vai se atualizando até a auditoria finalizar.
    if (apurada && a.setores_livres
        && (leResultado || sessao.pode('auditoria.ajustar_quantidade'))) {
      acoes.push(el('a', {
        class: 'btn btn--secundario',
        href: `/auditorias/${a.id}/mapeamento`,
        'data-rota': '',
      }, 'Ver mapeamento'));
    }

    if (apurada && leResultado && !a.snapshot?.saldo_oculto) {
      // Timeline e replay (Fase 9, seções 11-12) — mesma condição de RN-07
      // das divergências: só depois de apurada, para quem já pode ler o
      // resultado, nunca durante a contagem cega do próprio auditor
      // (`snapshot.saldo_oculto` marca esse caso; a rota devolve 403).
      acoes.push(
        el('a', {
          class: 'btn btn--secundario',
          href: `/auditorias/${a.id}/timeline`,
          'data-rota': '',
        }, 'Ver timeline'),
      );
    }

    // Encerramento: só faz sentido depois que existe resultado apurado, e continua
    // valendo depois de FINALIZADA porque é lá que mora a reabertura. Desde
    // 18/11/2026 não há justificativa nem aprovação: é onde se finaliza.
    const finalizavel = (a.status === 'CONTAGEM_FINALIZADA' && a.snapshot) || a.status === 'EM_ANALISE';
    const emEncerramento = finalizavel || ['AGUARDANDO_JUSTIFICATIVA', 'AGUARDANDO_APROVACAO', 'FINALIZADA']
      .includes(a.status);
    if (emEncerramento && ['auditoria.analisar', 'relatorio.visualizar', 'auditoria.finalizar'].some((p) => sessao.pode(p))) {
      const chamaFinalizar = finalizavel && sessao.pode('auditoria.finalizar');
      acoes.push(
        el('a', {
          class: `btn ${chamaFinalizar ? 'btn--destaque' : 'btn--secundario'}`,
          href: `/auditorias/${a.id}/encerramento`,
          'data-rota': '',
          'data-passo': 'encerramento',
        }, chamaFinalizar ? 'Finalizar auditoria' : 'Encerramento'),
      );
    }

    // O saldo é importado ANTES de iniciar a contagem (01/12/2026). Auditoria que já foi iniciada
    // sem saldo (fluxo anterior, RN-54) ainda o recebe depois de encerrar a contagem.
    const aceitaSaldo = emPreparacao || (a.status === 'CONTAGEM_FINALIZADA' && !a.snapshot);
    if (aceitaSaldo && sessao.pode('auditoria.importar')) {
      acoes.push(
        el('a', {
          class: a.snapshot ? 'btn btn--secundario' : 'btn btn--primario',
          href: `/auditorias/${a.id}/importacao`,
          'data-rota': '',
          'data-passo': 'saldo',
        }, a.snapshot ? 'Reimportar saldo' : 'Importar saldo'),
      );
    }

    if (a.status === 'RASCUNHO' && sessao.pode('auditoria.editar')) {
      acoes.push(this.#botao('Agendar', 'btn--secundario', async () => {
        await auditorias.agendar(a.id);
        toast.sucesso('Auditoria agendada.');
        await this.#carregar();
      }, 'agendar'));
    }

    // Editar data/horário — só antes de a contagem começar (a Agenda de
    // Auditorias, RN-42, lê estes campos para "quando"). Reaproveita
    // `auditorias.atualizar`, que já existia na API mas nenhuma tela do
    // frontend chamava ainda.
    if (emPreparacao && sessao.pode('auditoria.editar')) {
      acoes.push(el('button', {
        class: 'btn btn--secundario', type: 'button',
        onclick: () => this.#abrirEdicaoHorario(a),
      }, 'Editar data'));
    }

    if (a.status === 'PREPARANDO' && sessao.pode('auditoria.iniciar')) {
      acoes.push(this.#botao('Iniciar contagem', 'btn--primario', () => this.#iniciarContagem(a), 'iniciar'));
    }

    // Cancelar vale em qualquer fase aberta (até a aprovação). Fica FORA de
    // "Mais ações": é uma saída que precisa estar à vista, não escondida.
    const cancelar = CANCELAVEIS.includes(a.status) && sessao.pode('auditoria.cancelar')
      ? this.#botao('Cancelar auditoria', 'btn--perigo', () => this.#abrirCancelamento(a))
      : null;

    if (a.snapshot && sessao.pode('auditoria.importar')) {
      acoes.push(
        el('a', {
          class: 'btn btn--secundario',
          href: `/auditorias/${a.id}/saldo`,
          'data-rota': '',
        }, 'Ver saldo importado'),
      );
    }

    // RN-37: histórico da loja como contexto antes de auditar. É a única porta
    // do auditor para essa tela — ele não tem `loja.listar` e não passa pela
    // lista de lojas, de onde os demais perfis chegam lá.
    if (sessao.pode('indicador.visualizar') || sessao.pode('indicador.historico_loja')) {
      acoes.push(
        el('a', {
          class: 'btn btn--secundario',
          href: `/indicadores/evolucao-loja/${a.loja.id}`,
          'data-rota': '',
        }, 'Evolução da loja'),
      );
    }

    // Pausar/retomar a auditoria INTEIRA: só o Gestor, e escondido em
    // "Mais ações" — o auditor pausa a si mesmo na contagem.
    if (contando && sessao.pode('auditoria.pausar')) acoes.push(this.#botaoPausaGeral(a));

    // O botão do passo atual já está no guia (um nome, um lugar): não repete
    // aqui. O resto — secundário — fica solto nas telas iniciais e, depois, num cartão "Mais ações" sempre aberto.
    const restantes = acoes.filter((x) => !passoAtualChave || x.dataset.passo !== passoAtualChave);
    if (!botaoContar && !restantes.length && !cancelar) return el('div');
    if (!passoAtualChave) {
      return el('section', { class: 'cartao aud-det__card aud-det__acoes' }, [
        el('h2', { class: 'cartao__titulo' }, 'Ações rápidas'),
        el('div', { class: 'aud-det__acoes-grade' }, [botaoContar, ...restantes, cancelar].filter(Boolean)),
      ]);
    }
    // Telas iniciais (rascunho, agendada, preparando): sem o "Mais ações" recolhido. O que
    // sobra (Editar data, Histórico da loja, Ver saldo importado) fica solto, à vista — o
    // histórico da loja é a única porta do auditor para esse contexto (RN-37).
    // O Cancelar entra na mesma linha, encostado à direita; os demais ficam à esquerda.
    if (emPreparacao) {
      cancelar?.classList.add('aud-det__acoes-direita');
      return el('div', { class: 'pilha' }, [
        botaoContar ? el('div', { class: 'aud-det__contar' }, botaoContar) : null,
        restantes.length || cancelar
          ? el('div', { class: 'aud-det__acoes-linha' }, [...restantes, cancelar].filter(Boolean))
          : null,
      ].filter(Boolean));
    }
    return el('div', { class: 'pilha' }, [
      botaoContar ? el('div', { class: 'aud-det__contar' }, botaoContar) : null,
      // À vista, sem precisar abrir nada (30/11/2026): os botões ficam direto no cartão.
      restantes.length ? el('section', { class: 'cartao aud-det__card aud-det__acoes' }, [
        el('h2', { class: 'cartao__titulo' }, 'Mais ações'),
        el('div', { class: 'aud-det__acoes-grade' }, restantes),
      ]) : null,
      cancelar ? el('div', { class: 'aud-det__cancelar' }, cancelar) : null,
    ].filter(Boolean));
  }

  #botao(rotulo, classe, acao, passo = null) {
    return el('button', {
      class: `btn ${classe}`,
      type: 'button',
      dataset: passo ? { passo } : {},
      onclick: async (evento) => {
        const botao = evento.currentTarget;
        botao.disabled = true;
        try {
          await acao();
        } catch (erro) {
          toast.erro(mensagemDoErro(erro, 'Não foi possível concluir a operação.'), {
            titulo: erro.codigo === 'PENDENCIAS' ? 'Pendências impedem a operação' : undefined,
          });
          this.#mostrarPendencias(erro);
        } finally {
          botao.disabled = false;
        }
      },
    }, rotulo);
  }

  /**
   * "Finalizar contagem" nas Ações rápidas — mesma ação de `ContagemPage`,
   * só que acessível sem abrir a tela de bipagem. Diferente do "Cancelar
   * auditoria": aqui a contagem termina e segue para análise; lá a auditoria
   * inteira é descartada.
   *
   * Fica desabilitado até o horário previsto de término (RN implícita do
   * pedido: encerrar antes do previsto tira a chance de quem ainda está
   * percorrendo a loja). `title` explica o motivo a quem passar o mouse —
   * um botão cinza sem explicação é só confuso.
   */
  #botaoFinalizarContagem(a) {
    const previsto = momentoFinalPrevisto(a);
    const liberado = !previsto || Date.now() >= previsto.getTime();

    const botao = el('button', {
      class: 'btn btn--secundario',
      type: 'button',
      'data-passo': 'contagem',
      disabled: !liberado,
      title: liberado
        ? undefined
        : `Disponível a partir de ${previsto.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}.`,
      onclick: async () => {
        botao.disabled = true;
        try {
          await this.#finalizarContagem(a);
        } finally {
          botao.disabled = false;
        }
      },
    }, 'Finalizar contagem');

    return botao;
  }

  /** Pausa (ou retoma) a contagem de TODOS: bloqueia a bipagem de quem está contando. */
  #botaoPausaGeral(a) {
    const botao = el('button', { class: 'btn btn--secundario', type: 'button' }, 'Pausar a auditoria inteira');
    contagemApi.progresso(a.id).then((p) => {
      if (p.pausada) botao.textContent = 'Retomar a auditoria';
    }).catch(() => {});
    botao.onclick = async () => {
      const retomar = botao.textContent.startsWith('Retomar');
      if (!retomar) {
        const ok = await confirmar({
          titulo: 'Pausar a auditoria inteira',
          mensagem: 'Ninguém consegue bipar enquanto estiver pausada; as leituras já feitas ficam guardadas. '
            + 'Para pausar só você, use "Pausar" na contagem.',
          rotuloConfirmar: 'Pausar todos',
        });
        if (!ok) return;
      }
      botao.disabled = true;
      try {
        if (retomar) await contagemApi.retomar(a.id); else await contagemApi.pausar(a.id);
        toast.sucesso(retomar ? 'Auditoria retomada.' : 'Auditoria pausada.');
        botao.textContent = retomar ? 'Pausar a auditoria inteira' : 'Retomar a auditoria';
      } catch (erro) {
        toast.erro(mensagemDoErro(erro, 'Não foi possível concluir a operação.'));
      } finally {
        botao.disabled = false;
      }
    };
    return botao;
  }

  async #finalizarContagem(a) {
    let naFila = 0;
    let minhas = 0;
    let deOutros = 0;
    let naoReconhecidas = 0;
    let recusadasLocais = 0;
    try {
      const progresso = await contagemApi.progresso(a.id);
      const usuarioId = sessao.usuario?.id ?? '';
      minhas = await scanQueue.total(a.id, progresso.contagem_id, { usuarioId });
      deOutros = await scanQueue.totalDeOutros(a.id, progresso.contagem_id, usuarioId);
      naFila = minhas + deOutros;
      naoReconhecidas = progresso.pendencias ?? 0;
      recusadasLocais = (await scanQueue.recusadasNaoEnviadas(a.id, progresso.contagem_id, { usuarioId })).length;
    } catch {
      naFila = 0;
    }

    if (naFila > 0) {
      toast.aviso(
        `${mensagemFilaPendente({ minhas, deOutros })} Abra a contagem para sincronizar antes de finalizar.`,
        { titulo: 'Fila pendente' },
      );
      return;
    }

    // Recusadas que só este aparelho conhece: o gestor ainda não pode decidir sobre elas.
    if (recusadasLocais > 0) {
      toast.aviso(bloqueioPorRecusadasLocais(recusadasLocais), { titulo: 'Leituras recusadas' });
      return;
    }

    // Setores atribuídos: o Gestor pode finalizar com setor ainda aberto, mas
    // sabendo quais serão fechados como estão (fica na trilha da auditoria).
    const abertos = a.setores_atribuidos
      ? a.areas.filter((s) => !s.padrao && s.status !== 'CONCLUIDA').map((s) => s.nome)
      : [];
    const confirmado = await confirmar({
      titulo: 'Finalizar a contagem',
      mensagem: (abertos.length
        ? `Ainda há ${abertos.length === 1 ? 'um setor aberto' : `${abertos.length} setores abertos`}: `
          + `${abertos.join(', ')}. Ao finalizar, ${abertos.length === 1 ? 'ele será fechado' : 'eles serão fechados'} `
          + 'como está e o que não foi contado ficará como falta. Isso fica registrado. Confirma?'
        : 'Depois de finalizada, nenhuma leitura pode ser incluída nesta contagem. '
          + 'Confirme que a loja inteira foi percorrida.'
          + (a.snapshot ? '' : ' Em seguida, importe o saldo de estoque para apurar as divergências.'))
        + (a.setores_livres && naoReconhecidas > 0
          ? ` ${naoReconhecidas} leitura(s) de código não reconhecido ficam na fila de pendências `
            + 'e precisam ser tratadas antes de fechar a auditoria.'
          : ''),
      rotuloConfirmar: abertos.length ? 'Finalizar e fechar setores' : 'Finalizar',
    });
    if (!confirmado) return;

    try {
      const resultado = await contagemApi.finalizar(a.id, naFila, { fecharSetoresAbertos: abertos.length > 0 });
      toast.sucesso(
        `Contagem finalizada: ${resultado.resumo.skus_contados} SKUs por `
        + `${resultado.resumo.total_auditores} auditor(es).`,
      );
      // Sem saldo, a contagem fecha e espera: o próximo passo é importá-lo.
      if (resultado.aguardando_saldo && sessao.pode('auditoria.importar')) {
        this.props.router.navegar(`/auditorias/${a.id}/importacao`);
        return;
      }
      await this.#carregar();
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível finalizar a contagem.'), {
        titulo: erro.codigo === 'PENDENCIAS' ? 'Pendências impedem o encerramento' : undefined,
      });
      this.#mostrarPendencias(erro);
    }
  }

  /** Mostra a lista COMPLETA de pendências devolvida pela API (RN-30). */
  #mostrarPendencias(erro) {
    const pendencias = erro?.detalhes?.pendencias;
    if (!Array.isArray(pendencias) || !pendencias.length) return;

    const recusadas = recusadasDaPendencia(erro);
    const irParaRecusadas = () => this.#corpo.querySelector('[data-passo="recusadas"]')
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    abrirModal({
      titulo: 'Pendências',
      conteudo: el('ul', { class: 'lista-simples' },
        pendencias.map((p) => el('li', {}, [
          el('strong', {}, p.codigo === 'LEITURAS_RECUSADAS' ? mensagemBloqueioDoServidor(recusadas || 1) : p.mensagem),
          el('span', { class: 'sub mono' }, p.codigo),
        ]))),
      acoes: [
        ...(recusadas ? [{ rotulo: 'Ver leituras recusadas', classe: 'btn--primario', executar: () => setTimeout(irParaRecusadas, 50) }] : []),
        { rotulo: 'Entendi', classe: recusadas ? 'btn--secundario' : 'btn--primario' },
      ],
    });
  }

  /**
   * Data prevista — a única edição de cabeçalho que o frontend tem. Alimenta
   * a Agenda de Auditorias (RN-42). Sem horário previsto (04/11/2026): início e
   * término são registrados sozinhos quando cada etapa acontece.
   */
  #abrirEdicaoHorario(a) {
    const campos = {
      data_prevista: campoTexto({
        rotulo: 'Data prevista', nome: 'data_prevista', tipo: 'date',
        obrigatorio: true, valor: a.data_prevista,
      }),
    };

    abrirModal({
      titulo: 'Editar data',
      conteudo: el('div', { class: 'formulario' }, Object.values(campos).map((c) => c.elemento)),
      acoes: [
        { rotulo: 'Cancelar' },
        {
          rotulo: 'Salvar',
          classe: 'btn--primario',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            try {
              await auditorias.atualizar(a.id, { data_prevista: campos.data_prevista.valor() });
              toast.sucesso('Data atualizada.');
              fechar();
              await this.#carregar();
            } catch (erro) {
              if (!aplicarErrosDaApi(erro, campos)) {
                campos.data_prevista.definirErro(mensagemDoErro(erro, 'Não foi possível salvar.'));
              }
            }
          },
        },
      ],
    });
  }

  #abrirCancelamento(a) {
    const motivo = campoArea({
      rotulo: 'Motivo do cancelamento', nome: 'motivo', linhas: 4, obrigatorio: true,
      dica: 'Mínimo de 20 caracteres. Fica registrado permanentemente no histórico.',
    });

    abrirModal({
      titulo: `Cancelar ${a.numero}`,
      conteudo: el('div', { class: 'formulario' }, [
        el('p', { class: 'modal__mensagem' },
          'Os dados já registrados são preservados; a auditoria sai dos indicadores.'),
        motivo.elemento,
      ]),
      acoes: [
        { rotulo: 'Voltar' },
        {
          rotulo: 'Cancelar auditoria',
          classe: 'btn--perigo',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            if (motivo.valor().length < 20) {
              motivo.definirErro('Descreva o motivo com pelo menos 20 caracteres.');
              return;
            }
            try {
              await auditorias.cancelar(a.id, motivo.valor());
              toast.sucesso('Auditoria cancelada.');
              fechar();
              await this.#carregar();
            } catch (erro) {
              motivo.definirErro(mensagemDoErro(erro, 'Não foi possível cancelar.'));
            }
          },
        },
      ],
    });
  }

  /** Preview compacto — até 3 participantes + botão que abre o drawer de
   * gestão completa (T12). O CRUD em si (adicionar/remover/reatribuir área)
   * mora no drawer; este card só mostra "quem está na equipe" de relance. */
  #renderEquipe(a) {
    const ativos = a.participantes.filter((p) => p.ativo);
    const podeGerenciar = sessao.pode('auditoria.equipe')
      && ['RASCUNHO', 'AGENDADA', 'PREPARANDO', 'EM_CONTAGEM'].includes(a.status);

    const iniciais = (nome) => nome.split(' ').slice(0, 2).map((n) => n[0]).join('').toUpperCase();

    // Mesma ordem e divisão por papel do drawer; só os 3 primeiros.
    const primeiros = agruparPorPapel(ativos).flatMap((g) => g.membros).slice(0, 3);
    const preview = el('div', { class: 'eq-grupos eq-grupos--compacto' }, agruparPorPapel(primeiros).map((g) =>
      el('div', { class: `eq-grupo eq-grupo--${g.papel.toLowerCase()}` }, [
        el('h3', { class: 'eq-grupo__titulo' }, [el('span', {}, g.plural)]),
        el('div', { class: 'pilha pilha--compacta' }, g.membros.map((p) =>
          el('div', { class: 'aud-det__participante' }, [
            el('span', { class: 'aud-det__avatar', 'aria-hidden': 'true' }, iniciais(p.usuario.nome)),
            el('div', {}, [
              el('strong', {}, p.usuario.nome),
              el('span', { class: 'sub' }, g.rotulo),
            ]),
          ]))),
      ])));

    return el('section', { class: 'cartao aud-det__card', 'data-passo': 'equipe' }, [
      el('div', { class: 'aud-det__card-topo' }, [
        el('h2', { class: 'cartao__titulo' }, 'Equipe e participantes'),
        el('span', { class: 'sub' }, `${inteiro(ativos.length)} participante${ativos.length === 1 ? '' : 's'}`),
      ]),
      ativos.length ? el('p', { class: 'sub' }, resumoPorPapel(ativos)) : null,
      ativos.length ? preview : el('p', { class: 'sub' }, 'Nenhum participante ainda.'),
      ativos.length > 3 ? el('p', { class: 'sub' }, `+${inteiro(ativos.length - 3)} na equipe`) : null,
      el('button', {
        class: 'btn btn--secundario btn--pequeno cartao__nota', type: 'button',
        onclick: () => this.#abrirDrawerEquipe(a),
      }, [icone('usuario', { tamanho: 14 }), podeGerenciar ? ' Gerenciar equipe' : ' Ver equipe']),
    ]);
  }

  /**
   * Drawer "Gerenciar equipe" (T12) — lista completa com progresso de
   * contagem real por pessoa (`contagemApi.auditores`, mesma fonte que
   * `#renderContagem` já usa), reatribuição de área inline, adicionar e
   * remover. Progresso é best-effort: quem não tem `auditoria.contar` (ou a
   * chamada falha) simplesmente não vê os números, sem quebrar o drawer.
   */
  async #abrirDrawerEquipe(a) {
    const podeGerenciar = sessao.pode('auditoria.equipe')
      && ['RASCUNHO', 'AGENDADA', 'PREPARANDO', 'EM_CONTAGEM'].includes(a.status);
    const corpo = el('div', {}, el('p', { class: 'sub' }, 'Carregando…'));
    let progressoPorAuditor = [];

    const montarLista = () => {
      limpar(corpo);
      corpo.append(detalheEquipeLista({
        participantes: a.participantes.filter((p) => p.ativo),
        progressoPorAuditor,
        areas: a.areas,
        usaAreas: a.usa_areas,
        podeGerenciar,
        statusPermiteEdicao: podeGerenciar,
        aoRemover: async (p) => {
          const confirmado = await confirmar({
            titulo: 'Remover da equipe',
            mensagem: `Remover ${p.usuario.nome} da equipe desta auditoria?`,
            rotuloConfirmar: 'Remover',
          });
          if (!confirmado) return;
          try {
            await auditorias.removerParticipante(a.id, p.id);
            toast.sucesso('Participante removido.');
            a.participantes = (await auditorias.obter(a.id)).participantes;
            montarLista();
            this.#renderizar();
          } catch (erro) {
            toast.erro(mensagemDoErro(erro, 'Não foi possível concluir a operação.'));
          }
        },
        aoReatribuirArea: async (p, areaId) => {
          try {
            // `area_id` é `.optional()` no schema, não `.nullable()` — omitir
            // a chave é como o backend representa "sem área", `null` explícito
            // é rejeitado com 400 (achado real durante a validação da T12).
            const corpo = { usuario_id: p.usuario.id, papel: p.papel };
            if (areaId) corpo.area_id = areaId;
            await auditorias.adicionarParticipante(a.id, corpo);
            p.area = areaId ? a.areas.find((x) => x.id === areaId) : null;
            toast.sucesso('Área atualizada.');
          } catch (erro) {
            toast.erro(mensagemDoErro(erro, 'Não foi possível atualizar a área.'));
          } finally {
            montarLista();
          }
        },
      }));
    };

    abrirDrawer({
      titulo: 'Gerenciar equipe',
      largura: '30rem',
      conteudo: corpo,
      acoes: podeGerenciar
        ? [
            { rotulo: 'Fechar' },
            {
              rotulo: 'Adicionar participante', classe: 'btn--primario', fechaAoConcluir: false,
              executar: () => this.#abrirAdicionarParticipante(a, montarLista),
            },
          ]
        : [{ rotulo: 'Fechar' }],
    });

    // Sem contagem aberta (antes de iniciar ou já encerrada) a chamada só devolveria 422.
    const temContagem = temContagemAtiva(a.status);
    progressoPorAuditor = temContagem && sessao.pode('auditoria.contar')
      ? await contagemApi.auditores(a.id).then(({ data }) => data).catch(() => [])
      : [];
    montarLista();
  }

  async #abrirAdicionarParticipante(a, aoConcluir) {
    let usuarios = [];
    try {
      usuarios = await listarTudo(usuariosApi.listar, { ativo: true });
    } catch {
      toast.erro('Não foi possível carregar a lista de usuários.');
      return;
    }

    const usuario = campoSelecao({
      rotulo: 'Usuário', nome: 'usuario_id', obrigatorio: true, vazio: 'Selecione',
      opcoes: usuarios.map((u) => ({ valor: u.id, rotulo: `${u.nome} (${u.email})` })),
    });
    const papel = campoSelecao({
      rotulo: 'Papel', nome: 'papel', opcoes: PAPEIS, valor: 'AUDITOR',
    });

    // Gestor de Loja só participa como Responsável da loja (o perfil não conta SKUs):
    // ao escolhê-lo, o papel já vai para o único aceito e fica travado.
    const gestoresDeLoja = new Set(usuarios
      .filter((u) => u.vinculos?.some((v) => v.perfil === 'GESTOR_LOJA'))
      .map((u) => String(u.id)));
    usuario.input.addEventListener('change', () => {
      const soResponsavel = gestoresDeLoja.has(String(usuario.valor()));
      if (soResponsavel) papel.input.value = 'RESPONSAVEL_LOJA';
      papel.input.disabled = soResponsavel;
    });
    const area = campoSelecao({
      rotulo: 'Área', nome: 'area_id', vazio: 'Todas as áreas',
      opcoes: a.areas.map((x) => ({ valor: x.id, rotulo: x.nome })),
    });

    abrirModal({
      titulo: 'Adicionar participante',
      conteudo: el('div', { class: 'formulario' },
        [usuario.elemento, papel.elemento, area.elemento]),
      acoes: [
        { rotulo: 'Cancelar' },
        {
          rotulo: 'Adicionar',
          classe: 'btn--primario',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            if (!usuario.valor()) {
              usuario.definirErro('Selecione o usuário.');
              return;
            }
            try {
              const corpo = { usuario_id: usuario.valor(), papel: papel.valor() };
              if (area.valor()) corpo.area_id = area.valor();
              await auditorias.adicionarParticipante(a.id, corpo);
              toast.sucesso('Participante adicionado.');
              fechar();
              a.participantes = (await auditorias.obter(a.id)).participantes;
              aoConcluir?.();
              this.#renderizar();
            } catch (erro) {
              usuario.definirErro(mensagemDoErro(erro, 'Não foi possível adicionar.'));
            }
          },
        },
      ],
    });
  }

  /** Setores atribuídos: cartão com quem conta cada um (e progresso, se contando). */
  #renderSetores(a) {
    const contando = ['EM_CONTAGEM', 'EM_RECONTAGEM', 'CONTAGEM_FINALIZADA'].includes(a.status);
    const montar = (areas) => detalheSetores(a, areas, () => this.#carregar());
    const secao = montar(null);
    if (contando && sessao.pode('auditoria.contar')) {
      contagemApi.progressoPorArea(a.id)
        .then(({ areas }) => secao.replaceWith(montar(areas)))
        .catch(() => {});
    }
    return secao;
  }

  #renderAreas(a) {
    if (a.setores_atribuidos) return this.#renderSetores(a);
    const podeCriar = a.usa_areas && sessao.pode('auditoria.editar')
      && ['RASCUNHO', 'AGENDADA', 'PREPARANDO'].includes(a.status);
    // "Ver setores" é a experiência operacional do Auditor (visão geral,
    // ordem, ação por setor — S01); a lista inline abaixo continua sendo a
    // visão gerencial/administrativa, sem mudança.
    const podeVerSetores = a.usa_areas && sessao.pode('auditoria.contar');
    const emPreparacao = ['RASCUNHO', 'AGENDADA', 'PREPARANDO'].includes(a.status);
    const podeEditar = emPreparacao && sessao.pode('auditoria.editar');
    const acoesGuia = this.#acoesDoGuia(a);
    const temAreasProprias = a.areas.some((x) => !x.padrao);

    // Os setores passaram para "Abrir contagem" (/setores). Aqui sobra só a
    // montagem das áreas, enquanto a auditoria ainda está sendo preparada.
    if (!(emPreparacao && podeEditar)) return null;

    return el('section', { class: 'cartao aud-det__card', 'data-passo': 'areas' }, [
      el('div', { class: 'cartao__cabecalho' }, [
        el('h2', { class: 'cartao__titulo', style: { margin: '0' } }, 'Áreas de contagem'),
        podeVerSetores
          ? el('a', {
              class: 'btn btn--secundario btn--pequeno',
              href: `/auditorias/${a.id}/setores`, 'data-rota': '',
            }, 'Ver setores')
          : null,
      ]),
      !a.usa_areas
        ? el('p', { class: 'sub' },
            'A auditoria conta a loja inteira, sem divisão por área.')
        : el('div', { class: 'pilha pilha--compacta' }, a.areas.map((area) =>
            el('div', { class: 'linha-item' }, [
              el('div', {}, [
                el('strong', {}, area.nome),
                el('span', { class: 'sub mono' }, area.codigo),
              ]),
              el('span', { class: `selo selo--${area.status === 'CONCLUIDA' ? 'ok' : 'info'}` },
                area.status === 'CONCLUIDA' ? 'Concluída' : 'Pendente'),
            ]))),
      podeEditar ? el('div', { class: 'aud-det__areas-acoes' }, [
        podeCriar ? el('button', {
          class: 'btn btn--secundario btn--pequeno', type: 'button',
          onclick: () => this.#abrirNovaArea(a),
        }, 'Adicionar área') : null,
        podeCriar && temAreasProprias && !areasJaProntas(a.id) ? el('button', {
          class: 'btn btn--secundario btn--pequeno', type: 'button', onclick: acoesGuia.areasProntas,
        }, [icone('confirmar', { tamanho: 14 }), ' Áreas prontas']) : null,
        !a.usa_areas ? el('button', {
          class: 'btn btn--secundario btn--pequeno', type: 'button', onclick: acoesGuia.dividirEmAreas,
        }, 'Dividir em áreas') : null,
      ]) : null,
    ]);
  }

  #abrirNovaArea(a) {
    const nome = campoTexto({ rotulo: 'Nome da área', nome: 'nome', obrigatorio: true });
    const codigo = campoTexto({
      rotulo: 'Código', nome: 'codigo', obrigatorio: true, maxlength: 20,
      dica: 'Ex.: DEPOSITO, VITRINE, ERP.',
    });

    abrirModal({
      titulo: 'Nova área',
      conteudo: el('div', { class: 'formulario' }, [nome.elemento, codigo.elemento]),
      acoes: [
        { rotulo: 'Cancelar' },
        {
          rotulo: 'Adicionar',
          classe: 'btn--primario',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            try {
              await auditorias.criarArea(a.id, { nome: nome.valor(), codigo: codigo.valor() });
              toast.sucesso('Área adicionada.');
              fechar();
              await this.#carregar();
            } catch (erro) {
              codigo.definirErro(mensagemDoErro(erro, 'Não foi possível adicionar.'));
            }
          },
        },
      ],
    });
  }

  #renderHistorico(a) {
    const secao = el('section', { class: 'cartao aud-det__card' }, [
      el('h2', { class: 'cartao__titulo' }, 'Histórico de status'),
      el('p', { class: 'sub' }, 'Carregando…'),
    ]);

    auditorias.historico(a.id).then(({ data: linhas }) => {
      limpar(secao);
      secao.append(el('h2', { class: 'cartao__titulo' }, 'Histórico de status'));

      if (!linhas.length) {
        secao.append(el('p', { class: 'sub' }, 'Sem movimentações.'));
        return;
      }

      secao.append(
        el('ol', { class: 'linha-tempo' }, linhas.map((h) =>
          el('li', { class: 'linha-tempo__item' }, [
            el('span', { class: `selo selo--${grupoStatus(h.status_novo)}` },
              rotuloStatus(h.status_novo)),
            el('div', {}, [
              el('span', { class: 'sub' },
                `${dataHora(h.created_at)}${h.usuario ? ` · ${h.usuario.nome}` : ''}`),
              h.motivo ? el('p', { class: 'linha-tempo__motivo' }, h.motivo) : null,
            ]),
          ]))),
      );
    }).catch(() => {
      limpar(secao);
      secao.append(
        el('h2', { class: 'cartao__titulo' }, 'Histórico de status'),
        el('p', { class: 'sub' }, 'Não foi possível carregar o histórico.'),
      );
    });

    return secao;
  }
}
