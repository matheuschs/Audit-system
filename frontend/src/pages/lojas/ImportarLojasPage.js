import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { abrirModal, confirmar } from '../../components/ui/Modal.js';
import { abrirDrawer } from '../../components/ui/Drawer.js';
import { campoTexto, aplicarErrosDaApi } from '../../components/ui/campos.js';
import { icone } from '../../components/ui/icones.js';
import { el, limpar } from '../../utils/dom.js';
import { inteiro, cnpj as formatarCnpj } from '../../utils/format.js';
import { importacaoLojas, regionais as regionaisApi, marcas as marcasApi } from '../../services/api/cadastroApi.js';
import toast from '../../components/ui/Toast.js';
import { mensagemDoErro } from '../../services/erros.js';
import { CAMPOS_EXTRAS_LOJA } from '../../utils/camposExtrasLoja.js';

/**
 * Importação em massa de lojas, em quatro passos.
 *
 *   1. Arquivo    — escolher a planilha, ou baixar o modelo.
 *   2. Mapeamento — confirmar para onde vai cada coluna do arquivo.
 *   3. Revisão    — o que o sistema entendeu, Regional/Marca resolvidas.
 *                   NADA é criado antes da confirmação explícita aqui.
 *   4. Resultado  — o que foi criado, ignorado ou falhou.
 *
 * Página própria, não modal — mesmo raciocínio de `ImportarUsuariosPage.js`:
 * existe passo de mapeamento e a revisão pode ter centenas de linhas.
 *
 * Diferenças deliberadas em relação à importação de usuários: loja não tem
 * perfil nem credencial, então não há conceito de "confiança"/"privilegiado"
 * nem download de senha. Em compensação, Regional/Marca são resolvidas por
 * texto livre contra o cadastro real (nunca criadas por adivinhação) — uma
 * linha REVISAR por esse motivo oferece um <select> real, populado pelo
 * cadastro, nunca um campo de texto livre.
 */

const EXTENSOES_ACEITAS = /\.(csv|xlsx)$/i;
const PASSOS = ['Arquivo', 'Mapeamento', 'Revisão', 'Resultado'];

// PRONTO = loja nova a cadastrar; ATUALIZAR = código já cadastrado, a linha
// atualiza a loja com o que veio preenchido (vazio não apaga nada);
// JA_CADASTRADO = código novo, mas o CNPJ já é de outra loja.
const SITUACAO_ROTULO = {
  PRONTO: 'Nova', ATUALIZAR: 'Atualizar', REVISAR: 'Revisar', ERRO: 'Erro',
  DUPLICADO_PLANILHA: 'Duplicado na planilha', JA_CADASTRADO: 'CNPJ em uso',
};
const SITUACAO_SELO = {
  PRONTO: 'ok', ATUALIZAR: 'info', REVISAR: 'atencao', ERRO: 'erro',
  DUPLICADO_PLANILHA: 'erro', JA_CADASTRADO: 'neutro',
};
const SITUACAO_ICONE = {
  PRONTO: 'confirmar', ATUALIZAR: 'atualizar', REVISAR: 'alerta', ERRO: 'fechar',
  DUPLICADO_PLANILHA: 'fechar', JA_CADASTRADO: 'loja',
};

const FILTROS_STATUS = [
  { valor: 'TODAS', rotulo: 'Todas' },
  { valor: 'PRONTO', rotulo: 'Novas' },
  { valor: 'ATUALIZAR', rotulo: 'Atualizar' },
  { valor: 'REVISAR', rotulo: 'Precisam de revisão' },
  { valor: 'ERRO', rotulo: 'Com erro' },
  { valor: 'DUPLICADO_PLANILHA', rotulo: 'Duplicadas' },
  { valor: 'JA_CADASTRADO', rotulo: 'CNPJ em uso' },
];

const GRAVAVEIS = ['PRONTO', 'ATUALIZAR'];

