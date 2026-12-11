import { abrirModal } from '../../components/ui/Modal.js';
import { el, limpar } from '../../utils/dom.js';
import { inteiro } from '../../utils/format.js';
import { icone } from '../../components/ui/icones.js';
import { importacaoProdutos } from '../../services/api/cadastroApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import toast from '../../components/ui/Toast.js';

/**
 * Importação em massa de SKUs, em três passos dentro de um modal.
 *
 *   1. Arquivo   — escolher/arrastar a planilha e baixar o modelo.
 *   2. Prévia    — o que o sistema entendeu, antes de gravar qualquer coisa.
 *   3. Resultado — o que foi criado e o que ficou de fora.
 *
 * Modal e não página própria porque o gesto pertence à aba Produtos: quem
 * importa está olhando o catálogo e volta para ele. A tela cheia é o desenho
 * certo para a importação de SALDO, que tem passo de mapeamento e pertence a
 * uma auditoria específica — aqui isso seria tirar a pessoa do lugar por nada.
 *
 * O rodapé próprio (`.formulario__acoes` dentro do corpo) em vez do
 * `acoes` do `abrirModal`: os botões mudam a cada passo, e o rodapé do
 * componente é fixo na abertura.
 */

const EXTENSOES_ACEITAS = /\.(csv|xlsx)$/i;

const SELO_SITUACAO = { NOVO: 'ok', COMPLETAR: 'ok', VINCULAR_EAN: 'ok', EXISTENTE: 'info', ERRO: 'erro' };
const ROTULO_SITUACAO = {
  NOVO: 'Novo',
  COMPLETAR: 'Completa provisório',
  VINCULAR_EAN: 'Ganha código de barras',
  EXISTENTE: 'Já existe',
  ERRO: 'Erro',
};

const FILTROS = [
  { valor: 'TODAS', rotulo: 'Todas as linhas' },
  { valor: 'ERRO', rotulo: 'Só com erro' },
  { valor: 'EXISTENTE', rotulo: 'Só as que já existem' },
  { valor: 'NOVO', rotulo: 'Só as novas' },
  { valor: 'COMPLETAR', rotulo: 'Só as que completam provisórios' },
];

/** Bytes → "1,2 MB". Mesmo formato da importação de saldo. */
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

/**
 * @param {{ aoImportar?: () => void }} opcoes
 *        O catálogo é ÚNICO: a planilha vale para todas as lojas, sem escolher
 *        destino. `aoImportar` é chamado quando algum produto entrou de fato no
 *        cadastro, e é o gatilho para a tabela recarregar.
 */
