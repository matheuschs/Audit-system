import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import DataTable from '../../components/data/DataTable.js';
import { barraFiltros } from '../../components/ui/filtros.js';
import { campoSelecao, campoTexto } from '../../components/ui/campos.js';
import { el, limpar } from '../../utils/dom.js';
import { inteiro, moeda, numero } from '../../utils/format.js';
import { auditorias, erp, importacao } from '../../services/api/auditoriaApi.js';
import toast from '../../components/ui/Toast.js';
import { confirmar } from '../../components/ui/Modal.js';
import sessao from '../../services/sessao.js';
import { icone } from '../../components/ui/icones.js';
import { mensagemDoErro } from '../../services/erros.js';

const ROTULO_SITUACAO = { OK: 'OK', AVISO: 'Aviso', ERRO: 'Erro' };
const SELO_SITUACAO = { OK: 'ok', AVISO: 'atencao', ERRO: 'erro' };

/** Bytes → "1,2 MB" / "340 KB" — sem depender de biblioteca. */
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

/**
 * Importação do saldo de estoque, em quatro passos.
 *
 * O passo de mapeamento existe porque o sistema não pode depender dos nomes
 * de coluna do ERP (RN-01). O mapeamento é SUGERIDO automaticamente, mas
 * quem confirma é o gestor — e ele vê uma amostra real das linhas ao lado de
 * cada escolha, para não mapear "Total a Custo" como quantidade sem perceber.
 */

const PASSOS = ['Arquivo', 'Mapeamento', 'Validação', 'Conclusão'];


/** O que acontece com produto sem cadastro, conforme `importacao.produto_desconhecido` (RN-04). */
const MENSAGEM_POLITICA = {
  CRIAR_AUTOMATICAMENTE: 'Eles serão criados provisórios (inativos); a importação de SKUs da loja '
    + 'completa e ativa o cadastro deles depois.',
  IGNORAR_LINHA: 'Essas linhas serão ignoradas e não entram no saldo da auditoria. Cadastre os SKUs '
    + 'da loja antes, se eles devem ser auditados.',
  BLOQUEAR_IMPORTACAO: 'A configuração desta loja bloqueia a aplicação nesse caso: importe os SKUs da '
    + 'loja primeiro.',
};

export default class ImportacaoPage extends PaginaAutenticada {
  #auditoria = null;
  #envio = null;       // resposta do upload
  #validacao = null;
  #resultado = null;   // resposta do "aplicar"
  #passo = 0;
  #corpo = null;
  #trilha = null;
  #filtrosLinhas = { busca: undefined, situacao: undefined, ordenar: 'linha_numero' };
  #barraLinhas = null;
  #tabelaLinhas = null;

  get titulo() {
    return 'Importar saldo de estoque';
  }

  get subtitulo() {
    return this.#auditoria
      ? `${this.#auditoria.numero} — ${this.#auditoria.loja.nome_loja}`
      : null;
  }