const RESULTADO_ROTULO = {
  CRIADA: 'Criada', ATUALIZADA: 'Atualizada', JA_EXISTE: 'Já existia', FALHOU: 'Falhou', IGNORADA: 'Ignorada',
};
const RESULTADO_SELO = { CRIADA: 'ok', ATUALIZADA: 'ok', FALHOU: 'erro' };

const TIPOS_LOJA = [
  { valor: 'PROPRIA', rotulo: 'Própria' },
  { valor: 'FRANQUIA', rotulo: 'Franquia' },
  { valor: 'QUIOSQUE', rotulo: 'Quiosque' },
  { valor: 'CD', rotulo: 'Centro de distribuição' },
  { valor: 'OUTRO', rotulo: 'Outro' },
];

const STATUS_LOJA = [
  { valor: 'ATIVA', rotulo: 'Ativa' },
  { valor: 'INATIVA', rotulo: 'Inativa' },
  { valor: 'EM_IMPLANTACAO', rotulo: 'Em implantação' },
  { valor: 'ENCERRADA', rotulo: 'Encerrada' },
];

/** Bytes → "1,2 MB". Mesmo formato de `ImportarUsuariosPage.js`. */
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

export default class ImportarLojasPage extends PaginaAutenticada {
  #passo = 0;
  #trilha = null;
  #corpo = null;

  #envio = null;       // resposta do upload (colunas, amostra, mapeamento sugerido)
  #regionais = [];      // cadastro real, para resolução manual
  #marcas = [];
  #linhas = [];         // estado vivo da revisão — única fonte de verdade
  #resultado = null;    // resposta da confirmação
  #houveEdicao = false;

  #filtroStatus = 'TODAS';
  #busca = '';
  #tabelaBody = null;
  #rodapeResumo = null;
  #botaoConfirmar = null;
  #aoDescartar = null;

  get titulo() {
    return 'Importar lojas';
  }

  get subtitulo() {
    return 'Cadastre várias lojas no Sistema de Auditoria através de uma planilha';
  }

  renderConteudo() {
    this.#trilha = el('ol', { class: 'passos' });
    this.#corpo = el('div', { class: 'pilha' });
    return el('div', { class: 'pilha' }, [this.#trilha, this.#corpo]);
  }

  async aoMontar() {
    try {
      const [r, m] = await Promise.all([regionaisApi.listar(), marcasApi.listar()]);
      this.#regionais = r.data;
      this.#marcas = m.data;
    } catch {
      this.#regionais = [];
      this.#marcas = [];
    }

    // Confirmação nativa ao saber da aba/recarregar com edição em curso —
    // "Cancelar importação" cobre a navegação DENTRO do app.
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
      type: 'file', accept: '.csv,.xlsx', class: 'campo', id: 'arquivo-lojas', hidden: true,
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
      class: 'upload-zona', tabindex: 0, role: 'button', 'aria-label': 'Selecionar planilha de lojas',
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
        await importacaoLojas.baixarModelo();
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
        this.#envio = await importacaoLojas.enviar(arquivoSelecionado, {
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
      el('h2', { class: 'cartao__titulo' }, 'Planilha de lojas'),
      el('p', { class: 'texto-suave' },
        'Aceita CSV e XLSX. Nenhuma loja é criada antes da sua confirmação — a próxima ' +
        'etapa mostra exatamente o que será importado.'),

      el('div', { class: 'formulario' }, [alerta, zona, cartaoArquivo, entrada, progresso]),
      el('div', { class: 'formulario__acoes' }, [
        el('a', { class: 'btn btn--primario', href: '/lojas', 'data-rota': '' }, 'Voltar'),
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
        const analise = await importacaoLojas.analisar(this.#envio.importacao.id, { mapeamento });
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
        'Confira para onde vai cada coluna da planilha. O código da loja é indispensável; os campos com * '
        + 'só são exigidos para cadastrar loja nova — loja que já existe é atualizada com o que vier preenchido.'),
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
      regional_id_editado: null,
      marca_id_editado: null,
    }));
    this.#houveEdicao = false;
    this.#filtroStatus = 'TODAS';
    this.#busca = '';
  }

  #resumo() {
    const total = this.#linhas.length;
    const prontos = this.#linhas.filter((l) => l.situacao === 'PRONTO' && l.selecionada).length;
    const revisar = this.#linhas.filter((l) => l.situacao === 'REVISAR').length;
    const duplicados = this.#linhas.filter((l) => l.situacao === 'DUPLICADO_PLANILHA' || l.situacao === 'JA_CADASTRADO').length;
    const erros = this.#linhas.filter((l) => l.situacao === 'ERRO').length;
    const serãoCriadas = this.#linhas.filter((l) => l.selecionada && l.situacao === 'PRONTO').length;
    const serãoAtualizadas = this.#linhas.filter((l) => l.selecionada && l.situacao === 'ATUALIZAR').length;
    const atualizar = this.#linhas.filter((l) => l.situacao === 'ATUALIZAR').length;
    const gravadas = serãoCriadas + serãoAtualizadas;
    const ignoradas = total - gravadas;
    return { total, prontos, atualizar, revisar, duplicados, erros, serãoCriadas, serãoAtualizadas, gravadas, ignoradas };
  }

