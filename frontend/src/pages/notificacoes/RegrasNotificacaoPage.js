import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { el, anexar, limpar } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import { blocoSkeleton } from '../../components/ui/Skeleton.js';
import { interruptor } from '../../components/ui/interruptor.js';
import { abas } from '../../components/ui/Abas.js';
import { abrirModal, confirmar } from '../../components/ui/Modal.js';
import { campoTexto, campoSelecao } from '../../components/ui/campos.js';
import toast from '../../components/ui/Toast.js';
import { mensagemDoErro } from '../../services/erros.js';
import notificacaoApi from '../../services/api/notificacaoApi.js';
import usuariosApi from '../../services/api/usuariosApi.js';
import { montarPacotes } from '../../components/notificacoes/PacotesPerfil.js';
import { ROTULO_PRIORIDADE, COR_PRIORIDADE } from '../../components/notificacoes/comuns.js';

const ROTULO_CANAL = Object.freeze({ PUSH: 'Push', EMAIL: 'E-mail', WHATSAPP: 'WhatsApp' });

// Ícone de cada grupo na lista de eventos.
const ICONE_GRUPO = Object.freeze({
  Auditorias: 'auditoria', Contagem: 'camera', Setores: 'loja', Divergências: 'alerta',
  Encerramento: 'confirmar', Prazos: 'data', 'Estoque e importação': 'produto',
  Usuários: 'usuarios', Sistema: 'configuracoes',
});

const ROTULO_ALVO_TIPO = Object.freeze({
  PERFIL: 'Perfil',
  USUARIO: 'Usuário específico',
  PARTICIPANTE: 'Participante da auditoria',
  RELACAO: 'Relação com o evento',
});

const ROTULO_PAPEL_PARTICIPANTE = Object.freeze({
  GESTOR: 'Gestor (participante)',
  AUDITOR: 'Auditor (participante)',
  RESPONSAVEL_LOJA: 'Responsável da loja',
  OBSERVADOR: 'Observador',
});

/**
 * Regras de envio — "evento → quem recebe → canal", a fonte de verdade
 * administrativa (aba nova, não uma segunda central: a caixa de entrada
 * continua em `/notificacoes` e "o que eu recebo" em
 * `/preferencias-notificacoes`).
 *
 * Estrutura: navegação por grupo à esquerda (acordeão + busca), painel do
 * evento selecionado à direita — nome amigável, descrição de quando
 * dispara, a tabela de alvos configurados com os três canais e um botão
 * para adicionar um alvo novo. Uma sub-aba de Envios mostra o histórico
 * administrativo (destino mascarado, por LGPD).
 */
export default class RegrasNotificacaoPage extends PaginaAutenticada {
  #corpo = null;
  #dados = null;
  #perfis = null;
  #buscaTermo = '';
  #filtro = 'todos';
  #gruposAbertos = new Set();
  #codigoSelecionado = null;
  #visao = 'eventos'; // 'eventos' | 'pacotes'
  #alvoPacote = null;
  #abaDetalhe = 'regras'; // 'regras' | 'envios'
  #envios = null;
  #enviosCarregando = false;

  get titulo() {
    return 'Regras de envio';
  }

  get subtitulo() {
    return 'Para cada evento, quem recebe e por quais canais — Push, e-mail e WhatsApp.';
  }

  renderConteudo() {
    this.#corpo = el('div', { class: 'pilha regras-pagina' }, this.#renderSkeleton());
    return this.#corpo;
  }

