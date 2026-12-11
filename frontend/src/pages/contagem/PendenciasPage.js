import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import { abrirModal, confirmar } from '../../components/ui/Modal.js';
import { campoArea, campoTexto } from '../../components/ui/campos.js';
import { el, limpar } from '../../utils/dom.js';
import { dataHora, numero } from '../../utils/format.js';
import contagemApi from '../../services/api/contagemApi.js';
import tratativaApi from '../../services/api/tratativaApi.js';
import { produtos as produtosApi } from '../../services/api/cadastroApi.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import { galeriaEvidencias } from '../../components/tratativa/GaleriaEvidencias.js';
import { abrirVisualizadorEvidencias } from '../../components/tratativa/VisualizadorEvidencias.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * Fila de códigos não reconhecidos (RN-10).
 *
 * Estas leituras existem porque o auditor bipou algo que estava fisicamente
 * na prateleira e o sistema não soube identificar. O produto existe; o
 * cadastro é que está incompleto. Descartar por padrão seria apagar estoque
 * real — por isso nada some daqui sem uma decisão explícita, e a auditoria não
 * fecha enquanto a fila não estiver vazia.
 *
 * O agrupamento é por código: o gestor reconhece a etiqueta uma vez e a
 * decisão vale para todas as leituras daquele código.
 *
 * Cada código traz a FOTO, a observação e a SUGESTÃO de produto do auditor.
 * Com elas o gestor decide entre três saídas:
 * vincular a um produto que já existe, cadastrar o SKU que falta no catálogo
 * da loja (e vincular na mesma ação) ou descartar.
 */

export default class PendenciasPage extends PaginaAutenticada {
  #corpo = null;
  #pendencias = [];
  #lojaId = null;
  #blobUrls = [];

  get titulo() {
    return 'Códigos não identificados';
  }