  #renderRevisao() {
    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });

    // --- resumo -------------------------------------------------------------
    const resumo = el('div', { class: 'imp-lojas__resumo' });

    // --- filtros --------------------------------------------------------------
    const pilulas = el('div', { class: 'imp-lojas__pilulas' });
    const busca = campoTexto({ rotulo: 'Buscar', nome: 'busca_loja', placeholder: 'Buscar loja ou código...' });
    busca.elemento.classList.add('imp-lojas__busca');
    busca.definir(this.#busca);

    FILTROS_STATUS.forEach((f) => {
      const botaoFiltro = el('button', {
        type: 'button', class: 'imp-lojas__pilula',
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
    const contagemSelecionados = el('span', { class: 'imp-lojas__barra-massa__contagem' });
    const botaoSelecionarValidos = el('button', { class: 'btn btn--secundario btn--pequeno', type: 'button' }, 'Selecionar todas as válidas');
    const botaoNaoImportar = el('button', { class: 'btn btn--secundario btn--pequeno', type: 'button' }, 'Não importar selecionadas');

    const linhasVisiveis = () => this.#linhasFiltradas();
    const marcadas = new Set();

    botaoSelecionarValidos.addEventListener('click', () => {
      for (const l of this.#linhas) {
        if (GRAVAVEIS.includes(l.situacao)) l.selecionada = true;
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

    const barraMassa = el('div', { class: 'imp-lojas__barra-massa' }, [
      contagemSelecionados,
      botaoSelecionarValidos,
      botaoNaoImportar,
    ]);

    // --- tabela ---------------------------------------------------------------
    this.#tabelaBody = el('tbody');
    const tabela = el('table', { class: 'tabela' }, [
      el('thead', {}, el('tr', {}, [
        el('th', {}, el('span', { class: 'sr-only' }, 'Selecionar')),
        el('th', {}, 'Código'),
        el('th', {}, 'Nome da loja'),
        el('th', {}, 'Regional'),
        el('th', {}, 'Marca'),
        el('th', {}, 'Responsável'),
        el('th', {}, 'UF/Cidade'),
        el('th', {}, 'Tipo'),
        el('th', {}, 'Status'),
        el('th', {}, 'Ações'),
      ])),
      this.#tabelaBody,
    ]);

    const renderizarLinhas = () => {
      const visiveis = linhasVisiveis();
      limpar(this.#tabelaBody);

      if (!visiveis.length) {
        this.#tabelaBody.append(el('tr', {}, el('td', { colspan: 9 },
          el('p', { class: 'estado-vazio-inline' }, 'Nenhuma linha nesta seleção.'))));
      }

      for (const linha of visiveis) {
        this.#tabelaBody.append(this.#renderLinhaRevisao(linha, marcadas, renderizarLinhas));
      }

      contagemSelecionados.textContent = marcadas.size
        ? `${marcadas.size} selecionada(s) para ação em massa`
        : `${this.#linhas.filter((l) => l.selecionada).length} de ${this.#linhas.length} loja(s) marcada(s) para importar`;

      this.#atualizarResumoERodape(resumo);
    };
    renderizarLinhas();

    // --- rodapé -----------------------------------------------------------
    this.#rodapeResumo = el('span', { class: 'imp-lojas__rodape__resumo' });
    this.#botaoConfirmar = el('button', { class: 'btn btn--destaque', type: 'button' }, 'Importar lojas');

    this.#botaoConfirmar.addEventListener('click', async () => {
      const contagem = this.#resumo();
      if (!contagem.gravadas) {
        alerta.textContent = 'Selecione ao menos uma loja válida para importar.';
        alerta.hidden = false;
        return;
      }
      alerta.hidden = true;
      await this.#confirmarComModal(contagem);
    });

    this.#atualizarResumoERodape(resumo);

    const acoesRodape = el('div', { class: 'formulario__acoes' }, [
      el('button', {
        class: 'btn btn--secundario', type: 'button', onclick: () => this.#cancelarImportacao(),
      }, 'Cancelar importação'),
    ]);

    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Revisar lojas'),
      el('p', { class: 'texto-suave' },
        'Confira os dados antes de gravar. Lojas novas são cadastradas; lojas que já existem são atualizadas '
        + 'só com os campos preenchidos na planilha.'),
      alerta,
      resumo,

      el('div', { class: 'imp-lojas__filtros' }, [pilulas.children.length ? pilulas : null, busca.elemento]),
      barraMassa,

      el('div', { class: 'imp-lojas__tabela-wrapper' }, tabela),

      acoesRodape,
      el('div', { class: 'imp-lojas__rodape' }, [this.#rodapeResumo, this.#botaoConfirmar]),
    ]);
  }

  #linhasFiltradas() {
    const termo = this.#busca.trim().toLowerCase();
    return this.#linhas.filter((l) => {
      if (this.#filtroStatus !== 'TODAS' && l.situacao !== this.#filtroStatus) return false;
      if (!termo) return true;
      return l.codigo_loja?.toLowerCase().includes(termo) || l.nome_loja?.toLowerCase().includes(termo);
    });
  }

  /** Select "nu" de Regional/Marca — sem `<label>` visível, mesma razão de `#criarSelectPerfil` em usuários. */
  #criarSelectRelacionamento(lista, valorAtual, rotuloAcessivel) {
    const input = el('select', { class: 'campo imp-lojas__select-relacionamento', 'aria-label': rotuloAcessivel }, [
      el('option', { value: '' }, '— selecionar —'),
      ...lista.map((r) => el('option', { value: r.id }, r.nome)),
    ]);
    input.value = valorAtual ?? '';
    return { elemento: input, input, valor: () => input.value };
  }

  #renderLinhaRevisao(linha, marcadas, aoMudar) {
    const checkbox = el('input', {
      type: 'checkbox', checked: linha.selecionada,
      disabled: ['ERRO', 'DUPLICADO_PLANILHA', 'JA_CADASTRADO'].includes(linha.situacao),
      'aria-label': `Importar ${linha.nome_loja}`,
      onchange: (e) => { linha.selecionada = e.target.checked; this.#houveEdicao = true; aoMudar(); },
    });

    const marcarEmMassa = el('input', {
      type: 'checkbox', 'aria-label': `Selecionar ${linha.nome_loja} para ação em massa`,
      onchange: (e) => {
        if (e.target.checked) marcadas.add(linha.linha_numero); else marcadas.delete(linha.linha_numero);
        aoMudar();
      },
    });

    // Regional/Marca não resolvidas (REVISAR por esse motivo): select real,
    // populado pelo cadastro — nunca texto livre, nunca criação automática.
    const precisaRegional = !linha.regional_id && (linha.regional_original || linha.mensagens?.some((m) => m.coluna === 'regional'));
    const precisaMarca = !linha.marca_id && (linha.marca_original || linha.mensagens?.some((m) => m.coluna === 'marca'));

    let colunaRegional = linha.regional?.nome ?? (linha.regional_original || '—');
    if (precisaRegional) {
      const selectRegional = this.#criarSelectRelacionamento(this.#regionais, linha.regional_id_editado, `Regional de ${linha.nome_loja}`);
      selectRegional.input.addEventListener('change', async () => {
        linha.regional_id_editado = selectRegional.valor() || null;
        this.#houveEdicao = true;
        await this.#revalidarLinha(linha, aoMudar);
      });
      colunaRegional = selectRegional.elemento;
    }

    let colunaMarca = linha.marca?.nome ?? (linha.marca_original || '—');
    if (precisaMarca) {
      const selectMarca = this.#criarSelectRelacionamento(this.#marcas, linha.marca_id_editado, `Marca de ${linha.nome_loja}`);
      selectMarca.input.addEventListener('change', async () => {
        linha.marca_id_editado = selectMarca.valor() || null;
        this.#houveEdicao = true;
        await this.#revalidarLinha(linha, aoMudar);
      });
      colunaMarca = selectMarca.elemento;
    }

    const ufCidade = [linha.estado, linha.cidade].filter(Boolean).join('/') || '—';

    const badgeStatus = el('span', {
      class: `selo selo--${SITUACAO_SELO[linha.situacao] ?? 'neutro'} imp-lojas__badge`,
    }, [icone(SITUACAO_ICONE[linha.situacao] ?? 'alerta', { tamanho: 14 }), SITUACAO_ROTULO[linha.situacao] ?? linha.situacao]);

    const botaoEditar = el('button', { class: 'btn btn--secundario btn--pequeno', type: 'button' }, [icone('editar', { tamanho: 14 }), 'Editar']);
    botaoEditar.addEventListener('click', () => this.#abrirEdicaoLinha(linha, aoMudar));

    const linhaTr = el('tr', {
      class: [
        linha.situacao === 'ERRO' ? 'imp-lojas__linha--erro' : '',
        linha.situacao === 'REVISAR' ? 'imp-lojas__linha--revisar' : '',
        !linha.selecionada ? 'imp-lojas__linha--ignorada' : '',
      ].filter(Boolean).join(' '),
    }, [
      el('td', {}, el('div', { style: { display: 'flex', gap: '0.4rem', alignItems: 'center' } }, [checkbox, marcarEmMassa])),
      el('td', { class: 'mono', dataset: { label: 'Código' } }, linha.codigo_loja ?? '—'),
      el('td', { class: 'imp-lojas__col-nome', dataset: { label: 'Nome da loja' } }, [
        el('strong', {}, linha.nome_loja ?? '—'),
        linha.nome_fantasia ? el('span', { class: 'sub' }, linha.nome_fantasia) : null,
      ]),
      el('td', { class: 'imp-lojas__col-relacionamento', dataset: { label: 'Regional' } }, colunaRegional),
      el('td', { class: 'imp-lojas__col-relacionamento', dataset: { label: 'Marca' } }, colunaMarca),
      // Responsável = nome do líder; obrigatório só para loja nova (a linha
      // vira ERRO sem ele e a correção é pelo botão Editar).
      el('td', { dataset: { label: 'Responsável' } }, linha.lider_responsavel || '—'),
      el('td', { dataset: { label: 'UF/Cidade' } }, ufCidade),
      el('td', { dataset: { label: 'Tipo' } }, TIPOS_LOJA.find((t) => t.valor === linha.tipo_loja)?.rotulo ?? linha.tipo_loja ?? '—'),
      el('td', { dataset: { label: 'Status' } }, [
        badgeStatus,
        linha.mensagens?.length ? el('div', { class: 'sub', title: linha.mensagens.map((m) => m.mensagem).join(' ') },
          linha.mensagens[0].mensagem) : null,
      ]),
      el('td', { dataset: { label: 'Ações' } }, el('div', { class: 'chips' }, [botaoEditar])),
    ]);

    return linhaTr;
  }

  /** Revalida UMA linha após resolução manual de Regional/Marca, sem gravar nada. */
  async #revalidarLinha(linha, aoMudar) {
    try {
      const resposta = await importacaoLojas.validar(this.#envio.importacao.id, [linha]);
      const revalidada = resposta.linhas[0];
      Object.assign(linha, revalidada, {
        selecionada: linha.selecionada,
        regional_id_editado: linha.regional_id_editado,
        marca_id_editado: linha.marca_id_editado,
      });
      aoMudar();
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível revalidar esta linha.'));
    }
  }

  #atualizarResumoERodape(resumoEl) {
    const {
      total, prontos, atualizar, revisar, duplicados, erros, serãoCriadas, serãoAtualizadas, gravadas, ignoradas,
    } = this.#resumo();
    limpar(resumoEl);
    resumoEl.append(
      metrica('Encontradas', inteiro(total)),
      metrica('Novas', inteiro(prontos), prontos ? 'ok' : null),
      metrica('Atualizar', inteiro(atualizar), atualizar ? 'ok' : null),
      metrica('Revisar', inteiro(revisar), revisar ? 'atencao' : null),
      metrica('Duplicadas', inteiro(duplicados), duplicados ? 'atencao' : null),
      metrica('Com erro', inteiro(erros), erros ? 'erro' : null),
    );

    if (this.#rodapeResumo) {
      this.#rodapeResumo.textContent =
        `${serãoCriadas} nova(s) · ${serãoAtualizadas} atualizada(s) · ${ignoradas} ignorada(s)`;
    }
    if (this.#botaoConfirmar) {
      // Bloqueado quando não há nada para gravar.
      this.#botaoConfirmar.disabled = gravadas === 0;
      this.#botaoConfirmar.textContent = gravadas
        ? `Importar ${gravadas} loja${gravadas === 1 ? '' : 's'}`
        : 'Importar lojas';
    }
  }

  #abrirEdicaoLinha(linha, aoSalvar) {
    const codigo = campoTexto({ rotulo: 'Código da loja', nome: 'codigo_edicao', valor: linha.codigo_loja ?? '', maxlength: 20 });
    const nome = campoTexto({ rotulo: 'Nome da loja', nome: 'nome_edicao', valor: linha.nome_loja ?? '', maxlength: 150 });
    const fantasia = campoTexto({ rotulo: 'Nome fantasia', nome: 'fantasia_edicao', valor: linha.nome_fantasia ?? '', maxlength: 150 });
    const cnpj = campoTexto({ rotulo: 'CNPJ', nome: 'cnpj_edicao', valor: linha.cnpj ? formatarCnpj(linha.cnpj) : '' });
    const regional = campoTexto({ rotulo: 'Regional (código ou nome)', nome: 'regional_edicao', valor: linha.regional_original ?? '' });
    const marca = campoTexto({ rotulo: 'Marca (código ou nome)', nome: 'marca_edicao', valor: linha.marca_original ?? '' });
    const estado = campoTexto({ rotulo: 'UF', nome: 'estado_edicao', valor: linha.estado ?? '', maxlength: 2 });
    const cidade = campoTexto({ rotulo: 'Cidade', nome: 'cidade_edicao', valor: linha.cidade ?? '' });
    const responsavel = campoTexto({
      rotulo: 'Responsável da loja', nome: 'responsavel_edicao', maxlength: 150,
      valor: linha.lider_responsavel ?? '', dica: 'Nome do líder (opcional).',
    });
    const endereco = campoTexto({ rotulo: 'Endereço', nome: 'endereco_edicao', valor: linha.endereco ?? '' });
    const cep = campoTexto({ rotulo: 'CEP', nome: 'cep_edicao', valor: linha.cep ?? '' });
    const campos = {
      codigo_loja: codigo.elemento, nome_loja: nome.elemento, cnpj: cnpj.elemento, estado: estado.elemento, cep: cep.elemento,
      lider_responsavel: responsavel.elemento,
    };

    abrirDrawer({
      titulo: `Editar — ${linha.nome_loja ?? 'linha ' + linha.linha_numero}`,
      conteudo: el('div', { class: 'formulario' }, [
        codigo.elemento, nome.elemento, fantasia.elemento, cnpj.elemento,
        regional.elemento, marca.elemento, responsavel.elemento,
        estado.elemento, cidade.elemento, endereco.elemento, cep.elemento,
      ]),
      acoes: [
        { rotulo: 'Cancelar', valor: null },
        {
          rotulo: 'Salvar e revalidar',
          classe: 'btn--primario',
          fechaAoConcluir: false,
          executar: async ({ fechar: fecharDrawer }) => {
            const linhaAtualizada = {
              // Campos comerciais/PDV seguem como estavam (o drawer não os edita).
              ...Object.fromEntries(CAMPOS_EXTRAS_LOJA.map((campo) => [campo, linha[campo] ?? null])),
              linha_numero: linha.linha_numero,
              codigo_loja: codigo.valor(),
              nome_loja: nome.valor(),
              nome_fantasia: fantasia.valor() || null,
              cnpj: cnpj.valor() || null,
              regional_original: regional.valor() || null,
              marca_original: marca.valor() || null,
              lider_responsavel: responsavel.valor() || null,
              estado: estado.valor() || null,
              cidade: cidade.valor() || null,
              endereco: endereco.valor() || null,
              cep: cep.valor() || null,
              tipo_loja: linha.tipo_loja,
              status: linha.status,
              timezone: linha.timezone,
              observacoes: linha.observacoes,
            };
            try {
              const resposta = await importacaoLojas.validar(this.#envio.importacao.id, [linhaAtualizada]);
              const revalidada = resposta.linhas[0];
              Object.assign(linha, revalidada, {
                selecionada: linha.selecionada,
                regional_id_editado: null,
                marca_id_editado: null,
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
    this.props.router.navegar('/lojas');
  }

  async #confirmarComModal({ serãoCriadas, serãoAtualizadas, gravadas }) {
    const linhasParaEnviar = this.#linhas.map((l) => ({
      situacao: l.situacao,
      ...Object.fromEntries(CAMPOS_EXTRAS_LOJA.map((campo) => [campo, l[campo] ?? null])),
      linha_numero: l.linha_numero,
      codigo_loja: l.codigo_loja,
      nome_loja: l.nome_loja,
      nome_fantasia: l.nome_fantasia,
      cnpj: l.cnpj,
      regional_original: l.regional_original,
      marca_original: l.marca_original,
      estado: l.estado,
      cidade: l.cidade,
      endereco: l.endereco,
      cep: l.cep,
      tipo_loja: l.tipo_loja,
      status: l.status,
      timezone: l.timezone,
      observacoes: l.observacoes,
      regional_id_editado: l.regional_id_editado,
      marca_id_editado: l.marca_id_editado,
      selecionada: l.selecionada,
    }));

    const mensagem = el('div', { class: 'pilha pilha--compacta' }, [
      serãoCriadas ? el('p', {}, `${serãoCriadas} nova(s) loja(s) serão cadastradas.`) : null,
      serãoAtualizadas
        ? el('p', {}, `${serãoAtualizadas} loja(s) já cadastrada(s) serão atualizada(s) com os campos preenchidos na planilha. `
          + 'Campos vazios na planilha não apagam o que já está no cadastro.')
        : null,
      el('p', { class: 'texto-suave' }, 'Revise os dados antes de continuar.'),
    ]);

    abrirModal({
      titulo: 'Confirmar importação de lojas',
      conteudo: mensagem,
      acoes: [
        { rotulo: 'Voltar e revisar', valor: null },
        {
          rotulo: `Importar ${gravadas} loja${gravadas === 1 ? '' : 's'}`,
          classe: 'btn--destaque',
          fechaAoConcluir: false,
          executar: async ({ fechar: fecharModal }) => {
            fecharModal();
            await this.#executarConfirmacao(linhasParaEnviar);
          },
        },
      ],
    });
  }

  async #executarConfirmacao(linhas) {
    this.#irPara(2);
    // Estado "Importando…" simples: a confirmação é síncrona (uma transação
    // por loja, no servidor) e costuma levar segundos, não minutos.
    if (this.#botaoConfirmar) {
      this.#botaoConfirmar.disabled = true;
      this.#botaoConfirmar.textContent = 'Importando…';
    }

    try {
      const resposta = await importacaoLojas.confirmar(this.#envio.importacao.id, linhas);
      this.#resultado = resposta;
      this.#houveEdicao = false;
      this.#irPara(3);
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível concluir a importação.'));
      // Volta para a revisão do zero — mesma razão de `ImportarUsuariosPage.js`:
      // reconstruir a partir do estado vivo em `#linhas` sempre bate com o que
      // a pessoa vê.
      this.#irPara(2);
    }
  }

  // --- passo 4: resultado ----------------------------------------------------

  #renderResultado() {
    const r = this.#resultado;
    const parcial = r.importacao.status === 'CONCLUIDA_PARCIAL';

    const temNaoImportadas = r.resultado.some((l) => l.situacao !== 'CRIADA' && l.situacao !== 'ATUALIZADA');
    const botaoRelatorio = temNaoImportadas
      ? el('button', { class: 'btn btn--primario btn--exportar', type: 'button' }, [icone('baixar', { tamanho: 18 }), 'Baixar relatório de não importadas'])
      : null;
    botaoRelatorio?.addEventListener('click', async () => {
      try {
        await importacaoLojas.baixarRelatorio(this.#envio.importacao.id);
      } catch (erro) {
        toast.erro(mensagemDoErro(erro, 'Não foi possível baixar o relatório.'));
      }
    });

    const linhasTabela = r.resultado.map((l) => el('tr', {}, [
      el('td', { dataset: { label: 'Linha' }, class: 'mono' }, String(l.linha)),
      el('td', { dataset: { label: 'Código' }, class: 'mono' }, l.codigo_loja ?? '—'),
      el('td', { dataset: { label: 'Nome' } }, l.nome_loja ?? '—'),
      el('td', { dataset: { label: 'Resultado' } },
        el('span', { class: `selo selo--${RESULTADO_SELO[l.situacao] ?? 'neutro'}` }, RESULTADO_ROTULO[l.situacao] ?? 'Ignorada')),
      el('td', { dataset: { label: 'Detalhe' }, class: 'sub' }, l.mensagem ?? '—'),
    ]));

    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, parcial ? 'Importação concluída parcialmente' : 'Importação concluída'),

      el('div', { class: 'metricas' }, [
        metrica('Cadastradas', inteiro(r.criados), r.criados ? 'ok' : null),
        metrica('Atualizadas', inteiro(r.atualizados ?? 0), r.atualizados ? 'ok' : null),
        metrica('Ignoradas', inteiro(r.ignorados), r.ignorados ? 'atencao' : null),
        metrica('Falharam', inteiro(r.falhas), r.falhas ? 'erro' : null),
      ]),

      el('div', { class: 'tabela-wrapper' }, el('div', { class: 'tabela__scroll' },
        el('table', { class: 'tabela' }, [
          el('thead', {}, el('tr', {}, [
            el('th', {}, 'Linha'), el('th', {}, 'Código'), el('th', {}, 'Nome'), el('th', {}, 'Resultado'), el('th', {}, 'Detalhe'),
          ])),
          el('tbody', {}, linhasTabela),
        ]))),

      el('div', { class: 'formulario__acoes' }, [
        botaoRelatorio,
        el('a', { class: 'btn btn--primario', href: '/lojas', 'data-rota': '' }, 'Voltar para Lojas'),
      ].filter(Boolean)),
    ]);
  }
}
