import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { abrirModal } from '../../components/ui/Modal.js';
import { campoArea, campoSelecao, campoTexto, aplicarErrosDaApi } from '../../components/ui/campos.js';
import { interruptor } from '../../components/ui/interruptor.js';
import { icone } from '../../components/ui/icones.js';
import { el } from '../../utils/dom.js';
import { configuracoes, lojas, regionais } from '../../services/api/cadastroApi.js';
import { listarTudo } from '../../services/api/listagemCompleta.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import { ErroHttp } from '../../services/http.js';
import { mensagemDoErro } from '../../services/erros.js';
import { abrirEditorPesos } from './editorPesos.js';
import { abrirEditorLista } from './editorLista.js';
import { ENUMS, CAMPOS_PESOS, LISTAS_CONHECIDAS, categoriaDe, rotuloDe, unidadeDe } from './rotulos.js';

/**
 * Parâmetros da justificativa da loja, das evidências e da aprovação: o fluxo saiu
 * do sistema em 18/11/2026. Seguem no catálogo do servidor (código antigo ainda os
 * lê), mas não aparecem mais para edição.
 */
const PREFIXOS_OCULTOS = ['justificativa.', 'evidencia.', 'aprovacao.'];
const CHAVES_OCULTAS = new Set(['notificacao.dias_justificativa_pendente', 'notificacao.dias_aprovacao_pendente']);
const parametroOculto = (chave) => CHAVES_OCULTAS.has(chave) || PREFIXOS_OCULTOS.some((p) => chave.startsWith(p));

/**
 * Tela administrativa de parâmetros do sistema.
 *
 * O catálogo (37 chaves) e as regras de herança/validação/audit log são os
 * mesmos de sempre (`services/api/cadastroApi.js` → `GET/PUT /configuracoes`);
 * só a apresentação mudou: agrupamento por categoria com navegação lateral,
 * rótulos amigáveis (`rotulos.js`) e um controle por tipo em vez de uma
 * tabela crua com tipo/valor/origem em colunas.
 */
export default class ConfiguracoesPage extends PaginaAutenticada {
  #escopoTipo = 'GLOBAL';
  #escopoId = '';
  #listas = { regionais: [], lojas: [] };
  #linhas = [];
  #categoriaAtiva = null;
  #termoBusca = '';
  #carregando = true;

  #nav = null;
  #painel = null;
  #podeEditar = sessao.pode('configuracao.editar');

  get titulo() {
    return 'Configurações';
  }

  get subtitulo() {
    return 'Defina parâmetros e regras de funcionamento do Sistema de Auditoria.';
  }

  renderConteudo() {
    this.#nav = el('nav', { class: 'config-nav', 'aria-label': 'Categorias de configuração' });
    this.#painel = el('div', { class: 'config-painel' });

    const raiz = el('div', { class: 'config-pagina' }, [
      el('div', { class: 'config-barra' }, [
        this.#renderBusca(),
        this.#renderSeletorEscopo(),
      ]),
      el('p', { class: 'config-aviso' }, this.#textoAvisoEscopo()),
      el('div', { class: 'config-layout' }, [this.#nav, this.#painel]),
    ]);

    this.#carregar();
    return raiz;
  }

  async aoMontar() {
    try {
      const [r, l] = await Promise.all([regionais.listar(), listarTudo(lojas.listar).then((data) => ({ data }))]);
      this.#listas = { regionais: r.data, lojas: l.data };
      this.#atualizarSelectEscopoId();
    } catch {
      // O seletor de regional/loja segue vazio; escopo global continua usável.
    }
  }

  // --- carregamento -----------------------------------------------------

  async #carregar() {
    this.#carregando = true;
    this.#renderNav();
    this.#renderPainel();

    try {
      this.#linhas = await this.#carregarLinhas();
    } catch (erro) {
      this.#painel.replaceChildren(
        el('p', { class: 'tabela__erro' }, mensagemDoErro(erro, 'Não foi possível carregar as configurações.')),
      );
      this.#carregando = false;
      return;
    }

    this.#carregando = false;
    if (!this.#categoriaAtiva || !this.#categorias().includes(this.#categoriaAtiva)) {
      this.#categoriaAtiva = this.#categorias()[0] ?? null;
    }
    this.#renderNav();
    this.#renderPainel();
  }

  async #carregarLinhas() {
    const catalogo = (await configuracoes.listar({ escopo_tipo: 'GLOBAL' })).data;

    if (this.#escopoTipo === 'GLOBAL') {
      return catalogo.map((c) => ({ ...c, definido_aqui: true }));
    }

    const doEscopo = this.#escopoId
      ? (await configuracoes.listar({ escopo_tipo: this.#escopoTipo, escopo_id: this.#escopoId })).data
      : [];
    const porChave = new Map(doEscopo.map((c) => [c.chave, c]));

    return catalogo.map((c) => {
      const override = porChave.get(c.chave);
      return override ? { ...override, definido_aqui: true } : { ...c, definido_aqui: false };
    });
  }

  // --- derivados ----------------------------------------------------------

  #linhasFiltradas() {
    const termo = this.#termoBusca.trim().toLowerCase();
    const visiveis = this.#linhas.filter((c) => !parametroOculto(c.chave));
    if (!termo) return visiveis;
    return visiveis.filter((c) =>
      rotuloDe(c.chave).toLowerCase().includes(termo)
      || (c.descricao ?? '').toLowerCase().includes(termo)
      || c.chave.toLowerCase().includes(termo));
  }

  #categorias() {
    const ordem = [];
    for (const linha of this.#linhasFiltradas()) {
      const cat = categoriaDe(linha.chave);
      if (!ordem.includes(cat)) ordem.push(cat);
    }
    return ordem.sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }

  #linhasDaCategoria(categoria) {
    return this.#linhasFiltradas().filter((l) => categoriaDe(l.chave) === categoria);
  }

