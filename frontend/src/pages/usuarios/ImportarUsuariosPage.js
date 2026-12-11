import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { abrirModal, confirmar } from '../../components/ui/Modal.js';
import { abrirDrawer } from '../../components/ui/Drawer.js';
import { campoTexto, aplicarErrosDaApi } from '../../components/ui/campos.js';
import { icone } from '../../components/ui/icones.js';
import { el, limpar } from '../../utils/dom.js';
import { inteiro } from '../../utils/format.js';
import usuariosApi, { importacaoUsuarios } from '../../services/api/usuariosApi.js';
import toast from '../../components/ui/Toast.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * Importação em massa de usuários, em quatro passos.
 *
 *   1. Arquivo    — escolher a planilha, ou baixar o modelo.
 *   2. Mapeamento — confirmar para onde vai cada coluna do arquivo.
 *   3. Revisão    — o que o sistema entendeu, função sugerida incluída.
 *                   NADA é criado antes da confirmação explícita aqui.
 *   4. Resultado  — o que foi criado, ignorado ou falhou, e o download
 *                   único das credenciais.
 *
 * Página própria, não modal: existe passo de mapeamento (mesma régua de
 * `ImportacaoPage.js` — RN-01, planilha de origem externa) e a revisão
 * pode ter centenas de linhas, o que pediria mais espaço do que um modal
 * confortavelmente oferece.
 *
 * Todo o estado da sessão de importação vive em memória desta página
 * (`#linhas`) entre a análise e a confirmação — edições manuais (função,
 * escopo, exclusão de linha) permanecem até a confirmação ou o cancelamento
 * (seção 74 do pedido: "não perder revisão").
 */

const EXTENSOES_ACEITAS = /\.(csv|xlsx)$/i;
const PASSOS = ['Arquivo', 'Mapeamento', 'Revisão', 'Resultado'];

const CONFIANCA_ROTULO = { ALTA: 'Alta', MEDIA: 'Média', REVISAR: 'Revisar', CONFIRMAR: 'Confirmar' };
const CONFIANCA_SELO = { ALTA: 'ok', MEDIA: 'info', REVISAR: 'atencao', CONFIRMAR: 'atencao' };

const SITUACAO_ROTULO = {
  PRONTO: 'Pronto', REVISAR: 'Revisar', CONFIRMAR: 'Confirmar perfil',
  ERRO: 'Erro', DUPLICADO_PLANILHA: 'Duplicado na planilha', JA_CADASTRADO: 'Já cadastrado',
};
const SITUACAO_SELO = {
  PRONTO: 'ok', REVISAR: 'atencao', CONFIRMAR: 'atencao',
  ERRO: 'erro', DUPLICADO_PLANILHA: 'erro', JA_CADASTRADO: 'neutro',
};
const SITUACAO_ICONE = {
  PRONTO: 'confirmar', REVISAR: 'alerta', CONFIRMAR: 'alerta',
  ERRO: 'fechar', DUPLICADO_PLANILHA: 'fechar', JA_CADASTRADO: 'usuario',
};

const FILTROS_STATUS = [
  { valor: 'TODAS', rotulo: 'Todas' },
  { valor: 'PRONTO', rotulo: 'Prontos' },
  { valor: 'REVISAR', rotulo: 'Precisam de revisão' },
  { valor: 'ERRO', rotulo: 'Com erro' },
  { valor: 'DUPLICADO_PLANILHA', rotulo: 'Duplicados' },
  { valor: 'JA_CADASTRADO', rotulo: 'Já cadastrados' },
];

/** Bytes → "1,2 MB". Mesmo formato de `ImportacaoPage.js`/`ImportarSkusModal.js`. */
function tamanhoLegivel(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const unidades = ['KB', 'MB', 'GB'];
  let valor = bytes / 1024;
  let indice = 0;
  while (valor >= 1024 && indice < unidades.length - 1) {
    valor /= 1024;
    indice += 1;
  }
  return `${valor.toFixed(valor < 10 ? 1 : 0)} ${unidades[indice]}`;
}

function metrica(rotulo, valor, tom) {
  return el('div', { class: `metrica ${tom ? `metrica--${tom}` : ''}` }, [
    el('span', { class: 'metrica__rotulo' }, rotulo),
    el('strong', { class: 'metrica__valor' }, valor),
  ]);
}

export default class ImportarUsuariosPage extends PaginaAutenticada {
  #passo = 0;
  #trilha = null;
  #corpo = null;

  #envio = null;      // resposta do upload (colunas, amostra, mapeamento sugerido)
  #perfis = [];        // catálogo de perfis reais (código, nome, permissões)
  #linhas = [];         // estado vivo da revisão — única fonte de verdade
  #resultado = null;    // resposta da confirmação
  #houveEdicao = false;

  #filtroStatus = 'TODAS';
  #busca = '';
  #tabelaBody = null;
  #rodapeResumo = null;
  #botaoConfirmar = null;
  #aoDescartar = null;
  #linhasConfirmadas = new Set(); // números de linha CONFIRMAR aprovados explicitamente

  get titulo() {
    return 'Importar usuários';
  }

  get subtitulo() {
    return 'Adicione vários usuários ao sistema através de uma planilha';
  }