  renderConteudo() {
    this.#trilha = el('ol', { class: 'passos' });
    this.#corpo = el('div', { class: 'pilha' });
    return el('div', { class: 'pilha' }, [this.#trilha, this.#corpo]);
  }

  async aoMontar() {
    try {
      this.#auditoria = await auditorias.obter(this.props.params.id);
      const sub = this.elemento?.querySelector('.pagina-sub');
      if (sub) { sub.textContent = this.subtitulo ?? ''; sub.hidden = !this.subtitulo; }
      this.#irPara(0);
    } catch (erro) {
      this.#corpo.append(el('p', { class: 'login__erro' }, mensagemDoErro(erro, 'Auditoria não encontrada.')));
    }
  }

  #irPara(passo) {
    this.#passo = passo;
    this.#renderTrilha();
    limpar(this.#corpo);

    const telas = [
      () => this.#renderArquivo(),
      () => this.#renderMapeamento(),
      () => this.#renderValidacao(),
      () => this.#renderConclusao(),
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
          // Passo concluído mostra ✓, mas para o leitor de tela ele continua
          // sendo o número do passo — senão a trilha lê "marca de verificação,
          // 2, 3" em vez de "1, 2, 3", e quem não vê perde a contagem.
          el('span', { class: 'passos__numero' }, indice < this.#passo
            ? [el('span', { 'aria-hidden': 'true' }, '✓'), el('span', { class: 'sr-only' }, String(indice + 1))]
            : String(indice + 1)),
          el('span', { class: 'passos__rotulo' }, rotulo),
        ]),
      );
    });
  }

  // --- passo 1: arquivo ----------------------------------------------------

  /**
   * `guards.podeImportarSaldo` (backend) libera em RASCUNHO, AGENDADA e PREPARANDO: o
   * saldo entra ANTES de iniciar a contagem (01/12/2026). Só auditoria iniciada sem
   * saldo, no fluxo anterior (RN-54), ainda o recebe depois de encerrar a contagem.
   */
  #renderArquivo() {
    let arquivoSelecionado = null;

    const entrada = el('input', {
      type: 'file', accept: '.csv,.xlsx', class: 'campo', id: 'arquivo-saldo', hidden: true,
    });
    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });
    const botao = el('button', {
      class: 'btn btn--primario', type: 'button', disabled: true,
    }, 'Enviar arquivo');

    const zonaTexto = el('p', { class: 'upload-zona__texto' }, [
      el('strong', {}, 'Arraste o arquivo aqui'), ' ou clique para escolher — CSV ou XLSX',
    ]);
    const arquivoNome = el('strong', { class: 'upload-arquivo__nome' });
    const arquivoTamanho = el('span', { class: 'sub mono' });
    const botaoRemover = el('button', {
      class: 'btn btn--secundario btn--pequeno', type: 'button',
    }, 'Remover');
    const cartaoArquivo = el('div', { class: 'upload-arquivo', hidden: true }, [
      icone('arquivo', { tamanho: 24, classe: 'upload-arquivo__icone' }),
      el('div', { class: 'upload-arquivo__info' }, [arquivoNome, arquivoTamanho]),
      botaoRemover,
    ]);
    const progresso = el('div', { class: 'upload-progresso', hidden: true }, [
      el('div', { class: 'upload-progresso__barra' }),
    ]);

    const zona = el('div', {
      class: 'upload-zona', tabindex: 0, role: 'button',
      'aria-label': 'Selecionar arquivo de saldo',
    }, zonaTexto);

    const escolherArquivo = (arquivo) => {
      if (!arquivo) return;
      const nomeMinusculo = arquivo.name.toLowerCase();
      if (!nomeMinusculo.endsWith('.csv') && !nomeMinusculo.endsWith('.xlsx')) {
        alerta.textContent = 'Formato não aceito. Selecione um arquivo .csv ou .xlsx.';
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

    // Drag-and-drop: a zona inteira aceita o arquivo, não só o input.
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
        this.#envio = await importacao.enviar(this.props.params.id, arquivoSelecionado, {
          aoProgredir: (percentual) => { barra.style.width = `${percentual}%`; },
        });
        this.#irPara(1);
      } catch (erro) {
        alerta.textContent = mensagemDoErro(erro, 'Não foi possível ler o arquivo.');
        alerta.hidden = false;
        progresso.hidden = true;
        botaoRemover.disabled = false;
      } finally {
        botao.disabled = !arquivoSelecionado;
        botao.textContent = 'Enviar arquivo';
      }
    });

    const alertaErp = el('p', { class: 'login__erro', role: 'alert', hidden: true });
    const botaoErp = el('button', { class: 'btn btn--secundario', type: 'button' }, 'Sincronizar via ERP');

    botaoErp.addEventListener('click', async () => {
      alertaErp.hidden = true;
      botaoErp.disabled = true;
      botaoErp.textContent = 'Sincronizando…';

      try {
        this.#resultado = await erp.sincronizarSaldo(this.props.params.id);
        this.#irPara(3);
      } catch (erro) {
        alertaErp.textContent = erro.codigo === 'ERP_SALDO_DESABILITADO'
          ? 'A sincronização via ERP não está habilitada para esta loja.'
          : mensagemDoErro(erro, 'Não foi possível sincronizar com o ERP.');
        alertaErp.hidden = false;
      } finally {
        botaoErp.disabled = false;
        botaoErp.textContent = 'Sincronizar via ERP';
      }
    });

    const botaoModelo = el('button', { class: 'btn btn--secundario', type: 'button' }, [
      icone('baixar'), 'Baixar planilha padrão',
    ]);
    botaoModelo.addEventListener('click', async () => {
      botaoModelo.disabled = true;
      try {
        await importacao.baixarModelo();
      } catch (erro) {
        toast.erro(mensagemDoErro(erro, 'Não foi possível baixar a planilha padrão.'));
      } finally {
        botaoModelo.disabled = false;
      }
    });

    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Arquivo de saldo'),
      el('p', { class: 'texto-suave' },
        'Aceita CSV e XLSX. O arquivo original é preservado com hash de integridade, ' +
        'como prova de origem do saldo auditado.'),
      el('p', { class: 'texto-suave' }, [
        'Use a ', el('strong', {}, 'planilha padrão'),
        ' — a mesma da importação de SKUs da loja. Colunas mínimas: ',
        el('strong', {}, 'SKU'), ' e ', el('strong', {}, 'Saldo'),
        '. Com a coluna EAN/GTIN, um SKU que não estiver no cadastro é casado pelo código de barras.',
      ]),
      this.#auditoria?.snapshot
        ? el('p', { class: 'aviso aviso--atencao' },
            `Esta auditoria já tem um saldo importado (${inteiro(this.#auditoria.snapshot.total_skus)} SKUs). ` +
            'Importar de novo cria uma nova versão e substitui a anterior.')
        : null,
      el('div', { class: 'formulario' }, [alerta, zona, cartaoArquivo, entrada, progresso]),
      el('div', { class: 'formulario__acoes' }, [
        el('a', {
          class: 'btn btn--primario',
          href: `/auditorias/${this.props.params.id}`, 'data-rota': '',
        }, 'Voltar'),
        botaoModelo,
        botao,
      ]),

      el('hr'),
      el('p', { class: 'texto-suave' },
        'Alternativa ao arquivo: buscar o saldo direto do ERP, quando a loja tiver essa ' +
        'integração habilitada (Fase 8+, seção 7).'),
      el('div', { class: 'formulario' }, [alertaErp]),
      el('div', { class: 'formulario__acoes' }, [botaoErp]),

    ]);
  }

  // --- passo 2: mapeamento -------------------------------------------------

  #renderMapeamento() {
    const { colunas, amostra, mapeamento_sugerido: sugerido, campos_disponiveis: campos } = this.#envio;
    const selects = new Map();
    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });

    const opcoes = [
      { valor: '', rotulo: '— não importar —' },
      ...campos.map((c) => ({
        valor: c.campo,
        rotulo: c.obrigatorio ? `${c.rotulo} *` : c.rotulo,
      })),
    ];

    const linhas = colunas.map((coluna, indice) => {
      const select = el('select', { class: 'campo', 'aria-label': `Campo para a coluna ${coluna}` },
        opcoes.map((o) => el('option', { value: o.valor }, o.rotulo)));
      select.value = sugerido[coluna] ?? '';
      selects.set(coluna, select);

      // Amostra real da coluna: é o que impede mapear "Total a Custo" como
      // quantidade sem perceber.
      const exemplos = amostra.slice(0, 3).map((linha) => linha[indice]).filter((v) => v !== '');

      return el('tr', {}, [
        el('td', { dataset: { label: 'Coluna do arquivo' } },
          el('strong', { class: 'mono' }, coluna)),
        el('td', { dataset: { label: 'Exemplos' }, class: 'mono texto-suave' },
          exemplos.length ? exemplos.join(' · ') : '(vazio)'),
        el('td', { dataset: { label: 'Campo do sistema' } }, select),
      ]);
    });

    const separador = el('select', { class: 'campo', 'aria-label': 'Separador decimal' }, [
      el('option', { value: ',' }, 'Vírgula — 1.234,56'),
      el('option', { value: '.' }, 'Ponto — 1,234.56'),
    ]);
    // O arquivo só sugere; sem sugestão clara, a vírgula (padrão) vem marcada e o usuário confirma.
    separador.value = this.#envio.separador_decimal_sugerido || ',';

    const botao = el('button', { class: 'btn btn--primario', type: 'button' }, 'Validar arquivo');
    botao.addEventListener('click', async () => {
      const mapa = {};
      for (const [coluna, select] of selects) {
        if (select.value) mapa[coluna] = select.value;
      }

      alerta.hidden = true;
      botao.disabled = true;
      botao.textContent = 'Validando…';

      try {
        this.#validacao = await importacao.validar(
          this.props.params.id,
          this.#envio.importacao.id,
          { mapeamento: mapa, separador_decimal: separador.value },
        );
        this.#irPara(2);
      } catch (erro) {
        const problemas = erro.detalhes?.problemas;
        alerta.textContent = problemas?.length
          ? problemas.join(' ')
          : mensagemDoErro(erro, 'Não foi possível validar o arquivo.');
        alerta.hidden = false;
      } finally {
        botao.disabled = false;
        botao.textContent = 'Validar arquivo';
      }
    });

    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Mapeamento de colunas'),
      el('p', { class: 'texto-suave' },
        'Confira para onde vai cada coluna do arquivo. Campos marcados com * são obrigatórios.'),
      this.#envio.campos_obrigatorios_faltando?.length
        ? el('p', { class: 'aviso aviso--atencao' },
            'Não foi possível sugerir todos os campos obrigatórios. Selecione manualmente.')
        : null,
      alerta,

      el('div', { class: 'tabela-wrapper' },
        el('div', { class: 'tabela__scroll' },
          el('table', { class: 'tabela' }, [
            el('thead', {}, el('tr', {}, [
              el('th', {}, 'Coluna do arquivo'),
              el('th', {}, 'Exemplos'),
              el('th', {}, 'Campo do sistema'),
            ])),
            el('tbody', {}, linhas),
          ]))),

      el('div', { class: 'formulario__linha cartao__nota' }, [
        el('label', { class: 'rotulo' }, 'Separador decimal'),
        separador,
        el('span', { class: 'texto-suave' },
          'Confira o separador do arquivo. Com vírgula, "1.234" é lido como mil duzentos e trinta e '
          + 'quatro (milhar); se o arquivo usa ponto decimal com 3 casas, escolha Ponto.'),
      ]),

      el('div', { class: 'formulario__acoes' }, [
        el('button', {
          class: 'btn btn--secundario', type: 'button', onclick: () => this.#irPara(0),
        }, 'Trocar arquivo'),
        botao,
      ]),
    ]);
  }

  // --- passo 3: validação --------------------------------------------------

  #renderValidacao() {
    const v = this.#validacao;
    const podeAplicar = v.pode_aplicar;

    const cartoes = el('div', { class: 'metricas' }, [
      metrica('Linhas lidas', inteiro(v.total_linhas)),
      metrica('Linhas válidas', inteiro(v.linhas_validas), podeAplicar ? 'ok' : null),
      metrica('Ignoradas (sem saldo)', inteiro(v.linhas_ignoradas_sem_saldo ?? 0)),
      metrica('Erros', inteiro(v.resumo.total_erros), v.resumo.total_erros ? 'erro' : null),
      metrica('Avisos', inteiro(v.resumo.total_avisos), v.resumo.total_avisos ? 'atencao' : null),
    ]);

    const botao = el('button', {
      class: 'btn btn--primario', type: 'button', disabled: !podeAplicar,
    }, 'Aplicar e criar snapshot');

    botao.addEventListener('click', async () => {
      botao.disabled = true;
      botao.textContent = 'Aplicando…';
      try {
        this.#resultado = await importacao.aplicar(this.props.params.id, this.#envio.importacao.id);
        // Saldo depois da contagem: a importação já apurou as divergências — vai direto a elas.
        if (this.#resultado.apuracao) {
          toast.sucesso('Saldo importado. As divergências foram apuradas.');
          this.props.router.navegar(`/auditorias/${this.props.params.id}/divergencias`);
          return;
        }
        this.#irPara(3);
      } catch (erro) {
        toast.erro(mensagemDoErro(erro, 'Não foi possível aplicar a importação.'));
        botao.disabled = false;
        botao.textContent = 'Aplicar e criar snapshot';
      }
    });

    const problemas = v.resumo.total_erros + v.resumo.total_avisos;
    const ignoradas = v.linhas_ignoradas_sem_saldo ?? 0;
    const fraseIgnoradas = ignoradas > 0
      ? ` ${inteiro(ignoradas)} ignorada(s) por não terem saldo em estoque.`
      : '';
    const resumoFrase = problemas > 0
      ? `Relatório processado. ${inteiro(v.total_linhas)} registro(s) encontrado(s), ` +
        `${inteiro(v.linhas_validas)} válido(s), ${inteiro(problemas)} precisam de atenção.${fraseIgnoradas}`
      : `Relatório processado com sucesso. ${inteiro(v.total_linhas)} registro(s) encontrado(s), ` +
        `${inteiro(v.linhas_validas)} com saldo em estoque.${fraseIgnoradas}`;

    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Resultado da validação'),
      el('p', {}, resumoFrase),
      cartoes,

      podeAplicar
        ? el('p', { class: 'aviso aviso--ok' },
            'Nenhum erro bloqueante. O arquivo pode ser aplicado.')
        : el('p', { class: 'aviso aviso--erro' },
            'Há erros que impedem a importação. Corrija o arquivo ou ajuste o mapeamento.'),

      v.casados_por_ean > 0
        ? el('p', { class: 'aviso aviso--ok' },
            `${inteiro(v.casados_por_ean)} linha(s) com SKU fora do cadastro foram associadas ao ` +
            'produto certo pelo código de barras (EAN/GTIN).')
        : null,

      v.produtos_nao_cadastrados > 0
        ? el('p', { class: `aviso aviso--${v.politica_produto_desconhecido === 'BLOQUEAR_IMPORTACAO' ? 'erro' : 'atencao'}` },
            `${inteiro(v.produtos_nao_cadastrados)} produto(s) do arquivo não estão cadastrados nesta loja. ` +
            (MENSAGEM_POLITICA[v.politica_produto_desconhecido] ?? MENSAGEM_POLITICA.CRIAR_AUTOMATICAMENTE))
        : null,

      this.#renderPreviaLinhas(),

      el('div', { class: 'formulario__acoes' }, [
        el('button', {
          class: 'btn btn--secundario', type: 'button', onclick: () => this.#irPara(1),
        }, 'Ajustar mapeamento'),
        botao,
      ]),
    ]);
  }

  /**
   * Prévia paginável de TODA linha do arquivo (não só uma amostra) — busca,
   * filtro por situação e ordenação, reaproveitando `DataTable` +
   * `barraFiltros` exatamente como as demais telas de listagem do sistema.
   * Sem isso, um arquivo de 12 mil linhas só dava pra conferir pelas 20
   * primeiras ocorrências de erro, sem contexto do resto.
   */
  #renderPreviaLinhas() {
    // Reseta a cada chamada: se o gestor voltar e revalidar, os campos de
    // filtro nascem vazios de novo — o estado antigo não pode sobreviver a
    // uma tabela nova.
    this.#filtrosLinhas = { busca: undefined, situacao: undefined, ordenar: 'linha_numero' };

    const busca = campoTexto({
      rotulo: 'Buscar', nome: 'busca_linha', placeholder: 'Código ou descrição',
    });
    const situacao = campoSelecao({
      rotulo: 'Situação', nome: 'situacao_linha', vazio: 'Todas as linhas',
      opcoes: [
        { valor: 'ERRO', rotulo: 'Só erros' },
        { valor: 'AVISO', rotulo: 'Só avisos' },
        { valor: 'OK', rotulo: 'Só sem problema' },
      ],
    });
    const ordenar = campoSelecao({
      rotulo: 'Ordenar por', nome: 'ordenar_linha', valor: 'linha_numero',
      opcoes: [
        { valor: 'linha_numero', rotulo: 'Ordem do arquivo' },
        { valor: 'situacao_problemas', rotulo: 'Problemas primeiro' },
      ],
    });

    this.#tabelaLinhas = this.filho(new DataTable({
      colunas: [
        {
          rotulo: 'Linha', alinhamento: 'direita',
          render: (l) => el('span', { class: 'mono' }, String(l.linha_numero)),
        },
        {
          rotulo: 'Código do produto',
          render: (l) => el('span', { class: 'mono' }, l.codigo_produto || '—'),
        },
        {
          rotulo: 'Descrição',
          render: (l) => el('span', {}, l.descricao || '—'),
        },
        {
          rotulo: 'Quantidade', alinhamento: 'direita',
          render: (l) => el('span', { class: 'mono' }, l.quantidade === null ? '—' : numero(l.quantidade)),
        },
        {
          rotulo: 'Custo unitário', alinhamento: 'direita',
          render: (l) => el('span', { class: 'mono' }, l.custo_unitario === null ? '—' : moeda(l.custo_unitario)),
        },
        {
          rotulo: 'Preço de venda', alinhamento: 'direita',
          render: (l) => el('span', { class: 'mono' }, l.preco_venda === null ? '—' : moeda(l.preco_venda)),
        },
        {
          rotulo: 'Situação',
          render: (l) => el('span', { class: `selo selo--${SELO_SITUACAO[l.situacao]}` }, ROTULO_SITUACAO[l.situacao]),
        },
        {
          rotulo: 'Observação',
          render: (l) => (l.mensagens?.length
            ? el('span', { class: 'sub' }, l.mensagens.map((m) => m.mensagem).join(' '))
            : '—'),
        },
      ],
      carregar: (cursor) => importacao.linhas(this.props.params.id, this.#envio.importacao.id, {
        ...this.#filtrosLinhas, cursor, limit: 50,
      }),
      vazio: 'Nenhuma linha nesta seleção.',
    }));

    const aplicarFiltro = () => {
      this.#filtrosLinhas = {
        busca: busca.valor() || undefined,
        situacao: situacao.valor() || undefined,
        ordenar: ordenar.valor(),
      };
      this.#tabelaLinhas.recarregar();
      this.#barraLinhas.atualizar();
    };

    let temporizador;
    busca.input.addEventListener('input', () => {
      clearTimeout(temporizador);
      temporizador = setTimeout(aplicarFiltro, 300);
    });
    situacao.input.addEventListener('change', aplicarFiltro);
    ordenar.input.addEventListener('change', aplicarFiltro);

    this.#barraLinhas = barraFiltros({
      campos: [busca.elemento, situacao.elemento, ordenar.elemento],
      estado: this.#filtrosLinhas,
      // ordenar sempre tem valor (não restringe resultado); só busca e
      // situação de fato filtram o que aparece.
      chaves: ['busca', 'situacao'],
      aoLimpar: () => {
        busca.definir('');
        situacao.definir('');
        Object.assign(this.#filtrosLinhas, { busca: undefined, situacao: undefined });
        this.#tabelaLinhas.recarregar();
        this.#barraLinhas.atualizar();
      },
    });

    const container = el('div');
    this.#tabelaLinhas.mount(container);

    return el('div', { class: 'pilha pilha--compacta' }, [this.#barraLinhas.elemento, container]);
  }

  // --- passo 4: conclusão --------------------------------------------------

  #renderConclusao() {
    const r = this.#resultado;
    const s = r.snapshot;

    return el('section', { class: 'cartao' }, [
      el('h2', { class: 'cartao__titulo' }, 'Saldo importado'),

      el('div', { class: 'metricas' }, [
        metrica('SKUs', inteiro(s.total_skus)),
        metrica('Quantidade teórica', inteiro(s.total_quantidade)),
        metrica('Valor a custo', moeda(s.total_valor_custo)),
        metrica('Valor a venda', moeda(s.total_valor_venda)),
      ]),

      el('dl', { class: 'resumo' }, [
        el('dt', {}, 'Versão do snapshot'), el('dd', {}, `v${s.versao}`),
        el('dt', {}, 'Hash de integridade'),
        el('dd', { class: 'codigo-tecnico', title: s.hash }, `${s.hash.slice(0, 24)}…`),
        el('dt', {}, 'Produtos criados'), el('dd', {}, inteiro(r.produtos_criados, { vazio: '0' })),
        el('dt', {}, 'Itens ignorados'), el('dd', {}, inteiro(r.itens_ignorados, { vazio: '0' })),
      ]),

      el('p', { class: 'aviso aviso--atencao' },
        'O saldo ainda pode ser reimportado. Ao iniciar a auditoria, ele será congelado ' +
        'e não poderá mais ser alterado por nenhum caminho.'),

      el('div', { class: 'formulario__acoes' }, [
        el('a', {
          class: 'btn btn--secundario',
          href: `/auditorias/${this.props.params.id}/saldo`, 'data-rota': '',
        }, 'Conferir itens'),
        el('a', {
          class: 'btn btn--primario',
          href: `/auditorias/${this.props.params.id}`, 'data-rota': '',
        }, 'Voltar para a auditoria'),
        // O próximo passo natural: sem voltar ao detalhe para só então iniciar.
        sessao.pode('auditoria.iniciar') ? el('button', {
          class: 'btn btn--destaque', type: 'button',
          onclick: (e) => this.#iniciarContagem(e.currentTarget),
        }, 'Iniciar contagem') : null,
      ].filter(Boolean)),
    ]);
  }

  async #iniciarContagem(botao) {
    const id = this.props.params.id;
    const ok = await confirmar({
      titulo: 'Iniciar a auditoria',
      mensagem: 'O saldo importado será congelado e não poderá mais ser alterado. '
        + 'Os parâmetros vigentes ficam gravados nesta auditoria. Confirma?',
      rotuloConfirmar: 'Iniciar',
    });
    if (!ok) return;
    botao.disabled = true;
    try {
      await auditorias.iniciar(id);
      toast.sucesso('Auditoria iniciada. O snapshot foi congelado.');
      this.props.router.navegar(`/auditorias/${id}`);
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível iniciar a contagem.'), {
        titulo: erro.codigo === 'PENDENCIAS' ? 'Pendências impedem a operação' : undefined,
      });
      botao.disabled = false;
    }
  }
}

function metrica(rotulo, valor, tom) {
  return el('div', { class: `metrica ${tom ? `metrica--${tom}` : ''}` }, [
    el('span', { class: 'metrica__rotulo' }, rotulo),
    el('strong', { class: 'metrica__valor' }, valor),
  ]);
}