export function abrirImportacaoSkus({ aoImportar } = {}) {
  const corpo = el('div', { class: 'pilha' });

  let arquivo = null;
  let validacao = null;

  const modal = abrirModal({
    titulo: 'Importar SKUs',
    largura: '58rem',
    conteudo: corpo,
    acoes: [],
  });

  const mostrar = (secao) => {
    limpar(corpo);
    corpo.append(secao);
  };

  // --- passo 1: arquivo ----------------------------------------------------

  function renderArquivo() {
    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });
    const entrada = el('input', { type: 'file', accept: '.csv,.xlsx', hidden: true });

    const zona = el('div', {
      class: 'upload-zona', tabindex: 0, role: 'button',
      'aria-label': 'Selecionar planilha de produtos',
    }, el('p', { class: 'upload-zona__texto' }, [
      el('strong', {}, 'Arraste a planilha aqui'),
      ' ou clique para escolher — CSV ou XLSX',
    ]));

    const nome = el('strong', { class: 'upload-arquivo__nome' });
    const tamanho = el('span', { class: 'sub mono' });
    const remover = el('button', { class: 'btn btn--secundario btn--pequeno', type: 'button' }, 'Remover');
    const cartao = el('div', { class: 'upload-arquivo', hidden: true }, [
      icone('arquivo', { tamanho: 24, classe: 'upload-arquivo__icone' }),
      el('div', { class: 'upload-arquivo__info' }, [nome, tamanho]),
      remover,
    ]);

    const progresso = el('div', { class: 'upload-progresso', hidden: true }, [
      el('div', { class: 'upload-progresso__barra' }),
    ]);

    const importar = el('button', {
      class: 'btn btn--primario', type: 'button', disabled: true,
    }, 'Importar');

    const escolher = (selecionado) => {
      if (!selecionado) return;
      if (!EXTENSOES_ACEITAS.test(selecionado.name)) {
        // O .xls é citado por nome porque é o engano comum, e a recusa
        // genérica não diria o que fazer a respeito.
        alerta.textContent = /\.xls$/i.test(selecionado.name)
          ? 'Arquivos .xls (Excel 97-2003) não são aceitos. Abra a planilha no Excel e use '
            + '"Salvar como" para gravar em .xlsx, ou exporte em .csv.'
          : 'Formato não aceito. Selecione um arquivo .csv ou .xlsx.';
        alerta.hidden = false;
        return;
      }
      alerta.hidden = true;
      arquivo = selecionado;
      nome.textContent = selecionado.name;
      tamanho.textContent = tamanhoLegivel(selecionado.size);
      zona.hidden = true;
      cartao.hidden = false;
      importar.disabled = false;
    };

    remover.addEventListener('click', () => {
      arquivo = null;
      entrada.value = '';
      zona.hidden = false;
      cartao.hidden = true;
      importar.disabled = true;
    });

    zona.addEventListener('click', () => entrada.click());
    zona.addEventListener('keydown', (evento) => {
      if (evento.key === 'Enter' || evento.key === ' ') {
        evento.preventDefault();
        entrada.click();
      }
    });
    entrada.addEventListener('change', () => escolher(entrada.files?.[0]));

    // Arrastar e soltar na zona inteira, não só no input.
    let arrastos = 0;
    zona.addEventListener('dragover', (e) => e.preventDefault());
    zona.addEventListener('dragenter', (e) => {
      e.preventDefault();
      arrastos += 1;
      zona.classList.add('upload-zona--arrastando');
    });
    zona.addEventListener('dragleave', () => {
      arrastos = Math.max(0, arrastos - 1);
      if (arrastos === 0) zona.classList.remove('upload-zona--arrastando');
    });
    zona.addEventListener('drop', (e) => {
      e.preventDefault();
      arrastos = 0;
      zona.classList.remove('upload-zona--arrastando');
      escolher(e.dataTransfer?.files?.[0]);
    });

    const modelo = el('button', { class: 'btn btn--secundario', type: 'button' }, [
      icone('baixar'), 'Baixar planilha padrão',
    ]);
    modelo.addEventListener('click', async () => {
      modelo.disabled = true;
      try {
        await importacaoProdutos.baixarModelo();
      } catch (erro) {
        toast.erro(mensagemDoErro(erro, 'Não foi possível baixar o modelo.'));
      } finally {
        modelo.disabled = false;
      }
    });

    importar.addEventListener('click', async () => {
      if (!arquivo) return;
      alerta.hidden = true;
      importar.disabled = true;
      remover.disabled = true;
      importar.textContent = 'Conferindo…';
      progresso.hidden = false;
      const barra = progresso.querySelector('.upload-progresso__barra');

      try {
        validacao = await importacaoProdutos.enviar(arquivo, {
          // O catálogo leva a planilha inteira, com estoque zero e negativo. Quem filtra
          // só o positivo é a importação de saldo da auditoria.
          somenteComEstoque: false,
          aoProgredir: (percentual) => { barra.style.width = `${percentual}%`; },
        });
        mostrar(renderPrevia());
      } catch (erro) {
        alerta.textContent = mensagemDoErro(erro, 'Não foi possível ler a planilha.');
        alerta.hidden = false;
        progresso.hidden = true;
        barra.style.width = '0%';
        remover.disabled = false;
        importar.disabled = false;
        importar.textContent = 'Importar';
      }
    });

    return el('section', { class: 'pilha' }, [
      el('p', { class: 'texto-suave' }, [
        'Cadastre vários produtos de uma vez a partir de uma planilha. ',
        el('strong', {}, 'O que entrar aqui vale para todas as lojas'),
        ' — não é preciso escolher a loja nem repetir a importação loja por loja. O sistema confere o '
        + 'arquivo e mostra uma prévia — nada é gravado antes de você confirmar.',
      ]),
      el('p', { class: 'texto-suave' }, [
        'A planilha precisa ter, no mínimo, as colunas ',
        el('strong', {}, 'SKU'), ' e ', el('strong', {}, 'Nome do produto'),
        '. EAN/GTIN, categoria e unidade são opcionais. ',
        'A planilha padrão é a mesma da importação de saldo: um único arquivo serve para as duas.',
      ]),
      el('p', { class: 'texto-suave' },
        'Todos os produtos da planilha entram no catálogo, inclusive os com estoque zero ou negativo. '
        + 'O saldo não é gravado aqui: ele entra na importação de saldo da auditoria.'),
      el('div', { class: 'formulario' }, [alerta, zona, cartao, entrada, progresso]),
      el('div', { class: 'formulario__acoes acoes-importacao' }, [
        modelo,
        el('button', {
          class: 'btn btn--secundario', type: 'button', onclick: () => modal.fechar(null),
        }, 'Cancelar'),
        importar,
      ]),
    ]);
  }

  // --- passo 2: prévia -----------------------------------------------------

  function renderPrevia() {
    const v = validacao;
    const corpoTabela = el('tbody', { class: 'tabela__corpo' });

    const filtro = el('select', { class: 'campo', 'aria-label': 'Filtrar a prévia' },
      FILTROS.map((f) => el('option', { value: f.valor }, f.rotulo)));

    const contagem = el('p', { class: 'texto-suave' });

    const preencher = () => {
      limpar(corpoTabela);
      const escolhido = filtro.value;
      const linhas = escolhido === 'TODAS'
        ? v.previa
        : v.previa.filter((l) => l.situacao === escolhido);

      contagem.textContent = linhas.length === v.total_linhas
        ? `Mostrando as ${inteiro(linhas.length)} linhas do arquivo.`
        : `Mostrando ${inteiro(linhas.length)} de ${inteiro(v.total_linhas)} linha(s) do arquivo.`;

      if (!linhas.length) {
        corpoTabela.append(el('tr', {},
          el('td', { colspan: 6, class: 'texto-suave' }, 'Nenhuma linha nesta seleção.')));
        return;
      }

      for (const linha of linhas) corpoTabela.append(renderLinhaPrevia(linha));
    };

    filtro.addEventListener('change', preencher);
    preencher();

    const confirmar = el('button', {
      class: 'btn btn--primario', type: 'button', disabled: !v.pode_confirmar,
    }, `Confirmar importação${v.linhas_novas + (v.linhas_completar ?? 0) + (v.linhas_vincular_ean ?? 0)
      ? ` (${inteiro(v.linhas_novas + (v.linhas_completar ?? 0) + (v.linhas_vincular_ean ?? 0))})` : ''}`);

    confirmar.addEventListener('click', async () => {
      confirmar.disabled = true;
      confirmar.textContent = 'Importando…';
      try {
        const resultado = await importacaoProdutos.confirmar(v.importacao.id);
        // Recarrega a lista JÁ, sem esperar o modal fechar: `<dialog>` fechado
        // por Escape dispara o evento nativo `close` sem passar pelo `fechar()`
        // do componente, então um gancho no fechamento perderia esse caminho e
        // a tabela ficaria desatualizada atrás do modal.
        if (resultado.produtos_criados > 0 || resultado.produtos_completados > 0) aoImportar?.();
        mostrar(renderResultado(resultado));
      } catch (erro) {
        toast.erro(mensagemDoErro(erro, 'Não foi possível concluir a importação.'));
        confirmar.disabled = false;
        confirmar.textContent = 'Confirmar importação';
      }
    });

    return el('section', { class: 'pilha' }, [
      el('p', {}, [
        'Arquivo ', el('strong', {}, v.importacao.arquivo_nome),
        ` — ${inteiro(v.total_linhas)} registro(s) encontrado(s).`,
      ]),

      el('div', { class: 'metricas' }, [
        metrica('Registros', inteiro(v.total_linhas)),
        metrica('Serão criados', inteiro(v.linhas_novas), v.linhas_novas ? 'ok' : null),
        v.linhas_vincular_ean > 0 ? metrica('Ganham código de barras', inteiro(v.linhas_vincular_ean), 'ok') : null,
        metrica('Já existem', inteiro(v.linhas_existentes), v.linhas_existentes ? 'atencao' : null),
        metrica('Com erro', inteiro(v.linhas_erro), v.linhas_erro ? 'erro' : null),
      ]),

      ...renderAvisos(v),

      el('div', { class: 'formulario__linha' }, [filtro, contagem]),
      renderTabela(corpoTabela),

      el('div', { class: 'formulario__acoes acoes-importacao' }, [
        el('button', {
          class: 'btn btn--secundario', type: 'button',
          onclick: () => { arquivo = null; mostrar(renderArquivo()); },
        }, 'Trocar arquivo'),
        el('button', {
          class: 'btn btn--secundario', type: 'button', onclick: () => modal.fechar(null),
        }, 'Cancelar'),
        confirmar,
      ]),
    ]);
  }

  // --- passo 3: resultado --------------------------------------------------

  function renderResultado(r) {
    const comPendencia = r.linhas_erro > 0 || r.linhas_existentes > 0;
    const problemas = r.previa.filter((l) => l.mensagens?.length);

    const corpoTabela = el('tbody', { class: 'tabela__corpo' });
    for (const linha of problemas) corpoTabela.append(renderLinhaPrevia(linha));

    return el('section', { class: 'pilha' }, [
      el('p', { class: `aviso aviso--${comPendencia ? 'atencao' : 'ok'}` },
        comPendencia
          ? 'Importação concluída com pendências.'
          : 'Importação concluída.'),

      el('div', { class: 'metricas' }, [
        metrica('Processados', inteiro(r.total_linhas)),
        metrica('Importados', inteiro(r.produtos_criados), 'ok'),
        r.produtos_completados > 0 ? metrica('Completados', inteiro(r.produtos_completados), 'ok') : null,
        r.produtos_com_ean_vinculado > 0
          ? metrica('Ganharam código de barras', inteiro(r.produtos_com_ean_vinculado), 'ok')
          : null,
        metrica('Ignorados', inteiro(r.linhas_existentes + r.linhas_erro),
          comPendencia ? 'atencao' : null),
      ]),

      r.codigos_barras_criados > 0
        ? el('p', { class: 'texto-suave' },
          `${inteiro(r.codigos_barras_criados)} código(s) de barras vinculado(s) — `
          + 'esses produtos já podem ser bipados na contagem.')
        : null,

      problemas.length
        ? el('div', { class: 'pilha pilha--compacta' }, [
          el('h3', { class: 'formulario__titulo' }, 'Linhas que ficaram de fora'),
          el('p', { class: 'texto-suave' },
            'Corrija estas linhas na planilha e importe o arquivo de novo. Os produtos já '
            + 'criados não serão duplicados.'),
          renderTabela(corpoTabela),
        ])
        : null,

      el('div', { class: 'formulario__acoes acoes-importacao' }, [
        el('button', {
          class: 'btn btn--primario', type: 'button', onclick: () => modal.fechar(null),
        }, 'Concluir'),
      ]),
    ]);
  }

  mostrar(renderArquivo());
  return modal;
}