  // --- barra superior -------------------------------------------------------

  #renderBusca() {
    const input = el('input', {
      type: 'search',
      class: 'campo config-busca__campo',
      placeholder: 'Buscar configuração...',
      'aria-label': 'Buscar configuração',
      value: this.#termoBusca,
      oninput: (e) => {
        this.#termoBusca = e.target.value;
        this.#categoriaAtiva = null;
        this.#renderNav();
        this.#renderPainel();
      },
    });

    return el('div', { class: 'config-busca' }, [icone('buscar', { tamanho: 16, classe: 'config-busca__icone' }), input]);
  }

  #textoAvisoEscopo() {
    if (this.#escopoTipo === 'GLOBAL') {
      return 'As configurações deste nível são utilizadas como padrão. Regionais ou lojas podem possuir valores específicos.';
    }
    return `Vale só para ${this.#rotuloEscopoAtual()} — sobrescreve o valor da rede inteira onde for definido.`;
  }

  #renderSeletorEscopo() {
    const selectTipo = el('select', { class: 'campo', 'aria-label': 'Escopo' }, [
      el('option', { value: 'GLOBAL' }, 'Rede inteira'),
      el('option', { value: 'REGIONAL' }, 'Regional'),
      el('option', { value: 'LOJA' }, 'Loja'),
    ]);
    selectTipo.value = this.#escopoTipo;
    this.selectEscopoId = el('select', { class: 'campo', 'aria-label': 'Regional ou loja', hidden: this.#escopoTipo === 'GLOBAL' });

    selectTipo.addEventListener('change', () => {
      this.#escopoTipo = selectTipo.value;
      this.#escopoId = '';
      this.#atualizarSelectEscopoId();
      this.#carregar();
    });

    this.selectEscopoId.addEventListener('change', () => {
      this.#escopoId = this.selectEscopoId.value;
      this.#carregar();
    });

    return el('div', { class: 'config-escopo' }, [
      el('span', { class: 'config-escopo__rotulo' }, 'Escopo'),
      selectTipo,
      this.selectEscopoId,
    ]);
  }

  #atualizarSelectEscopoId() {
    const select = this.selectEscopoId;
    if (!select) return;
    select.replaceChildren();
    select.hidden = this.#escopoTipo === 'GLOBAL';

    if (this.#escopoTipo === 'REGIONAL') {
      select.append(
        el('option', { value: '' }, 'Selecione a regional…'),
        ...this.#listas.regionais.map((r) => el('option', { value: r.id }, r.nome)),
      );
    } else if (this.#escopoTipo === 'LOJA') {
      select.append(
        el('option', { value: '' }, 'Selecione a loja…'),
        ...this.#listas.lojas.map((l) => el('option', { value: l.id }, `${l.codigo_loja} · ${l.nome_loja}`)),
      );
    }
  }

  #rotuloEscopoAtual() {
    if (this.#escopoTipo === 'REGIONAL') {
      return this.#listas.regionais.find((r) => String(r.id) === String(this.#escopoId))?.nome ?? 'esta regional';
    }
    return this.#listas.lojas.find((l) => String(l.id) === String(this.#escopoId))?.nome_loja ?? 'esta loja';
  }

  // --- navegação lateral -----------------------------------------------------

  #renderNav() {
    if (this.#carregando) {
      this.#nav.replaceChildren(
        ...Array.from({ length: 6 }, () => el('div', { class: 'config-nav__skeleton' })),
      );
      return;
    }

    const categorias = this.#categorias();
    if (!categorias.length) {
      this.#nav.replaceChildren();
      return;
    }

    this.#nav.replaceChildren(
      ...categorias.map((cat) => {
        const qtd = this.#linhasDaCategoria(cat).length;
        return el('button', {
          type: 'button',
          class: 'config-nav__item',
          'aria-current': cat === this.#categoriaAtiva ? 'true' : null,
          onclick: () => {
            this.#categoriaAtiva = cat;
            this.#renderNav();
            this.#renderPainel();
          },
        }, [
          el('span', { class: 'config-nav__titulo' }, cat),
          el('span', { class: 'config-nav__contagem' }, String(qtd)),
        ]);
      }),
    );
  }

  // --- painel principal -----------------------------------------------------

  #renderPainel() {
    if (this.#carregando) {
      this.#painel.replaceChildren(
        el('div', { class: 'config-categoria' }, [
          el('div', { class: 'config-skeleton-linha' }),
          el('div', { class: 'config-skeleton-linha' }),
          el('div', { class: 'config-skeleton-linha' }),
        ]),
      );
      return;
    }

    const termo = this.#termoBusca.trim();
    if (termo) {
      this.#renderResultadosBusca(termo);
      return;
    }

    if (!this.#categoriaAtiva) {
      this.#painel.replaceChildren(el('p', { class: 'estado-vazio-inline' }, 'Nenhuma configuração encontrada.'));
      return;
    }

    this.#painel.replaceChildren(this.#renderBlocoCategoria(this.#categoriaAtiva));
  }

  #renderResultadosBusca(termo) {
    const categorias = this.#categorias();
    if (!categorias.length) {
      this.#painel.replaceChildren(
        el('p', { class: 'estado-vazio-inline' }, `Nenhuma configuração encontrada para "${termo}".`),
      );
      return;
    }

    this.#painel.replaceChildren(
      el('div', { class: 'pilha pilha--compacta' }, categorias.map((cat) => this.#renderBlocoCategoria(cat))),
    );
  }

  #renderBlocoCategoria(categoria) {
    const linhas = this.#linhasDaCategoria(categoria);

    return el('section', { class: 'config-categoria' }, [
      el('header', { class: 'config-categoria__topo' }, [
        el('h2', { class: 'config-categoria__titulo' }, categoria),
      ]),
      el('div', { class: 'config-lista' }, linhas.map((c) => this.#renderLinha(c))),
    ]);
  }

  #renderLinha(config) {
    return el('div', { class: 'config-linha' }, [
      el('div', { class: 'config-linha__texto' }, [
        el('strong', { class: 'config-linha__titulo' }, rotuloDe(config.chave)),
        config.descricao ? el('p', { class: 'config-linha__descricao' }, config.descricao) : null,
        el('span', { class: 'config-linha__chave codigo-tecnico' }, config.chave),
        this.#renderOrigem(config),
      ]),
      el('div', { class: 'config-linha__controle' }, [this.#renderControle(config)]),
    ]);
  }

  #renderOrigem(config) {
    if (this.#escopoTipo === 'GLOBAL') return null;
    const texto = config.definido_aqui
      ? `Sobrescrito nesta ${this.#escopoTipo === 'REGIONAL' ? 'Regional' : 'Loja'}`
      : 'Herdado da Rede inteira';
    return el('span', { class: `selo selo--${config.definido_aqui ? 'ativo' : 'neutro'} config-linha__origem` }, texto);
  }

  // --- controle por tipo -------------------------------------------------

  #renderControle(config) {
    const bloqueado = !this.#podeEditar || !config.editavel;

    if (config.tipo_dado === 'boolean') {
      return interruptor({
        ligado: Boolean(config.valor),
        bloqueado,
        titulo: !config.editavel ? 'Este parâmetro não é editável.' : null,
        aoSalvar: (novoValor) => this.#salvar(config, novoValor),
      });
    }

    if (config.tipo_dado === 'json' && LISTAS_CONHECIDAS.has(config.chave)) {
      return this.#renderBotaoEditor(config, bloqueado, () => {
        abrirEditorLista({
          chave: config.chave,
          titulo: rotuloDe(config.chave),
          valorAtual: config.valor,
          aoSalvar: (novoValor) => this.#salvar(config, novoValor),
        });
      });
    }

    if (config.tipo_dado === 'json' && CAMPOS_PESOS[config.chave]) {
      return this.#renderBotaoEditor(config, bloqueado, () => {
        abrirEditorPesos({
          chave: config.chave,
          titulo: rotuloDe(config.chave),
          valorAtual: config.valor,
          aoSalvar: (novoValor) => this.#salvar(config, novoValor),
        });
      }, 'Editar pesos');
    }

    if (config.tipo_dado === 'json') {
      return this.#renderBotaoEditor(config, bloqueado, () => this.#abrirFormularioJson(config), 'Configuração avançada');
    }

    if (config.tipo_dado === 'number') {
      return this.#renderNumero(config, bloqueado);
    }

    if (ENUMS[config.chave]) {
      return this.#renderEnum(config, bloqueado);
    }

    return this.#renderTextoInline(config, bloqueado);
  }

  #renderBotaoEditor(config, bloqueado, abrir, rotulo = 'Editar…') {
    return el('button', {
      type: 'button',
      class: 'btn btn--secundario btn--pequeno',
      disabled: bloqueado,
      onclick: abrir,
    }, rotulo);
  }

  #renderNumero(config, bloqueado) {
    const unidade = unidadeDe(config.chave);
    const input = el('input', {
      type: 'number',
      class: 'campo campo--curto',
      value: config.valor,
      disabled: bloqueado,
      onchange: (e) => {
        const numero = Number(e.target.value);
        if (e.target.value === '' || Number.isNaN(numero)) {
          e.target.value = config.valor;
          return;
        }
        this.#salvar(config, numero).catch(() => { e.target.value = config.valor; });
      },
    });
    return el('div', { class: 'config-campo-numero' }, [input, unidade ? el('span', { class: 'config-campo-numero__unidade' }, unidade) : null]);
  }

  #renderEnum(config, bloqueado) {
    const select = el('select', { class: 'campo', disabled: bloqueado }, [
      ...ENUMS[config.chave].map((o) => el('option', { value: o.valor }, o.rotulo)),
    ]);
    select.value = config.valor;
    select.addEventListener('change', () => {
      this.#salvar(config, select.value).catch(() => { select.value = config.valor; });
    });
    return select;
  }

  #renderTextoInline(config, bloqueado) {
    return this.#renderBotaoEditor(config, bloqueado, () => this.#abrirFormularioTexto(config), String(config.valor ?? '—'));
  }

  // --- formulários em modal (string livre e JSON avançado) -------------------

  #abrirFormularioTexto(config) {
    const campo = campoTexto({ rotulo: 'Valor', nome: 'valor', valor: config.valor, obrigatorio: true });
    this.#abrirModalCampo(config, campo, (bruto) => bruto);
  }

  #abrirFormularioJson(config) {
    const campo = campoArea({
      rotulo: 'Valor (JSON)', nome: 'valor', linhas: 6,
      valor: JSON.stringify(config.valor, null, 2), obrigatorio: true,
    });
    this.#abrirModalCampo(config, campo, (bruto) => {
      try {
        return JSON.parse(bruto);
      } catch {
        throw new Error('JSON inválido.');
      }
    });
  }

  #abrirModalCampo(config, campo, converter) {
    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });
    const contexto = this.#escopoTipo === 'GLOBAL'
      ? 'Vale para a rede inteira.'
      : `Vale só para ${this.#rotuloEscopoAtual()} — sobrescreve o valor global.`;

    abrirModal({
      titulo: rotuloDe(config.chave),
      largura: '32rem',
      conteudo: el('div', { class: 'formulario' }, [
        alerta,
        config.descricao ? el('p', { class: 'texto-suave' }, config.descricao) : null,
        el('p', { class: 'campo-dica' }, contexto),
        el('p', { class: 'config-linha__chave codigo-tecnico' }, config.chave),
        campo.elemento,
      ]),
      acoes: [
        { rotulo: 'Cancelar' },
        {
          rotulo: 'Salvar',
          classe: 'btn--primario',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            let valor;
            try {
              valor = converter(campo.valor());
            } catch (erroLeitura) {
              campo.definirErro(erroLeitura.message);
              return;
            }

            try {
              await this.#salvar(config, valor);
              fechar();
            } catch (erro) {
              if (erro instanceof ErroHttp && aplicarErrosDaApi(erro, { valor: campo })) {
                alerta.hidden = true;
                return;
              }
              alerta.textContent = mensagemDoErro(erro, 'Não foi possível concluir a operação.');
              alerta.hidden = false;
            }
          },
        },
      ],
    });
  }

  // --- persistência -----------------------------------------------------

  async #salvar(config, valor) {
    if (this.#escopoTipo !== 'GLOBAL' && !this.#escopoId) {
      toast.aviso('Selecione uma regional ou loja antes de definir um parâmetro específico.');
      throw new Error('Escopo não selecionado.');
    }

    const dados = { valor };
    if (this.#escopoTipo !== 'GLOBAL') {
      dados.escopo_tipo = this.#escopoTipo;
      dados.escopo_id = this.#escopoId;
    }

    await configuracoes.definir(config.chave, dados);
    toast.sucesso('Configurações atualizadas com sucesso.');
    await this.#carregar();
  }
}