  renderConteudo() {
    this.#trilha = el('ol', { class: 'passos' });
    this.#corpo = el('div', { class: 'pilha' });
    return el('div', { class: 'pilha' }, [this.#trilha, this.#corpo]);
  }

  async aoMontar() {
    try {
      const { data } = await usuariosApi.listarPerfis();
      this.#perfis = data;
    } catch {
      this.#perfis = [];
    }

    // Confirmação nativa ao saber da aba/recarregar com edição em curso —
    // "Cancelar importação" cobre a navegação DENTRO do app (seção 75).
    this.#aoDescartar = (evento) => {
      if (this.#houveEdicao && this.#passo === 2) {
        evento.preventDefault();
        evento.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', this.#aoDescartar);
    this.aoDestruir(() => window.removeEventListener('beforeunload', this.#aoDescartar));

    this.#irPara(0);
  }

  #irPara(passo) {
    this.#passo = passo;
    this.#renderTrilha();
    limpar(this.#corpo);

    const telas = [
      () => this.#renderArquivo(),
      () => this.#renderMapeamento(),
      () => this.#renderRevisao(),
      () => this.#renderResultado(),
    ];
    this.#corpo.append(telas[passo]());
  }

  #renderTrilha() {
    limpar(this.#trilha);
    PASSOS.forEach((rotulo, indice) => {
      this.#trilha.append(
        el('li', {
          class: 'passos__item',
          'aria-current': indice === this.#passo ? 'step' : null,
          dataset: { estado: indice < this.#passo ? 'concluido' : indice === this.#passo ? 'atual' : 'futuro' },
        }, [
          el('span', { class: 'passos__numero' }, indice < this.#passo
            ? [el('span', { 'aria-hidden': 'true' }, '✓'), el('span', { class: 'sr-only' }, String(indice + 1))]
            : String(indice + 1)),
          el('span', { class: 'passos__rotulo' }, rotulo),
        ]),
      );
    });
  }

  // --- passo 1: arquivo ----------------------------------------------------

  #renderArquivo() {
    let arquivoSelecionado = null;

    const entrada = el('input', {
      type: 'file', accept: '.csv,.xlsx', class: 'campo', id: 'arquivo-usuarios', hidden: true,
    });
    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });
    const botao = el('button', { class: 'btn btn--primario', type: 'button', disabled: true }, 'Enviar planilha');
    const botaoModelo = el('button', { class: 'btn btn--secundario', type: 'button' },
      [icone('baixar'), 'Baixar modelo de planilha']);

    const zonaTexto = el('p', { class: 'upload-zona__texto' }, [
      el('strong', {}, 'Arraste a planilha aqui'), ' ou clique para escolher — CSV ou XLSX',
    ]);
    const arquivoNome = el('strong', { class: 'upload-arquivo__nome' });
    const arquivoTamanho = el('span', { class: 'sub mono' });
    const botaoRemover = el('button', { class: 'btn btn--secundario btn--pequeno', type: 'button' }, 'Remover');
    const cartaoArquivo = el('div', { class: 'upload-arquivo', hidden: true }, [
      icone('arquivo', { tamanho: 24, classe: 'upload-arquivo__icone' }),
      el('div', { class: 'upload-arquivo__info' }, [arquivoNome, arquivoTamanho]),
      botaoRemover,
    ]);
    const progresso = el('div', { class: 'upload-progresso', hidden: true }, el('div', { class: 'upload-progresso__barra' }));

    const zona = el('div', {
      class: 'upload-zona', tabindex: 0, role: 'button', 'aria-label': 'Selecionar planilha de usuários',
    }, zonaTexto);

    const escolherArquivo = (arquivo) => {
      if (!arquivo) return;
      if (!EXTENSOES_ACEITAS.test(arquivo.name)) {
        alerta.textContent = /\.xls$/i.test(arquivo.name)
          ? 'Arquivos .xls (Excel 97-2003) não são aceitos. Salve como .xlsx ou exporte em .csv.'
          : 'Formato não aceito. Selecione um arquivo .csv ou .xlsx.';
        alerta.hidden = false;
        return;
      }
      alerta.hidden = true;
      arquivoSelecionado = arquivo;
      arquivoNome.textContent = arquivo.name;
      arquivoTamanho.textContent = tamanhoLegivel(arquivo.size);
      zona.hidden = true;
      cartaoArquivo.hidden = false;
      botao.disabled = false;
    };

    const removerArquivo = () => {
      arquivoSelecionado = null;
      entrada.value = '';
      zona.hidden = false;
      cartaoArquivo.hidden = true;
      botao.disabled = true;
    };
    botaoRemover.addEventListener('click', removerArquivo);

    zona.addEventListener('click', () => entrada.click());
    zona.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); entrada.click(); }
    });
    entrada.addEventListener('change', () => escolherArquivo(entrada.files?.[0]));

    let contadorArrasto = 0;
    zona.addEventListener('dragover', (e) => e.preventDefault());
    zona.addEventListener('dragenter', (e) => {
      e.preventDefault();
      contadorArrasto += 1;
      zona.classList.add('upload-zona--arrastando');
    });
    zona.addEventListener('dragleave', () => {
      contadorArrasto = Math.max(0, contadorArrasto - 1);
      if (contadorArrasto === 0) zona.classList.remove('upload-zona--arrastando');
    });
    zona.addEventListener('drop', (e) => {
      e.preventDefault();
      contadorArrasto = 0;
      zona.classList.remove('upload-zona--arrastando');
      escolherArquivo(e.dataTransfer?.files?.[0]);
    });

    botaoModelo.addEventListener('click', async () => {
      botaoModelo.disabled = true;
      try {
        await importacaoUsuarios.baixarModelo();
      } catch (erro) {
        toast.erro(mensagemDoErro(erro, 'Não foi possível baixar o modelo.'));
      } finally {
        botaoModelo.disabled = false;
      }
    });

    botao.addEventListener('click', async () => {
      if (!arquivoSelecionado) {
        alerta.textContent = 'Selecione um arquivo .csv ou .xlsx.';
        alerta.hidden = false;
        return;
      }

      alerta.hidden = true;
      botao.disabled = true;
      botaoRemover.disabled = true;
      botao.textContent = 'Enviando…';
      progresso.hidden = false;
      const barra = progresso.querySelector('.upload-progresso__barra');

      try {
        this.#envio = await importacaoUsuarios.enviar(arquivoSelecionado, {
          aoProgredir: (percentual) => { barra.style.width = `${percentual}%`; },
        });
        this.#irPara(1);
      } catch (erro) {
        alerta.textContent = mensagemDoErro(erro, 'Não foi possível ler a planilha.');
        alerta.hidden = false;
        progresso.hidden = true;
        botaoRemover.disabled = false;
      } finally {
        botao.disabled = !arquivoSelecionado;
        botao.textContent = 'Enviar planilha';
      }
    });

    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Planilha de usuários'),
      el('p', { class: 'texto-suave' },
        'Aceita CSV e XLSX. Nenhum usuário é criado antes da sua confirmação — a próxima ' +
        'etapa mostra exatamente o que será importado.'),

      el('div', { class: 'formulario' }, [alerta, zona, cartaoArquivo, entrada, progresso]),
      el('div', { class: 'formulario__acoes' }, [
        el('a', { class: 'btn btn--primario', href: '/usuarios', 'data-rota': '' }, 'Voltar'),
        botao,
      ]),

      el('hr'),
      el('p', { class: 'texto-suave' }, 'Não tem uma planilha pronta? Baixe o modelo com as colunas aceitas.'),
      el('div', { class: 'formulario__acoes' }, [botaoModelo]),
    ]);
  }

  // --- passo 2: mapeamento -------------------------------------------------

  #renderMapeamento() {
    const { colunas, amostra, mapeamento_sugerido: sugerido, campos_disponiveis: campos, avisos } = this.#envio;
    const selects = new Map();
    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });

    const opcoes = [
      { valor: '', rotulo: '— não importar —' },
      ...campos.map((c) => ({ valor: c.campo, rotulo: c.obrigatorio ? `${c.rotulo} *` : c.rotulo })),
    ];

    const sugeridoPorIndice = new Map(sugerido.map((s) => [s.indice, s.campo]));

    const linhas = colunas.map((coluna, indice) => {
      const select = el('select', { class: 'campo', 'aria-label': `Campo para a coluna ${coluna}` },
        opcoes.map((o) => el('option', { value: o.valor }, o.rotulo)));
      select.value = sugeridoPorIndice.get(indice) ?? '';
      selects.set(indice, select);

      const exemplos = amostra.slice(0, 3).map((linha) => linha[indice]).filter((v) => v !== '' && v != null);

      return el('tr', {}, [
        el('td', {}, el('strong', { class: 'mono' }, coluna || `(coluna ${indice + 1})`)),
        el('td', { class: 'mono texto-suave' }, exemplos.length ? exemplos.join(' · ') : '(vazio)'),
        el('td', {}, select),
      ]);
    });

    const botao = el('button', { class: 'btn btn--primario', type: 'button' }, 'Analisar planilha');
    botao.addEventListener('click', async () => {
      const mapeamento = {};
      for (const [indice, select] of selects) {
        if (select.value) mapeamento[String(indice)] = select.value;
      }

      alerta.hidden = true;
      botao.disabled = true;
      botao.textContent = 'Analisando…';

      try {
        const analise = await importacaoUsuarios.analisar(this.#envio.importacao.id, { mapeamento });
        this.#carregarAnalise(analise);
        this.#irPara(2);
      } catch (erro) {
        const faltando = erro.detalhes?.faltando;
        alerta.textContent = faltando?.length
          ? `A planilha não possui uma coluna mapeada para ${faltando.map((f) => `"${f}"`).join(' e ')}.`
          : mensagemDoErro(erro, 'Não foi possível analisar a planilha.');
        alerta.hidden = false;
      } finally {
        botao.disabled = false;
        botao.textContent = 'Analisar planilha';
      }
    });

    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Mapeamento de colunas'),
      el('p', { class: 'texto-suave' },
        'Confira para onde vai cada coluna da planilha. Campos marcados com * são obrigatórios.'),
      avisos?.length ? el('p', { class: 'aviso aviso--atencao' }, avisos.join(' ')) : null,
      alerta,

      el('div', { class: 'tabela-wrapper' },
        el('div', { class: 'tabela__scroll' },
          el('table', { class: 'tabela' }, [
            el('thead', {}, el('tr', {}, [
              el('th', {}, 'Coluna da planilha'), el('th', {}, 'Exemplos'), el('th', {}, 'Campo do sistema'),
            ])),
            el('tbody', {}, linhas),
          ]))),

      el('div', { class: 'formulario__acoes' }, [
        el('button', { class: 'btn btn--secundario', type: 'button', onclick: () => this.#irPara(0) }, 'Trocar arquivo'),
        botao,
      ]),
    ]);
  }

  // --- passo 3: revisão ------------------------------------------------------

  #carregarAnalise(analise) {
    this.#linhas = analise.linhas.map((l) => ({
      ...l,
      selecionada: !['ERRO', 'DUPLICADO_PLANILHA', 'JA_CADASTRADO'].includes(l.situacao),
      perfil_editado: null,
      escopo_tipo_editado: null,
      escopo_id_editado: null,
    }));
    this.#houveEdicao = false;
    this.#filtroStatus = 'TODAS';
    this.#busca = '';
  }

  /** Perfil efetivo da linha após edição manual — usado por toda a tela. */
  #perfilEfetivo(linha) {
    return linha.perfil_editado ?? linha.perfil;
  }

  #nomePerfil(codigo) {
    return this.#perfis.find((p) => p.codigo === codigo)?.nome ?? codigo;
  }

  #ehPrivilegiado(codigo) {
    // ADMIN é o único perfil privilegiado hoje (ver `resolverPerfil.js` no
    // backend); herdar a checagem de lá evitaria duplicar a regra, mas o
    // frontend não importa código do backend — então aqui o critério é o
    // mesmo dado que a própria linha já carrega (`privilegiado`), exceto
    // quando o Administrador troca a função manualmente para ADMIN, caso em
    // que a checagem cai para o único código conhecido como privilegiado.
    return codigo === 'ADMIN';
  }

  #resumo() {
    const total = this.#linhas.length;
    const prontos = this.#linhas.filter((l) => l.situacao === 'PRONTO' && l.selecionada).length;
    const confirmarPrivilegio = this.#linhas.filter((l) =>
      l.situacao === 'CONFIRMAR' && l.selecionada && this.#linhasConfirmadas.has(l.linha_numero)).length;
    const revisar = this.#linhas.filter((l) => ['REVISAR', 'CONFIRMAR'].includes(l.situacao)).length;
    const duplicados = this.#linhas.filter((l) => l.situacao === 'DUPLICADO_PLANILHA' || l.situacao === 'JA_CADASTRADO').length;
    const erros = this.#linhas.filter((l) => l.situacao === 'ERRO').length;
    const serãoCriados = this.#linhas.filter((l) => l.selecionada
      && (l.situacao === 'PRONTO' || (l.situacao === 'CONFIRMAR' && this.#linhasConfirmadas.has(l.linha_numero)))).length;
    const ignorados = total - serãoCriados - this.#linhas.filter((l) => !l.selecionada && l.situacao !== 'PRONTO' && l.situacao !== 'CONFIRMAR').length;
    return { total, prontos, revisar, duplicados, erros, serãoCriados, confirmarPrivilegio };
  }

  #renderRevisao() {
    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });

    // --- resumo -------------------------------------------------------------
    const resumo = el('div', { class: 'imp-usuarios__resumo' });

    // --- filtros --------------------------------------------------------------
    const pilulas = el('div', { class: 'imp-usuarios__pilulas' });
    const busca = campoTexto({ rotulo: 'Buscar', nome: 'busca_usuario', placeholder: 'Buscar usuário...' });
    busca.elemento.classList.add('imp-usuarios__busca');
    busca.definir(this.#busca);

    FILTROS_STATUS.forEach((f) => {
      const botaoFiltro = el('button', {
        type: 'button', class: 'imp-usuarios__pilula',
        'aria-pressed': String(this.#filtroStatus === f.valor),
        onclick: () => {
          this.#filtroStatus = f.valor;
          [...pilulas.children].forEach((b, i) => b.setAttribute('aria-pressed', String(FILTROS_STATUS[i].valor === f.valor)));
          renderizarLinhas();
        },
      }, f.rotulo);
      pilulas.append(botaoFiltro);
    });

    let temporizador;
    busca.input.addEventListener('input', () => {
      clearTimeout(temporizador);
      temporizador = setTimeout(() => { this.#busca = busca.valor(); renderizarLinhas(); }, 250);
    });

    // --- barra de ações em massa ----------------------------------------------
    const contagemSelecionados = el('span', { class: 'imp-usuarios__barra-massa__contagem' });
    const selectPerfilMassa = this.#criarSelectPerfil('');
    const botaoAplicarMassa = el('button', { class: 'btn btn--secundario btn--pequeno', type: 'button' }, 'Definir função');
    const botaoSelecionarValidos = el('button', { class: 'btn btn--secundario btn--pequeno', type: 'button' }, 'Selecionar todos os válidos');
    const botaoNaoImportar = el('button', { class: 'btn btn--secundario btn--pequeno', type: 'button' }, 'Não importar selecionados');

    const linhasVisiveis = () => this.#linhasFiltradas();
    const marcadas = new Set();

    botaoSelecionarValidos.addEventListener('click', () => {
      for (const l of this.#linhas) {
        if (l.situacao === 'PRONTO') l.selecionada = true;
      }
      this.#houveEdicao = true;
      renderizarLinhas();
    });

    botaoNaoImportar.addEventListener('click', () => {
      for (const numero of marcadas) {
        const linha = this.#linhas.find((l) => l.linha_numero === numero);
        if (linha) linha.selecionada = false;
      }
      this.#houveEdicao = true;
      marcadas.clear();
      renderizarLinhas();
    });

    botaoAplicarMassa.addEventListener('click', () => {
      if (!selectPerfilMassa.valor() || !marcadas.size) return;
      for (const numero of marcadas) {
        const linha = this.#linhas.find((l) => l.linha_numero === numero);
        if (linha) linha.perfil_editado = selectPerfilMassa.valor();
      }
      this.#houveEdicao = true;
      renderizarLinhas();
    });

    const barraMassa = el('div', { class: 'imp-usuarios__barra-massa' }, [
      contagemSelecionados,
      botaoSelecionarValidos,
      selectPerfilMassa.elemento,
      botaoAplicarMassa,
      botaoNaoImportar,
    ]);

    // --- tabela ---------------------------------------------------------------
    this.#tabelaBody = el('tbody');
    const tabela = el('table', { class: 'tabela' }, [
      el('thead', {}, el('tr', {}, [
        el('th', {}, el('span', { class: 'sr-only' }, 'Selecionar')),
        el('th', {}, 'Nome'),
        el('th', {}, 'E-mail'),
        el('th', {}, 'Telefone'),
        el('th', {}, 'Cargo'),
        el('th', {}, 'Unidade/Regional'),
        el('th', {}, 'Função'),
        el('th', {}, 'Confiança'),
        el('th', {}, 'Status'),
        el('th', {}, 'Ações'),
      ])),
      this.#tabelaBody,
    ]);

    const renderizarLinhas = () => {
      const visiveis = linhasVisiveis();
      limpar(this.#tabelaBody);

      if (!visiveis.length) {
        this.#tabelaBody.append(el('tr', {}, el('td', { colspan: 10 },
          el('p', { class: 'estado-vazio-inline' }, 'Nenhuma linha nesta seleção.'))));
      }

      for (const linha of visiveis) {
        this.#tabelaBody.append(this.#renderLinhaRevisao(linha, marcadas, renderizarLinhas));
      }

      contagemSelecionados.textContent = marcadas.size
        ? `${marcadas.size} selecionada(s) para ação em massa`
        : `${this.#linhas.filter((l) => l.selecionada).length} de ${this.#linhas.length} usuário(s) marcado(s) para importar`;

      this.#atualizarResumoERodape(resumo);
    };
    renderizarLinhas();

    // --- rodapé -----------------------------------------------------------
    this.#rodapeResumo = el('span', { class: 'imp-usuarios__rodape__resumo' });
    this.#botaoConfirmar = el('button', { class: 'btn btn--destaque', type: 'button' }, 'Importar usuários');

    this.#botaoConfirmar.addEventListener('click', async () => {
      const { serãoCriados, confirmarPrivilegio } = this.#resumo();
      if (!serãoCriados) {
        alerta.textContent = 'Selecione ao menos um usuário válido para importar.';
        alerta.hidden = false;
        return;
      }
      alerta.hidden = true;
      await this.#confirmarComModal(serãoCriados, confirmarPrivilegio);
    });

    this.#atualizarResumoERodape(resumo);

    const acoesRodape = el('div', { class: 'formulario__acoes' }, [
      el('button', {
        class: 'btn btn--secundario', type: 'button', onclick: () => this.#cancelarImportacao(),
      }, 'Cancelar importação'),
    ]);

    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Revisar usuários'),
      el('p', { class: 'texto-suave' }, 'Confira os dados e as funções sugeridas antes de criar os usuários.'),
      alerta,
      resumo,

      el('div', { class: 'imp-usuarios__filtros' }, [pilulas.children.length ? pilulas : null, busca.elemento]),
      barraMassa,

      el('div', { class: 'imp-usuarios__tabela-wrapper' }, tabela),

      acoesRodape,
      el('div', { class: 'imp-usuarios__rodape' }, [this.#rodapeResumo, this.#botaoConfirmar]),
    ]);
  }

  #linhasFiltradas() {
    const termo = this.#busca.trim().toLowerCase();
    return this.#linhas.filter((l) => {
      if (this.#filtroStatus !== 'TODAS' && l.situacao !== this.#filtroStatus) return false;
      if (!termo) return true;
      return l.nome?.toLowerCase().includes(termo) || l.email?.toLowerCase().includes(termo);
    });
  }

  /**
   * Select "nu" de função — sem o `<label>` visível de `campoSelecao`, que
   * numa célula de tabela densa (linha por usuário) só repetiria "Função" a
   * cada linha. O cabeçalho da coluna já diz isso; aqui só o `aria-label`
   * carrega o rótulo para quem usa leitor de tela.
   */
  #criarSelectPerfil(valorAtual, rotuloAcessivel) {
    const input = el('select', { class: 'campo', 'aria-label': rotuloAcessivel ?? 'Função' }, [
      el('option', { value: '' }, '— selecionar —'),
      ...this.#perfis.map((p) => el('option', { value: p.codigo }, p.nome)),
    ]);
    input.value = valorAtual ?? '';
    return { elemento: input, input, valor: () => input.value };
  }

  #renderLinhaRevisao(linha, marcadas, aoMudar) {
    const perfilAtual = this.#perfilEfetivo(linha);
    const privilegiado = perfilAtual ? this.#ehPrivilegiado(perfilAtual) : false;
    const precisaConfirmar = linha.situacao === 'CONFIRMAR' || (privilegiado && linha.perfil_editado);
    const jaConfirmada = this.#linhasConfirmadas.has(linha.linha_numero);

    const checkbox = el('input', {
      type: 'checkbox', checked: linha.selecionada,
      disabled: ['ERRO', 'DUPLICADO_PLANILHA', 'JA_CADASTRADO'].includes(linha.situacao),
      'aria-label': `Importar ${linha.nome}`,
      onchange: (e) => { linha.selecionada = e.target.checked; this.#houveEdicao = true; aoMudar(); },
    });

    const marcarEmMassa = el('input', {
      type: 'checkbox', 'aria-label': `Selecionar ${linha.nome} para ação em massa`,
      onchange: (e) => {
        if (e.target.checked) marcadas.add(linha.linha_numero); else marcadas.delete(linha.linha_numero);
        aoMudar();
      },
    });

    const selectPerfil = this.#criarSelectPerfil(perfilAtual, `Função de ${linha.nome}`);
    selectPerfil.input.classList.add('imp-usuarios__select-perfil');
    selectPerfil.input.addEventListener('change', () => {
      linha.perfil_editado = selectPerfil.valor() || null;
      this.#houveEdicao = true;
      aoMudar();
    });

    const unidadeRegional = linha.unidade_original || linha.regional_original
      ? [linha.unidade_original, linha.regional_original].filter(Boolean).join(' · ')
      : '—';

    const badgeConfianca = el('span', {
      class: `selo selo--${CONFIANCA_SELO[linha.confianca] ?? 'neutro'} imp-usuarios__badge`,
      title: linha.motivo_perfil ?? '',
    }, CONFIANCA_ROTULO[linha.confianca] ?? linha.confianca);

    const badgeStatus = el('span', {
      class: `selo selo--${SITUACAO_SELO[linha.situacao] ?? 'neutro'} imp-usuarios__badge`,
    }, [icone(SITUACAO_ICONE[linha.situacao] ?? 'alerta', { tamanho: 14 }), SITUACAO_ROTULO[linha.situacao] ?? linha.situacao]);

    const botaoConfirmarPrivilegio = precisaConfirmar
      ? el('button', {
          class: `btn btn--pequeno ${jaConfirmada ? 'btn--secundario' : 'btn--primario'}`, type: 'button',
          onclick: () => {
            if (jaConfirmada) this.#linhasConfirmadas.delete(linha.linha_numero);
            else this.#linhasConfirmadas.add(linha.linha_numero);
            aoMudar();
          },
        }, jaConfirmada ? 'Confirmado ✓' : 'Confirmar')
      : null;

    const botaoEditar = el('button', { class: 'btn btn--secundario btn--pequeno', type: 'button' }, [icone('editar', { tamanho: 14 }), 'Editar']);
    botaoEditar.addEventListener('click', () => this.#abrirEdicaoLinha(linha, aoMudar));

    const botaoVerPermissoes = perfilAtual
      ? el('button', { class: 'btn btn--secundario btn--pequeno', type: 'button' }, 'Ver permissões')
      : null;
    botaoVerPermissoes?.addEventListener('click', () => this.#abrirPermissoesPerfil(perfilAtual));

    const linhaTr = el('tr', {
      class: [
        linha.situacao === 'ERRO' ? 'imp-usuarios__linha--erro' : '',
        precisaConfirmar ? 'imp-usuarios__linha--confirmar' : '',
        !linha.selecionada ? 'imp-usuarios__linha--ignorada' : '',
      ].filter(Boolean).join(' '),
    }, [
      el('td', {}, el('div', { style: { display: 'flex', gap: '0.4rem', alignItems: 'center' } }, [checkbox, marcarEmMassa])),
      el('td', { class: 'imp-usuarios__col-nome', dataset: { label: 'Nome' } }, linha.nome ?? '—'),
      el('td', { dataset: { label: 'E-mail' } }, linha.email ?? '—'),
      el('td', { dataset: { label: 'Telefone' } }, linha.telefone_original ?? '—'),
      el('td', { dataset: { label: 'Cargo' } }, linha.cargo ?? '—'),
      el('td', { dataset: { label: 'Unidade/Regional' } }, unidadeRegional),
      el('td', { class: 'imp-usuarios__col-funcao', dataset: { label: 'Função' } }, [
        this.#perfis.length ? selectPerfil.elemento : el('span', { class: 'texto-suave' }, perfilAtual ?? 'Não identificada'),
        botaoVerPermissoes,
      ]),
      el('td', { dataset: { label: 'Confiança' } }, badgeConfianca),
      el('td', { dataset: { label: 'Status' } }, [
        badgeStatus,
        linha.mensagens?.length ? el('div', { class: 'sub', title: linha.mensagens.map((m) => m.mensagem).join(' ') },
          linha.mensagens[0].mensagem) : null,
      ]),
      el('td', { dataset: { label: 'Ações' } }, el('div', { class: 'chips' }, [botaoConfirmarPrivilegio, botaoEditar].filter(Boolean))),
    ]);

    return linhaTr;
  }

  #atualizarResumoERodape(resumoEl) {
    const { total, prontos, revisar, duplicados, erros, serãoCriados } = this.#resumo();
    limpar(resumoEl);
    resumoEl.append(
      metrica('Encontrados', inteiro(total)),
      metrica('Prontos', inteiro(prontos), prontos ? 'ok' : null),
      metrica('Revisar', inteiro(revisar), revisar ? 'atencao' : null),
      metrica('Duplicados', inteiro(duplicados), duplicados ? 'atencao' : null),
      metrica('Com erro', inteiro(erros), erros ? 'erro' : null),
    );

    if (this.#rodapeResumo) {
      const ignorados = total - serãoCriados;
      this.#rodapeResumo.textContent =
        `${serãoCriados} usuário(s) serão criados · ${ignorados} serão ignorados`;
    }
    if (this.#botaoConfirmar) {
      // Bloqueado quando não há nada pronto para criar (seção 40 do pedido).
      this.#botaoConfirmar.disabled = serãoCriados === 0;
      this.#botaoConfirmar.textContent = serãoCriados
        ? `Importar ${serãoCriados} usuário${serãoCriados === 1 ? '' : 's'}`
        : 'Importar usuários';
    }
  }

  #abrirEdicaoLinha(linha, aoSalvar) {
    const nome = campoTexto({ rotulo: 'Nome', nome: 'nome_edicao', valor: linha.nome ?? '' });
    const email = campoTexto({ rotulo: 'E-mail', nome: 'email_edicao', tipo: 'email', valor: linha.email ?? '' });
    const telefone = campoTexto({ rotulo: 'Telefone / WhatsApp', nome: 'telefone_edicao', valor: linha.telefone_original ?? '' });
    const matricula = campoTexto({ rotulo: 'Matrícula', nome: 'matricula_edicao', valor: linha.matricula ?? '' });
    const unidade = campoTexto({ rotulo: 'Unidade / Loja (código ou nome)', nome: 'unidade_edicao', valor: linha.unidade_original ?? '' });
    const regional = campoTexto({ rotulo: 'Regional (código ou nome)', nome: 'regional_edicao', valor: linha.regional_original ?? '' });
    const campos = { nome: nome.elemento, email: email.elemento, telefone: telefone.elemento, matricula: matricula.elemento };

    abrirDrawer({
      titulo: `Editar — ${linha.nome ?? 'linha ' + linha.linha_numero}`,
      conteudo: el('div', { class: 'formulario' }, [
        nome.elemento, email.elemento, telefone.elemento, matricula.elemento, unidade.elemento, regional.elemento,
      ]),
      acoes: [
        { rotulo: 'Cancelar', valor: null },
        {
          rotulo: 'Salvar e revalidar',
          classe: 'btn--primario',
          fechaAoConcluir: false,
          executar: async ({ fechar: fecharDrawer }) => {
            const linhaAtualizada = {
              linha_numero: linha.linha_numero,
              nome: nome.valor(),
              email: email.valor(),
              telefone_original: telefone.valor() || null,
              matricula: matricula.valor() || null,
              cargo: linha.cargo,
              perfil: linha.perfil,
              perfil_editado: linha.perfil_editado,
              regional_original: regional.valor() || null,
              unidade_original: unidade.valor() || null,
              ativo: linha.ativo,
            };
            try {
              const resposta = await importacaoUsuarios.validar(this.#envio.importacao.id, [linhaAtualizada]);
              const revalidada = resposta.linhas[0];
              Object.assign(linha, revalidada, {
                selecionada: linha.selecionada,
                perfil_editado: linha.perfil_editado,
              });
              this.#houveEdicao = true;
              toast.sucesso('Linha atualizada.');
              fecharDrawer();
              aoSalvar();
            } catch (erro) {
              aplicarErrosDaApi(erro, campos);
              toast.erro(mensagemDoErro(erro, 'Não foi possível revalidar esta linha.'));
            }
          },
        },
      ],
    });
  }

  #abrirPermissoesPerfil(codigoPerfil) {
    const perfil = this.#perfis.find((p) => p.codigo === codigoPerfil);
    abrirModal({
      titulo: `Permissões — ${perfil?.nome ?? codigoPerfil}`,
      largura: '30rem',
      conteudo: perfil?.permissoes?.length
        ? el('ul', { class: 'pilha pilha--compacta' }, perfil.permissoes.map((p) => el('li', {}, el('span', { class: 'mono texto-suave' }, p))))
        : el('p', { class: 'texto-suave' }, 'Nenhuma permissão detalhada disponível.'),
      acoes: [{ rotulo: 'Fechar', valor: null }],
    });
  }

  async #cancelarImportacao() {
    if (this.#houveEdicao) {
      const ok = await confirmar({
        titulo: 'Cancelar importação',
        mensagem: 'Você tem alterações não confirmadas nesta importação. Elas serão descartadas. Continuar?',
        rotuloConfirmar: 'Descartar e voltar',
        perigo: true,
      });
      if (!ok) return;
    }
    this.props.router.navegar('/usuarios');
  }

  async #confirmarComModal(serãoCriados, confirmarPrivilegio) {
    const linhasParaEnviar = this.#linhas.map((l) => ({
      linha_numero: l.linha_numero,
      nome: l.nome,
      email: l.email,
      matricula: l.matricula,
      telefone_original: l.telefone_original,
      cargo: l.cargo,
      perfil: l.perfil,
      perfil_editado: l.perfil_editado,
      regional_original: l.regional_original,
      unidade_original: l.unidade_original,
      escopo_tipo_editado: l.escopo_tipo_editado,
      escopo_id_editado: l.escopo_id_editado,
      ativo: l.ativo,
      selecionada: l.selecionada,
    }));
    const privilegiadosConfirmados = [...this.#linhasConfirmadas];

    const mensagem = confirmarPrivilegio > 0
      ? el('div', { class: 'pilha pilha--compacta' }, [
          el('p', {}, `${serãoCriados} novo(s) usuário(s) serão adicionados ao Sistema de Auditoria.`),
          el('p', { class: 'aviso aviso--atencao' },
            `${confirmarPrivilegio} usuário(s) receberão permissões administrativas.`),
          el('p', { class: 'texto-suave' }, 'Revise as funções e permissões antes de continuar.'),
        ])
      : el('div', { class: 'pilha pilha--compacta' }, [
          el('p', {}, `${serãoCriados} novo(s) usuário(s) serão adicionados ao Sistema de Auditoria.`),
          el('p', { class: 'texto-suave' }, 'Revise as funções antes de continuar.'),
        ]);

    abrirModal({
      titulo: 'Confirmar importação',
      conteudo: mensagem,
      acoes: [
        { rotulo: 'Voltar e revisar', valor: null },
        {
          rotulo: `Importar ${serãoCriados} usuário${serãoCriados === 1 ? '' : 's'}`,
          classe: 'btn--destaque',
          fechaAoConcluir: false,
          executar: async ({ fechar: fecharModal }) => {
            fecharModal();
            await this.#executarConfirmacao(linhasParaEnviar, privilegiadosConfirmados);
          },
        },
      ],
    });
  }

  async #executarConfirmacao(linhas, privilegiadosConfirmados) {
    this.#irPara(2);
    // Estado "Importando…" simples: desabilita o botão principal e avisa —
    // a confirmação é síncrona (uma transação por usuário, no servidor) e
    // costuma levar segundos, não minutos, para os volumes desta tela.
    if (this.#botaoConfirmar) {
      this.#botaoConfirmar.disabled = true;
      this.#botaoConfirmar.textContent = 'Importando…';
    }

    try {
      const resposta = await importacaoUsuarios.confirmar(this.#envio.importacao.id, {
        linhas, privilegiadosConfirmados,
      });
      this.#resultado = resposta;
      this.#houveEdicao = false;
      this.#irPara(3);
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível concluir a importação.'));
      // Volta para a revisão do zero: mais simples e mais correto do que
      // tentar reabilitar o botão de um render que pode ter mudado sob a
      // requisição (edição concorrente na mesma aba não é o caso comum, mas
      // reconstruir a tela a partir do estado vivo em `#linhas` sempre bate
      // com o que a pessoa vê).
      this.#irPara(2);
    }
  }

  // --- passo 4: resultado ----------------------------------------------------

  #renderResultado() {
    const r = this.#resultado;
    const parcial = r.importacao.status === 'CONCLUIDA_PARCIAL';

    const botaoCredenciais = r.tem_credenciais
      ? el('button', { class: 'btn btn--primario', type: 'button' }, [icone('senha', { tamanho: 16 }), 'Baixar credenciais (uma única vez)'])
      : null;
    botaoCredenciais?.addEventListener('click', async () => {
      botaoCredenciais.disabled = true;
      try {
        await importacaoUsuarios.baixarCredenciais(this.#envio.importacao.id);
        botaoCredenciais.textContent = 'Credenciais baixadas';
      } catch (erro) {
        toast.erro(mensagemDoErro(erro, 'Este arquivo já foi baixado ou expirou.'));
      } finally {
        botaoCredenciais.disabled = false;
      }
    });

    const temNaoImportados = r.resultado.some((l) => l.situacao !== 'CRIADO');
    const botaoRelatorio = temNaoImportados
      ? el('button', { class: 'btn btn--primario btn--exportar', type: 'button' }, [icone('baixar', { tamanho: 18 }), 'Baixar relatório de não importados'])
      : null;
    botaoRelatorio?.addEventListener('click', async () => {
      try {
        await importacaoUsuarios.baixarRelatorio(this.#envio.importacao.id);
      } catch (erro) {
        toast.erro(mensagemDoErro(erro, 'Não foi possível baixar o relatório.'));
      }
    });

    const linhasTabela = r.resultado.map((l) => el('tr', {}, [
      el('td', { dataset: { label: 'Linha' }, class: 'mono' }, String(l.linha)),
      el('td', { dataset: { label: 'Nome' } }, l.nome ?? '—'),
      el('td', { dataset: { label: 'E-mail' } }, l.email ?? '—'),
      el('td', { dataset: { label: 'Resultado' } },
        el('span', { class: `selo selo--${l.situacao === 'CRIADO' ? 'ok' : l.situacao === 'FALHOU' ? 'erro' : 'neutro'}` },
          l.situacao === 'CRIADO' ? 'Criado' : l.situacao === 'JA_EXISTE' ? 'Já existe' : l.situacao === 'FALHOU' ? 'Falhou' : 'Ignorado')),
      el('td', { dataset: { label: 'Detalhe' }, class: 'sub' }, l.mensagem ?? '—'),
    ]));

    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, parcial ? 'Importação concluída parcialmente' : 'Importação concluída'),

      el('div', { class: 'metricas' }, [
        metrica('Criados', inteiro(r.criados), r.criados ? 'ok' : null),
        metrica('Ignorados', inteiro(r.ignorados), r.ignorados ? 'atencao' : null),
        metrica('Falharam', inteiro(r.falhas), r.falhas ? 'erro' : null),
      ]),

      r.tem_credenciais
        ? el('p', { class: 'aviso aviso--atencao' },
            'As senhas provisórias só podem ser baixadas uma vez. Guarde o arquivo com cuidado ' +
            'e apague-o depois de entregar as credenciais.')
        : null,

      el('div', { class: 'tabela-wrapper' }, el('div', { class: 'tabela__scroll' },
        el('table', { class: 'tabela' }, [
          el('thead', {}, el('tr', {}, [
            el('th', {}, 'Linha'), el('th', {}, 'Nome'), el('th', {}, 'E-mail'), el('th', {}, 'Resultado'), el('th', {}, 'Detalhe'),
          ])),
          el('tbody', {}, linhasTabela),
        ]))),

      el('div', { class: 'formulario__acoes' }, [
        botaoRelatorio,
        botaoCredenciais,
        el('a', { class: 'btn btn--primario', href: '/usuarios', 'data-rota': '' }, 'Voltar para Usuários'),
      ].filter(Boolean)),
    ]);
  }
}