// ---------------------------------------------------------------------------

/**
 * Avisos sobre o arquivo como um todo — o que o sistema não entendeu.
 *
 * Coluna de saldo tem aviso próprio, separado de "coluna ignorada": quem pôs
 * "Quantidade" na planilha acha que está importando estoque, e precisa saber
 * onde o estoque realmente entra, não só que a coluna foi descartada.
 */
function renderAvisos(v) {
  const avisos = [];

  if (v.linhas_erro > 0) {
    avisos.push(el('p', { class: 'aviso aviso--erro' },
      `${inteiro(v.linhas_erro)} linha(s) não podem ser importadas e serão ignoradas. `
      + 'Use o filtro abaixo para ver quais são.'));
  }

  if (v.linhas_existentes > 0) {
    avisos.push(el('p', { class: 'aviso aviso--atencao' },
      `${inteiro(v.linhas_existentes)} SKU(s) já estão cadastrados. Eles não serão `
      + 'duplicados nem alterados — para mudar um produto existente, use a lista de produtos.'));
  }

  if (v.resumo?.somente_com_estoque) {
    avisos.push(el('p', { class: 'aviso aviso--ok' },
      `${inteiro(v.resumo.linhas_sem_estoque ?? 0)} linha(s) com estoque zero foram deixadas de fora, `
      + 'como pedido. Só o que tem estoque entra no catálogo.'));
  }

  if (v.linhas_completar > 0) {
    avisos.push(el('p', { class: 'aviso aviso--ok' },
      `${inteiro(v.linhas_completar)} SKU(s) foram criados provisórios por uma importação de saldo. `
      + 'Estas linhas completam o cadastro deles (nome, EAN, categoria) e os ativam.'));
  }

  if (v.resumo?.colunas_de_saldo?.length) {
    // Informativo, não alerta: a planilha padrão TRAZ essas colunas de
    // propósito — o mesmo arquivo serve para importar o saldo na auditoria.
    avisos.push(el('p', { class: 'texto-suave' },
      `A(s) coluna(s) ${v.resumo.colunas_de_saldo.join(', ')} são usadas só na importação de `
      + 'saldo da auditoria e foram ignoradas aqui.'));
  }

  if (v.resumo?.colunas_ignoradas?.length) {
    avisos.push(el('p', { class: 'texto-suave' },
      `Colunas não reconhecidas e ignoradas: ${v.resumo.colunas_ignoradas.join(', ')}.`));
  }

  if (!v.pode_confirmar) {
    avisos.push(v.linhas_erro > 0
      ? el('p', { class: 'aviso aviso--erro' },
        'Nenhuma linha do arquivo gera produto novo. Corrija a planilha e envie de novo.')
      : el('p', { class: 'aviso aviso--ok' },
        'Este arquivo já está todo no catálogo: os produtos e os códigos de barras dele já foram '
        + 'cadastrados. Não há nada a importar.'));
  }

  return avisos;
}