  get subtitulo() {
    return 'Resolva cada código antes de fechar a auditoria.';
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
    this.#corpo = el('div', { class: 'pilha' },
      el('p', { class: 'texto-suave' }, 'Carregando…'));
    return this.#corpo;
  }

  async aoMontar() {
    this.aoDestruir(() => this.#revogarFotos());
    await this.#carregar();
  }

  #revogarFotos() {
    for (const url of this.#blobUrls) URL.revokeObjectURL(url);
    this.#blobUrls = [];
  }

  async #urlDaFoto(foto) {
    const r = await tratativaApi.evidencias.baixar(this.props.params.id, foto.id);
    this.#blobUrls.push(r.url);
    return r;
  }

  async #carregar() {
    try {
      const resposta = await contagemApi.pendencias(this.props.params.id);
      this.#pendencias = resposta.data ?? [];
      this.#lojaId = resposta.loja_id ?? null;
      this.#revogarFotos();
      this.#renderizar();
    } catch (erro) {
      limpar(this.#corpo);
      this.#corpo.append(
        el('p', { class: 'login__erro' },
          mensagemDoErro(erro, 'Não foi possível carregar as pendências.')),
      );
    }
  }

  #renderizar() {
    limpar(this.#corpo);

    if (!this.#pendencias.length) {
      this.#corpo.append(
        el('section', { class: 'cartao' }, [
          el('h2', { class: 'cartao__titulo' }, 'Nenhum código pendente'),
          el('p', { class: 'texto-suave' },
            'Todas as leituras foram identificadas.'),
        ]),
      );
      return;
    }

    this.#corpo.append(
      el('p', { class: 'aviso aviso--atencao' }, [
        el('strong', {}, `${this.#pendencias.length} código(s) sem identificação. `),
        'Cada leitura foi preservada: confira o que o auditor enviou, vincule ao produto correto, cadastre o SKU ',
        'que falta ou descarte com justificativa.',
      ]),
      el('div', { class: 'pilha pilha--compacta' },
        this.#pendencias.map((p) => this.#renderPendencia(p))),
    );
  }

  #renderPendencia(p) {
    return el('section', { class: 'cartao pendencia' }, [
      el('div', { class: 'pendencia__cabecalho' }, [
        el('div', {}, [
          el('strong', { class: 'pendencia__codigo mono' }, p.codigo_lido),
          el('span', { class: 'sub' }, [
            `${p.total_leituras} leitura(s) · ${numero(p.quantidade)} unidade(s)`,
            p.auditores?.length ? ` · ${p.auditores.join(', ')}` : '',
          ]),
          el('span', { class: 'sub' },
            `Primeira em ${dataHora(p.primeira_leitura_em)}`),
        ]),
      ]),
      this.#renderFotos(p),
      this.#renderNotas(p),
      el('div', { class: 'pendencia__acoes' }, [
        el('button', {
          class: 'btn btn--primario btn--pequeno',
          type: 'button',
          onclick: () => this.#abrirVinculo(p),
        }, 'Vincular a um produto'),
        sessao.pode('produto.criar') && this.#lojaId
          ? el('button', {
              class: 'btn btn--secundario btn--pequeno',
              type: 'button',
              onclick: () => this.#abrirCadastro(p),
            }, 'Cadastrar SKU')
          : null,
        el('button', {
          class: 'btn btn--secundario btn--pequeno',
          type: 'button',
          onclick: () => this.#abrirDescarte(p),
        }, 'Descartar'),
      ]),
    ]);
  }

  /** Fotos do produto tiradas pelo auditor, com a observação de cada uma. */
  #renderFotos(p) {
    const fotos = p.fotos ?? [];
    if (!fotos.length) {
      if (p.notas?.length) return null;
      return el('p', { class: 'pendencia__sem-foto sub' },
        'O auditor não enviou foto nem observação: vincule a um produto, cadastre o SKU na loja ou descarte.');
    }
    const observacoes = fotos.filter((f) => f.descricao);
    return el('div', { class: 'pendencia__fotos' }, [
      galeriaEvidencias({
        evidencias: fotos,
        carregarUrl: (foto) => this.#urlDaFoto(foto).then((r) => r.url),
        aoAbrir: (indice) => abrirVisualizadorEvidencias({
          evidencias: fotos,
          indiceInicial: indice,
          carregarUrl: (foto) => this.#urlDaFoto(foto),
          aoRevogar: () => {},
        }),
      }),
      ...observacoes.map((f) => el('p', { class: 'pendencia__observacao' }, [
        el('strong', {}, `${f.enviado_por ?? 'Auditor'}: `), f.descricao,
      ])),
    ]);
  }

  /** Observações e sugestões do auditor; a sugestão só vale se o gestor confirmar. */
  #renderNotas(p) {
    const notas = p.notas ?? [];
    if (!notas.length) return null;

    const sugestoes = new Map();
    for (const nota of notas) {
      if (nota.produto_sugerido) sugestoes.set(nota.produto_sugerido.id, nota);
    }

    return el('div', { class: 'pendencia__fotos' }, [
      ...notas.filter((n) => n.observacao).map((n) => el('p', { class: 'pendencia__observacao' }, [
        el('strong', {}, `${n.autor ?? 'Auditor'}: `), n.observacao,
      ])),
      ...[...sugestoes.values()].map((n) => el('div', { class: 'pendencia__sugestao' }, [
        el('p', {}, [
          el('span', { class: 'sub' }, `${n.autor ?? 'Auditor'} sugere:`),
          el('strong', {}, n.produto_sugerido.descricao),
          el('span', { class: 'sub mono' }, n.produto_sugerido.codigo_produto),
        ]),
        el('button', {
          class: 'btn btn--secundario btn--pequeno',
          type: 'button',
          onclick: () => this.#confirmarSugestao(p, n.produto_sugerido),
        }, 'Confirmar sugestão'),
      ])),
    ]);
  }

  async #confirmarSugestao(pendencia, produto) {
    const confirmado = await confirmar({
      titulo: 'Confirmar sugestão',
      mensagem: `As ${pendencia.total_leituras} leitura(s) do código ${pendencia.codigo_lido} passam a contar para `
        + `${produto.descricao} (${produto.codigo_produto}).`,
      rotuloConfirmar: 'Vincular',
    });
    if (!confirmado) return;
    try {
      const resultado = await contagemApi.vincularPendencia(
        this.props.params.id,
        pendencia.primeiro_scan_id,
        { produto_id: produto.id, aplicar_a_todos_do_codigo: true },
      );
      toast.sucesso(`${resultado.leituras_resolvidas} leitura(s) vinculadas a ${produto.descricao}.`);
      await this.#carregar();
    } catch (erro) {
      toast.erro(mensagemDoErro(erro, 'Não foi possível vincular.'));
    }
  }

  // --- cadastrar SKU ---------------------------------------------------------

  /**
   * Cadastra o SKU que falta no catálogo da loja e vincula todas as leituras
   * do código a ele. Duas chamadas que já existiam (criar produto, vincular
   * pendência) em sequência: se a segunda falhar, o produto já está no
   * cadastro e o gestor só precisa vincular.
   */
  #abrirCadastro(pendencia) {
    const ehBarras = /^\d{8}$|^\d{12,14}$/.test(pendencia.codigo_lido);
    const sku = campoTexto({
      rotulo: 'SKU (código do produto)', nome: 'codigo_produto', obrigatorio: true, maxlength: 50,
      valor: ehBarras ? '' : pendencia.codigo_lido,
      dica: 'O mesmo código da planilha padrão / do ERP.',
    });
    const descricao = campoTexto({
      rotulo: 'Nome do produto', nome: 'descricao', obrigatorio: true, maxlength: 255,
      valor: pendencia.fotos?.find((f) => f.descricao)?.descricao
        ?? pendencia.notas?.find((n) => n.observacao)?.observacao ?? '',
    });
    const ean = campoTexto({
      rotulo: 'EAN/GTIN', nome: 'codigo_barras', maxlength: 14,
      valor: ehBarras ? pendencia.codigo_lido : '',
      dica: ehBarras ? 'Preenchido com o código bipado.' : 'Opcional.',
    });
    const categoria = campoTexto({ rotulo: 'Categoria', nome: 'categoria', maxlength: 100 });

    abrirModal({
      titulo: `Cadastrar SKU para ${pendencia.codigo_lido}`,
      largura: '34rem',
      conteudo: el('div', { class: 'formulario' }, [
        el('p', { class: 'modal__mensagem' }, [
          'O produto entra no catálogo da loja desta auditoria e as ',
          el('strong', {}, `${pendencia.total_leituras} leitura(s)`),
          ' deste código passam a contar para ele.',
        ]),
        sku.elemento, descricao.elemento, ean.elemento, categoria.elemento,
      ]),
      acoes: [
        { rotulo: 'Cancelar' },
        {
          rotulo: 'Cadastrar e vincular',
          classe: 'btn--primario',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            if (!sku.valor()) { sku.definirErro('Informe o SKU.'); return; }
            if (!descricao.valor()) { descricao.definirErro('Informe o nome do produto.'); return; }
            let produto;
            try {
              produto = await produtosApi.criar({
                loja_id: this.#lojaId,
                codigo_produto: sku.valor(),
                descricao: descricao.valor(),
                ...(categoria.valor() ? { categoria: categoria.valor() } : {}),
                ...(ean.valor()
                  ? { codigos_barras: [{ codigo_barras: ean.valor(), principal: true, fator_conversao: 1 }] }
                  : {}),
              });
            } catch (erro) {
              sku.definirErro(mensagemDoErro(erro, 'Não foi possível cadastrar o produto.'));
              return;
            }
            try {
              const resultado = await contagemApi.vincularPendencia(
                this.props.params.id,
                pendencia.primeiro_scan_id,
                { produto_id: produto.id, aplicar_a_todos_do_codigo: true },
              );
              toast.sucesso(
                `SKU ${produto.codigo_produto} cadastrado; ${resultado.leituras_resolvidas} leitura(s) vinculadas.`,
              );
            } catch (erro) {
              toast.erro(mensagemDoErro(erro,
                'O produto foi cadastrado, mas o vínculo falhou. Use "Vincular a um produto".'));
            }
            fechar();
            await this.#carregar();
          },
        },
      ],
    });
  }

  // --- vincular --------------------------------------------------------------

  #abrirVinculo(pendencia) {
    const busca = campoTexto({
      rotulo: 'Buscar produto',
      nome: 'q',
      dica: 'Código, descrição ou outro código de barras já cadastrado.',
      autocomplete: 'off',
    });

    const resultados = el('div', { class: 'busca-resultados' },
      el('p', { class: 'texto-suave' }, 'Digite ao menos dois caracteres.'));

    let selecionado = null;
    let temporizador;

    busca.input.addEventListener('input', () => {
      clearTimeout(temporizador);
      const termo = busca.valor();
      if (termo.length < 2) {
        limpar(resultados);
        resultados.append(el('p', { class: 'texto-suave' }, 'Digite ao menos dois caracteres.'));
        return;
      }
      // Espera o gestor parar de digitar: uma requisição por tecla numa lista
      // de dezenas de milhares de produtos é ruído puro.
      temporizador = setTimeout(async () => {
        try {
          const { data } = await contagemApi.buscar(this.props.params.id, termo);
          limpar(resultados);
          if (!data.length) {
            resultados.append(el('p', { class: 'texto-suave' }, 'Nenhum produto encontrado.'));
            return;
          }
          resultados.append(...data.map((produto) =>
            el('button', {
              class: 'busca-resultado',
              type: 'button',
              onclick: (e) => {
                selecionado = produto;
                for (const outro of resultados.querySelectorAll('.busca-resultado')) {
                  outro.classList.remove('busca-resultado--ativo');
                }
                e.currentTarget.classList.add('busca-resultado--ativo');
              },
            }, [
              el('strong', {}, produto.descricao),
              el('span', { class: 'sub mono' }, produto.codigo_produto),
            ])));
        } catch (erro) {
          limpar(resultados);
          resultados.append(el('p', { class: 'login__erro' }, mensagemDoErro(erro, 'Falha na busca.')));
        }
      }, 300);
    });

    abrirModal({
      titulo: `Vincular ${pendencia.codigo_lido}`,
      largura: '38rem',
      conteudo: el('div', { class: 'formulario' }, [
        el('p', { class: 'modal__mensagem' }, [
          `As ${pendencia.total_leituras} leitura(s) deste código passam a contar para o produto `,
          'escolhido. O código lido continua gravado em cada uma delas.',
        ]),
        busca.elemento,
        resultados,
      ]),
      acoes: [
        { rotulo: 'Cancelar' },
        {
          rotulo: 'Vincular',
          classe: 'btn--primario',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            if (!selecionado) {
              busca.definirErro('Escolha o produto na lista.');
              return;
            }
            try {
              const resultado = await contagemApi.vincularPendencia(
                this.props.params.id,
                pendencia.primeiro_scan_id,
                { produto_id: selecionado.id, aplicar_a_todos_do_codigo: true },
              );
              toast.sucesso(
                `${resultado.leituras_resolvidas} leitura(s) vinculadas a ${selecionado.descricao}.`,
              );
              fechar();
              await this.#carregar();
            } catch (erro) {
              busca.definirErro(mensagemDoErro(erro, 'Não foi possível vincular.'));
            }
          },
        },
      ],
    });
  }

  // --- descartar -------------------------------------------------------------

  #abrirDescarte(pendencia) {
    const motivo = campoArea({
      rotulo: 'Por que estas leituras serão descartadas? (opcional)',
      nome: 'motivo',
      linhas: 3,
      dica: 'Fica no histórico. As leituras continuam gravadas, apenas param de contar.',
    });

    abrirModal({
      titulo: `Descartar ${pendencia.codigo_lido}`,
      conteudo: el('div', { class: 'formulario' }, [
        el('p', { class: 'aviso aviso--atencao' }, [
          el('strong', {}, `${numero(pendencia.quantidade)} unidade(s) `),
          'deixam de contar nesta auditoria. Descarte só o que foi bipado por engano — ',
          'um código de etiqueta de gôndola, por exemplo.',
        ]),
        motivo.elemento,
      ]),
      acoes: [
        { rotulo: 'Voltar' },
        {
          rotulo: 'Descartar',
          classe: 'btn--perigo',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            try {
              const resultado = await contagemApi.descartarPendencia(
                this.props.params.id,
                pendencia.primeiro_scan_id,
                { ...(motivo.valor().trim() ? { motivo: motivo.valor().trim() } : {}), aplicar_a_todos_do_codigo: true },
              );
              toast.sucesso(`${resultado.leituras_descartadas} leitura(s) descartadas.`);
              fechar();
              await this.#carregar();
            } catch (erro) {
              motivo.definirErro(mensagemDoErro(erro, 'Não foi possível descartar.'));
            }
          },
        },
      ],
    });
  }
}