  #renderSkeleton() {
    return el('div', { class: 'regras-layout', 'aria-busy': 'true' }, [
      el('div', { class: 'cartao' }, Array.from({ length: 6 }, () =>
        blocoSkeleton({ altura: '1.5rem', largura: '100%' }))),
      el('div', { class: 'cartao' }, Array.from({ length: 4 }, () =>
        blocoSkeleton({ altura: '2rem', largura: '100%' }))),
    ]);
  }

  async aoMontar() {
    await this.#carregar();
  }

  async #carregar() {
    try {
      const [dados, perfis] = await Promise.all([
        notificacaoApi.listarRegras(),
        usuariosApi.listarPerfis(),
      ]);
      this.#dados = dados;
      this.#perfis = perfis.data ?? perfis;
      if (!this.#codigoSelecionado) {
        const primeiroGrupo = dados.grupos[0];
        this.#codigoSelecionado = primeiroGrupo?.eventos[0]?.codigo ?? null;
        if (primeiroGrupo) this.#gruposAbertos.add(primeiroGrupo.grupo);
      }
      this.#renderizar();
    } catch (erro) {
      this.#renderErro(erro);
    }
  }

  #renderErro(erro) {
    limpar(this.#corpo);
    anexar(this.#corpo, [
      el('section', { class: 'cartao central-erro' }, [
        icone('alerta', { tamanho: 32, classe: 'central-erro__icone' }),
        el('div', {}, [
          el('h2', { class: 'cartao__titulo' }, 'Não foi possível carregar as regras de envio'),
          el('p', { class: 'texto-suave' },
            mensagemDoErro(erro, 'Tente novamente em alguns instantes.')),
        ]),
        el('button', {
          class: 'btn btn--primario', type: 'button', onclick: () => this.#carregar(),
        }, 'Tentar novamente'),
      ]),
    ]);
  }

  // --- navegação: grupos + busca ------------------------------------------

  #eventoAtual() {
    for (const grupo of this.#dados.grupos) {
      const evento = grupo.eventos.find((e) => e.codigo === this.#codigoSelecionado);
      if (evento) return evento;
    }
    return null;
  }

  // Filtros rápidos (com contagem) e busca; ambos valem juntos.
  static #FILTROS = [
    ['todos', 'Todos', () => true],
    ['email', 'Com e-mail', (e) => e.regras.some((r) => r.canais.EMAIL)],
    ['sem', 'Sem destinatário', (e) => e.regras.length === 0],
    ['critico', 'Críticos', (e) => e.prioridade === 'CRITICA'],
  ];

  #todosEventos() {
    return this.#dados.grupos.flatMap((g) => g.eventos);
  }

  #eventoVisivel(evento) {
    const [, , regra] = RegrasNotificacaoPage.#FILTROS.find(([c]) => c === this.#filtro);
    if (!regra(evento)) return false;
    if (!this.#buscaTermo) return true;
    const termo = this.#buscaTermo.toLowerCase();
    return evento.nome.toLowerCase().includes(termo)
      || evento.descricaoDisparo.toLowerCase().includes(termo);
  }

  #grupoFiltrado(grupo) {
    return grupo.eventos.filter((e) => this.#eventoVisivel(e));
  }

  #filtrosEl = null;

  #renderFiltros() {
    if (!this.#filtrosEl) {
      this.#filtrosEl = el('div', { class: 'rn-filtros', role: 'group', 'aria-label': 'Filtrar eventos' });
    }
    limpar(this.#filtrosEl);
    const todos = this.#todosEventos();
    for (const [chave, rotulo, regra] of RegrasNotificacaoPage.#FILTROS) {
      this.#filtrosEl.append(el('button', {
        type: 'button', class: 'rn-filtro', 'aria-pressed': String(this.#filtro === chave),
        onclick: () => {
          this.#filtro = chave;
          this.#renderFiltros();
          this.#renderListaGrupos();
        },
      }, [rotulo, el('span', { class: 'rn-filtro__n' }, String(todos.filter(regra).length))]));
    }
    return this.#filtrosEl;
  }

  /** Depois de ligar/desligar um canal: filtros, etiquetas e resumos da lista acompanham. */
  #atualizarNav() {
    this.#renderFiltros();
    this.#renderListaGrupos();
  }

  #renderNav() {
    const busca = campoTexto({
      rotulo: 'Buscar evento', nome: 'busca', valor: this.#buscaTermo,
      placeholder: 'Ex.: finalizada, prazo, divergência',
    });
    busca.elemento.classList.add('regras-busca');
    busca.input.oninput = () => {
      this.#buscaTermo = busca.input.value;
      this.#renderListaGrupos();
    };
    busca.elemento.querySelector('label').classList.add('sr-only');

    const lista = el('div', { class: 'rn-grupos' });
    this.#listaGruposEl = lista;
    this.#renderListaGrupos();

    return el('nav', { class: 'cartao regras-nav rn-nav', 'aria-label': 'Eventos por grupo' }, [
      busca.elemento,
      lista,
    ]);
  }

  #listaGruposEl = null;

  #renderListaGrupos() {
    if (!this.#listaGruposEl) return;
    limpar(this.#listaGruposEl);
    // Com busca ou filtro ativo, os grupos com resultado abrem sozinhos: nada fica escondido
    // atrás de um acordeão fechado.
    const filtrando = this.#buscaTermo.trim() !== '' || this.#filtro !== 'todos';

    const blocos = this.#dados.grupos.map((grupo) => {
      const visiveis = this.#grupoFiltrado(grupo);
      if (!visiveis.length) return null;

      const aberto = filtrando || this.#gruposAbertos.has(grupo.grupo);
      const comEmail = grupo.eventos.filter((e) => e.regras.some((r) => r.canais.EMAIL)).length;
      const semDestino = grupo.eventos.filter((e) => e.regras.length === 0).length;

      const cabecalho = el('button', {
        class: 'rn-grupo__cab',
        type: 'button',
        'aria-expanded': String(aberto),
        onclick: () => {
          if (this.#gruposAbertos.has(grupo.grupo)) this.#gruposAbertos.delete(grupo.grupo);
          else this.#gruposAbertos.add(grupo.grupo);
          this.#renderListaGrupos();
        },
      }, [
        el('span', { class: 'rn-grupo__icone' }, icone(ICONE_GRUPO[grupo.grupo] ?? 'notificacao', { tamanho: 18 })),
        el('span', { class: 'rn-grupo__nome' }, [
          grupo.grupo,
          el('span', { class: 'rn-grupo__qtd' }, `${grupo.eventos.length} eventos`),
        ]),
        el('span', { class: 'rn-grupo__resumo' }, [
          comEmail ? el('span', { class: 'rn-chip rn-chip--email' }, `E-mail em ${comEmail}`) : null,
          semDestino ? el('span', { class: 'rn-chip rn-chip--aviso' }, `${semDestino} sem destinatário`) : null,
        ]),
        el('span', { class: 'rn-grupo__seta' }, icone('avancar', { tamanho: 16 })),
      ]);

      return el('section', { class: 'rn-grupo' }, [
        cabecalho,
        aberto ? el('div', { class: 'rn-grupo__corpo' }, this.#subgrupos(visiveis)) : null,
      ]);
    }).filter(Boolean);

    anexar(this.#listaGruposEl, blocos.length ? blocos : [
      el('p', { class: 'campo-dica' }, 'Nenhum evento encontrado.'),
    ]);
  }

  /** Eventos visíveis do grupo, repartidos nos subgrupos (na ordem em que aparecem no catálogo). */
  #subgrupos(eventos) {
    const porSub = new Map();
    for (const evento of eventos) {
      const chave = evento.subgrupo ?? '';
      if (!porSub.has(chave)) porSub.set(chave, []);
      porSub.get(chave).push(evento);
    }
    return [...porSub].map(([titulo, evs]) => el('div', { class: 'rn-sub' }, [
      titulo ? el('div', { class: 'rn-sub__titulo' }, titulo) : null,
      ...evs.map((e) => this.#linkEvento(e)),
    ]));
  }

  #linkEvento(evento) {
    const selecionado = evento.codigo === this.#codigoSelecionado;
    const quem = evento.regras.map((r) => this.#rotuloAlvo(r, evento));
    const resumoQuem = quem.length === 0
      ? 'Só no sino do sistema'
      : `${quem.slice(0, 2).join(', ')}${quem.length > 2 ? ` +${quem.length - 2}` : ''}`;
    const ativos = ['EMAIL', 'PUSH', 'WHATSAPP'].filter((c) => evento.regras.some((r) => r.canais[c]));

    return el('button', {
      class: `rn-ev rn-ev--${String(evento.prioridade).toLowerCase()}`,
      type: 'button',
      'aria-current': String(selecionado),
      title: `Prioridade ${ROTULO_PRIORIDADE[evento.prioridade] ?? ''}`,
      onclick: () => {
        this.#codigoSelecionado = evento.codigo;
        this.#abaDetalhe = 'regras';
        this.#renderListaGrupos();
        this.#renderDetalhe();
      },
    }, [
      el('span', { class: 'rn-ev__texto' }, [
        el('span', { class: 'rn-ev__nome' }, evento.nome),
        el('span', { class: `rn-ev__quem${quem.length ? '' : ' rn-ev__quem--vazio'}` }, resumoQuem),
      ]),
      el('span', { class: 'rn-ev__canais' }, ativos.map((c) =>
        el('span', { class: `rn-canal rn-canal--${c.toLowerCase()}` }, ROTULO_CANAL[c]))),
    ]);
  }

  // --- painel do evento -----------------------------------------------------

  #painelDetalheEl = null;

  #renderDetalhePainel() {
    const painel = el('div', { class: 'cartao regras-detalhe' });
    this.#painelDetalheEl = painel;
    this.#renderDetalhe();
    return painel;
  }

  #renderDetalhe() {
    if (!this.#painelDetalheEl) return;
    limpar(this.#painelDetalheEl);

    const evento = this.#eventoAtual();
    if (!evento) {
      anexar(this.#painelDetalheEl, el('p', { class: 'campo-dica' }, 'Selecione um evento à esquerda.'));
      return;
    }

    anexar(this.#painelDetalheEl, [
      el('header', {}, [
        el('div', { style: { display: 'flex', alignItems: 'center', gap: 'var(--e-2)', flexWrap: 'wrap' } }, [
          el('h2', { class: 'cartao__titulo', style: { margin: 0 } }, evento.nome),
          el('span', { class: `selo selo--${COR_PRIORIDADE[evento.prioridade]}` },
            ROTULO_PRIORIDADE[evento.prioridade]),
          evento.obrigatorio
            ? el('span', { class: 'preferencia-evento__obrigatorio' }, [
                icone('senha', { tamanho: 12 }), ' Crítico — sempre precisa de ao menos um destinatário',
              ])
            : null,
        ]),
        el('p', { class: 'campo-dica' }, evento.descricaoDisparo),
      ]),
      this.#abasDetalhe(evento),
      this.#abaDetalhe === 'regras' ? this.#painelRegras(evento) : this.#painelEnvios(evento),
    ]);
  }

  // Abas de verdade (trocam o painel inteiro), não filtro — por isso o
  // componente de tablist, e não as pílulas `aria-pressed` da caixa de entrada.
  #abasDetalhe(evento) {
    return abas({
      rotulo: 'Detalhe do evento',
      ativa: this.#abaDetalhe,
      itens: [
        { chave: 'regras', rotulo: 'Destinatários e canais' },
        { chave: 'envios', rotulo: 'Envios' },
      ],
      aoTrocar: (chave) => {
        this.#abaDetalhe = chave;
        if (chave === 'envios') this.#carregarEnvios(evento.codigo);
        this.#renderDetalhe();
        this.elemento?.querySelector(`#aba-${chave}`)?.focus();
      },
    });
  }

  // --- aba: destinatários e canais -------------------------------------------

  #painelRegras(evento) {
    const avisosCanal = ['PUSH', 'EMAIL', 'WHATSAPP']
      .filter((canal) => !this.#dados.canais[canal]?.disponivelNoAmbiente)
      .map((canal) => el('p', { class: 'aviso aviso--atencao' },
        `${ROTULO_CANAL[canal]} está indisponível neste ambiente — regras que concedem `
        + `este canal não terão efeito até ele ser configurado.`));

    const tabela = evento.regras.length
      ? this.#tabelaAlvos(evento)
      : el('p', { class: 'campo-dica' }, 'Nenhum destinatário configurado para este evento ainda.');

    return el('div', { class: 'pilha' }, [
      ...avisosCanal,
      tabela,
      el('button', {
        class: 'btn btn--secundario', type: 'button',
        onclick: () => this.#abrirModalAdicionar(evento),
      }, [icone('adicionar', { tamanho: 14 }), ' Adicionar destinatário']),
    ]);
  }

  #rotuloAlvo(regra, evento = this.#eventoAtual()) {
    if (regra.alvoTipo === 'PERFIL') {
      return this.#perfis?.find((p) => p.codigo === regra.alvoValor)?.nome ?? regra.alvoValor;
    }
    if (regra.alvoTipo === 'PARTICIPANTE') {
      return ROTULO_PAPEL_PARTICIPANTE[regra.alvoValor] ?? regra.alvoValor;
    }
    if (regra.alvoTipo === 'RELACAO') {
      return evento?.relacoes.find((r) => r.campo === regra.alvoValor)?.rotulo ?? regra.alvoValor;
    }
    // USUARIO: mostra o id — o nome exigiria buscar cada usuário à parte;
    // o modal de adicionar já resolve por busca de nome/e-mail.
    return `Usuário #${regra.alvoValor}`;
  }

  #tabelaAlvos(evento) {
    return el('table', { class: 'regras-tabela-alvos' }, [
      el('thead', {}, el('tr', {}, [
        el('th', {}, 'Destinatário'),
        el('th', {}, 'Tipo'),
        ...Object.values(ROTULO_CANAL).map((rotulo) => el('th', {}, rotulo)),
        el('th', {}, ''),
      ])),
      el('tbody', {}, evento.regras.map((regra) => el('tr', {}, [
        el('td', {}, this.#rotuloAlvo(regra)),
        el('td', { class: 'campo-dica' }, ROTULO_ALVO_TIPO[regra.alvoTipo] ?? regra.alvoTipo),
        el('td', {}, interruptor({
          ligado: regra.canais.PUSH,
          aoSalvar: (v) => this.#salvarCanal(regra, 'canalPush', v),
        })),
        el('td', {}, interruptor({
          ligado: regra.canais.EMAIL,
          aoSalvar: (v) => this.#salvarCanal(regra, 'canalEmail', v),
        })),
        el('td', {}, interruptor({
          ligado: regra.canais.WHATSAPP,
          aoSalvar: (v) => this.#salvarCanal(regra, 'canalWhatsapp', v),
        })),
        el('td', {}, el('button', {
          class: 'botao-icone', type: 'button', title: 'Remover',
          onclick: () => this.#removerRegra(regra),
        }, icone('excluir', { tamanho: 14, rotulo: 'Remover' }))),
      ]))),
    ]);
  }

  async #salvarCanal(regra, chave, valor) {
    try {
      await notificacaoApi.atualizarRegra(regra.id, { [chave]: valor });
      regra.canais[chave === 'canalPush' ? 'PUSH' : chave === 'canalEmail' ? 'EMAIL' : 'WHATSAPP'] = valor;
      this.#atualizarNav();
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível salvar o canal.'));
      throw erro;
    }
  }

  async #removerRegra(regra) {
    const ok = await confirmar({
      titulo: 'Remover destinatário',
      mensagem: `Remover "${this.#rotuloAlvo(regra)}" deste evento? A pessoa/perfil deixa de receber por todos os canais.`,
      rotuloConfirmar: 'Remover',
      perigo: true,
    });
    if (!ok) return;

    try {
      await notificacaoApi.removerRegra(regra.id);
      toast.sucesso('Destinatário removido.');
      await this.#carregar();
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível remover.'));
    }
  }

  #abrirModalAdicionar(evento) {
    const opcoesAlvoTipo = [
      { valor: 'PERFIL', rotulo: 'Perfil' },
      { valor: 'USUARIO', rotulo: 'Usuário específico' },
      { valor: 'PARTICIPANTE', rotulo: 'Participante da auditoria' },
      ...(evento.relacoes.length ? [{ valor: 'RELACAO', rotulo: 'Relação com o evento' }] : []),
    ];

    const campoTipo = campoSelecao({
      rotulo: 'Tipo de destinatário', nome: 'alvoTipo', opcoes: opcoesAlvoTipo, obrigatorio: true,
    });

    const areaValor = el('div', {});
    const trocarCampoValor = () => {
      limpar(areaValor);
      anexar(areaValor, this.#campoAlvoValor(campoTipo.input.value, evento));
    };
    campoTipo.input.onchange = trocarCampoValor;

    const push = campoCheckboxSimples('Push');
    const emailC = campoCheckboxSimples('E-mail');
    const whats = campoCheckboxSimples('WhatsApp');

    trocarCampoValor();

    abrirModal({
      titulo: 'Adicionar destinatário',
      conteudo: el('div', { class: 'formulario' }, [
        campoTipo.elemento,
        areaValor,
        el('div', {}, [
          el('span', { class: 'rotulo' }, 'Canais'),
          el('div', { style: { display: 'flex', gap: 'var(--e-3)', marginTop: 'var(--e-2)' } }, [
            push.elemento, emailC.elemento, whats.elemento,
          ]),
        ]),
      ]),
      acoes: [
        { rotulo: 'Cancelar', classe: 'btn--secundario' },
        {
          rotulo: 'Adicionar',
          classe: 'btn--primario',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            const alvoValorEl = areaValor.querySelector('[data-alvo-valor]');
            const alvoValor = alvoValorEl?.value?.trim();
            if (!alvoValor) {
              toast.erro('Selecione ou informe o destinatário.');
              return;
            }
            if (!push.input.checked && !emailC.input.checked && !whats.input.checked) {
              toast.erro('Selecione ao menos um canal.');
              return;
            }
            try {
              await notificacaoApi.criarRegra({
                tipoCodigo: evento.codigo,
                alvoTipo: campoTipo.input.value,
                alvoValor,
                canalPush: push.input.checked,
                canalEmail: emailC.input.checked,
                canalWhatsapp: whats.input.checked,
              });
              toast.sucesso('Destinatário adicionado.');
              fechar();
              await this.#carregar();
            } catch (erro) {
              toast.erro(mensagemDoErro(erro, 'Não foi possível adicionar.'));
            }
          },
        },
      ],
    });
  }

  #campoAlvoValor(alvoTipo, evento) {
    if (alvoTipo === 'PERFIL') {
      const select = el('select', { class: 'campo', 'data-alvo-valor': '' },
        (this.#perfis ?? []).map((p) => el('option', { value: p.codigo }, p.nome)));
      return el('div', { class: 'campo-grupo' }, [
        el('label', { class: 'rotulo' }, 'Perfil'), select,
      ]);
    }
    if (alvoTipo === 'PARTICIPANTE') {
      const select = el('select', { class: 'campo', 'data-alvo-valor': '' },
        Object.entries(ROTULO_PAPEL_PARTICIPANTE).map(([v, r]) => el('option', { value: v }, r)));
      return el('div', { class: 'campo-grupo' }, [
        el('label', { class: 'rotulo' }, 'Papel na auditoria'), select,
      ]);
    }
    if (alvoTipo === 'RELACAO') {
      const select = el('select', { class: 'campo', 'data-alvo-valor': '' },
        evento.relacoes.map((r) => el('option', { value: r.campo }, r.rotulo)));
      return el('div', { class: 'campo-grupo' }, [
        el('label', { class: 'rotulo' }, 'Relação'), select,
      ]);
    }
    // USUARIO: busca por nome/e-mail, com resultado clicável que preenche o id.
    return this.#campoBuscaUsuario();
  }

  #campoBuscaUsuario() {
    const oculto = el('input', { type: 'hidden', 'data-alvo-valor': '' });
    const input = el('input', { class: 'campo', placeholder: 'Buscar por nome ou e-mail…', type: 'search' });
    const resultado = el('div', { class: 'campo-dica' });
    let tempo = null;

    input.oninput = () => {
      oculto.value = '';
      resultado.textContent = '';
      if (tempo) clearTimeout(tempo);
      const termo = input.value.trim();
      if (termo.length < 2) return;
      tempo = setTimeout(async () => {
        try {
          const r = await usuariosApi.listar({ q: termo, limite: 8 });
          const lista = r.data ?? r;
          limpar(resultado);
          anexar(resultado, lista.length
            ? lista.map((u) => el('button', {
                type: 'button',
                class: 'regras-evento-link',
                onclick: () => {
                  oculto.value = String(u.id);
                  input.value = `${u.nome} (${u.email})`;
                  limpar(resultado);
                },
              }, `${u.nome} — ${u.email}`))
            : [el('span', {}, 'Nenhum usuário encontrado.')]);
        } catch {
          // busca é conveniência; falha silenciosa não bloqueia o formulário
        }
      }, 300);
    };

    return el('div', { class: 'campo-grupo' }, [
      el('label', { class: 'rotulo' }, 'Usuário'), input, resultado, oculto,
    ]);
  }

  // --- aba: envios (histórico administrativo, destino mascarado) ------------

  async #carregarEnvios(tipoCodigo) {
    this.#enviosCarregando = true;
    this.#renderDetalhe();
    try {
      const r = await notificacaoApi.listarEnvios({ tipo: tipoCodigo, limite: 50 });
      this.#envios = r.data ?? r;
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível carregar o histórico de envios.'));
      this.#envios = [];
    } finally {
      this.#enviosCarregando = false;
      this.#renderDetalhe();
    }
  }

  #painelEnvios() {
    if (this.#enviosCarregando) {
      return el('div', {}, Array.from({ length: 3 }, () => blocoSkeleton({ altura: '2rem' })));
    }
    if (!this.#envios?.length) {
      return el('p', { class: 'campo-dica' }, 'Nenhum envio registrado para este evento ainda.');
    }

    return el('table', { class: 'regras-tabela-alvos' }, [
      el('thead', {}, el('tr', {}, [
        el('th', {}, 'Quando'), el('th', {}, 'Destinatário'), el('th', {}, 'Canal'),
        el('th', {}, 'Status'), el('th', {}, 'Destino'),
      ])),
      el('tbody', {}, this.#envios.map((linha) => el('tr', {}, [
        el('td', { class: 'campo-dica' }, new Date(linha.createdAt).toLocaleString('pt-BR')),
        el('td', {}, linha.destinatarioNome),
        el('td', {}, linha.canal ?? '—'),
        el('td', {}, el('span', { class: `selo selo--${this.#corSituacaoEnvio(linha.status)}` },
          linha.status ?? '—')),
        el('td', { class: 'campo-dica' }, linha.destinoMascarado ?? '—'),
      ]))),
    ]);
  }

  #corSituacaoEnvio(status) {
    if (status === 'ENVIADA') return 'ok';
    if (status === 'FALHOU') return 'critico';
    if (status === 'DESCARTADA') return 'neutro';
    return 'medio';
  }

  #renderizar() {
    limpar(this.#corpo);
    const seletorVisao = abas({
      rotulo: 'Forma de configurar',
      ativa: this.#visao,
      itens: [
        { chave: 'eventos', rotulo: 'Por evento' },
        { chave: 'pacotes', rotulo: 'Pacotes de e-mail por perfil' },
      ],
      aoTrocar: (chave) => { this.#visao = chave; this.#renderizar(); },
    });
    if (this.#visao === 'pacotes') {
      anexar(this.#corpo, [
        seletorVisao,
        montarPacotes({
          dados: this.#dados,
          perfis: this.#perfis ?? [],
          alvoAtual: this.#alvoPacote,
          aoTrocarAlvo: (alvo) => { this.#alvoPacote = alvo; this.#renderizar(); },
          aoRecarregar: () => this.#carregar(),
        }),
      ]);
      return;
    }
    anexar(this.#corpo, [
      seletorVisao,
      this.#renderFiltros(),
      el('div', { class: 'regras-layout' }, [
        this.#renderNav(),
        this.#renderDetalhePainel(),
      ]),
    ]);
  }
}

/** Checkbox simples, sem `campoCheckbox` (que monta rótulo grande de mais para caber em linha). */
function campoCheckboxSimples(rotulo) {
  const input = el('input', { type: 'checkbox', class: 'campo-check' });
  const label = el('label', { class: 'rotulo rotulo--inline' }, [input, ` ${rotulo}`]);
  return { elemento: label, input };
}