/**
 * `data-label` em cada célula porque abaixo de 768px a tabela vira cartão
 * (regra global em dados.css) — sem ele, a coluna aparece sem nome no celular.
 */
function renderLinhaPrevia(linha) {
  return el('tr', {}, [
    el('td', { dataset: { label: 'Linha' }, class: 'mono' }, String(linha.linha_numero)),
    el('td', { dataset: { label: 'SKU' }, class: 'mono' }, linha.codigo_produto ?? '—'),
    el('td', { dataset: { label: 'Produto' } }, linha.descricao ?? '—'),
    el('td', { dataset: { label: 'EAN/GTIN' }, class: 'mono' }, linha.codigo_barras ?? '—'),
    el('td', { dataset: { label: 'Situação' } },
      el('span', { class: `selo selo--${SELO_SITUACAO[linha.situacao]}` },
        ROTULO_SITUACAO[linha.situacao])),
    el('td', { dataset: { label: 'Observação' }, class: 'sub' },
      linha.mensagens?.length ? linha.mensagens.map((m) => m.mensagem).join(' ') : '—'),
  ]);
}

function renderTabela(corpoTabela) {
  return el('div', { class: 'tabela-wrapper previa-skus' },
    el('div', { class: 'tabela__scroll' },
      el('table', { class: 'tabela' }, [
        el('thead', {}, el('tr', {}, [
          el('th', {}, 'Linha'),
          el('th', {}, 'SKU'),
          el('th', {}, 'Produto'),
          el('th', {}, 'EAN/GTIN'),
          el('th', {}, 'Situação'),
          el('th', {}, 'Observação'),
        ])),
        corpoTabela,
      ])));
}

export default { abrirImportacaoSkus };
