import { abrirModal } from '../../components/ui/Modal.js';
import { campoCheckbox, campoTexto, aplicarErrosDaApi } from '../../components/ui/campos.js';
import { el, limpar } from '../../utils/dom.js';
import { numero } from '../../utils/format.js';
import { produtos } from '../../services/api/cadastroApi.js';
import toast from '../../components/ui/Toast.js';
import { ErroHttp } from '../../services/http.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * Formulário de produto (criar/editar) do catálogo único.
 *
 * O produto é da rede, não de uma loja: não há seletor de loja e a SKU é a mesma
 * em qualquer uma. O código de barras é cadastrado depois de salvar o produto
 * (ou vem pronto na importação de SKUs).
 *
 * @param {object}   opcoes
 * @param {object}   [opcoes.produto]   produto a editar; ausente = criar
 * @param {Function} [opcoes.aoSalvar]  chamado após criar/editar com sucesso
 */
export function abrirFormularioProduto({ produto = null, aoSalvar } = {}) {
  const edicao = Boolean(produto);

  const campos = {};

  Object.assign(campos, {
    codigo_produto: campoTexto({
      rotulo: 'Código do produto', nome: 'codigo_produto', obrigatorio: true,
      valor: produto?.codigo_produto ?? '', maxlength: 50,
      dica: 'Precisa ser igual ao código do arquivo de saldo.',
    }),
    descricao: campoTexto({
      rotulo: 'Descrição', nome: 'descricao', obrigatorio: true,
      valor: produto?.descricao ?? '', maxlength: 255,
    }),
    unidade_medida: campoTexto({
      rotulo: 'Unidade', nome: 'unidade_medida', valor: produto?.unidade_medida ?? 'UN',
      maxlength: 10,
    }),
    categoria: campoTexto({ rotulo: 'Categoria', nome: 'categoria', valor: produto?.categoria ?? '' }),
    fabricante: campoTexto({ rotulo: 'Fabricante', nome: 'fabricante', valor: produto?.fabricante ?? '' }),
    marcado_critico: campoCheckbox({
      rotulo: 'Produto crítico', nome: 'marcado_critico', valor: produto?.marcado_critico ?? false,
      dica: 'Produtos críticos podem exigir terceira contagem, conforme parametrização.',
    }),
  });

  const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });
  const listaCodigos = el('div', { class: 'pilha pilha--compacta' });

  const conteudo = el('div', { class: 'formulario' }, [
    alerta,
    el('div', { class: 'formulario__grade' }, Object.values(campos).map((c) => c.elemento)),
    edicao
      ? el('section', { class: 'formulario__secao' }, [
          el('h3', { class: 'formulario__titulo' }, 'Códigos de barras'),
          listaCodigos,
          renderNovoCodigo(produto, listaCodigos, alerta, aoSalvar),
        ])
      : el('p', { class: 'texto-suave' },
          'Os códigos de barras podem ser cadastrados depois de salvar o produto.'),
  ]);

  if (edicao) renderListaCodigos(produto, listaCodigos, alerta, aoSalvar);

  return abrirModal({
    titulo: edicao ? produto.codigo_produto : 'Novo produto',
    largura: '44rem',
    conteudo,
    acoes: [
      { rotulo: 'Fechar' },
      {
        rotulo: edicao ? 'Salvar' : 'Cadastrar',
        classe: 'btn--primario',
        fechaAoConcluir: false,
        executar: async ({ fechar }) => {
          const dados = {};
          for (const [nome, campo] of Object.entries(campos)) {
            const valor = campo.valor();
            if (nome === 'marcado_critico') dados[nome] = valor;
            else if (valor !== '') dados[nome] = valor;
          }

          try {
            if (edicao) {
              await produtos.atualizar(produto.id, dados);
            } else {
              await produtos.criar(dados);
            }
            toast.sucesso(edicao ? 'Produto atualizado.' : 'Produto cadastrado.');
            fechar();
            aoSalvar?.();
          } catch (erro) {
            mostrarErro(alerta, erro, campos);
          }
        },
      },
    ],
  });
}

function renderListaCodigos(produto, container, alerta, aoSalvar) {
  limpar(container);

  // O detalhe do produto traz também os desativados (histórico das bipagens);
  // aqui só os que valem — senão um código trocado aparecia repetido.
  const ativos = produto.codigos_barras.filter((c) => c.ativo !== false);
  if (!ativos.length) {
    container.append(el('p', { class: 'texto-suave' }, 'Nenhum código de barras cadastrado.'));
    return;
  }

  for (const codigo of ativos) {
    container.append(
      el('div', { class: 'linha-item' }, [
        el('div', {}, [
          el('strong', { class: 'mono' }, codigo.codigo_barras),
          el('span', { class: 'sub' },
            `${codigo.tipo}${Number(codigo.fator_conversao) !== 1 ? ` · ${numero(codigo.fator_conversao)} un por leitura` : ''}`),
        ]),
        codigo.principal ? el('span', { class: 'selo selo--info' }, 'Principal') : null,
        el('button', {
          class: 'btn btn--secundario btn--pequeno',
          type: 'button',
          onclick: async () => {
            try {
              const atualizado = await produtos.removerCodigoBarras(codigo.id);
              toast.sucesso('Código de barras removido.');
              renderListaCodigos(atualizado, container, alerta, aoSalvar);
              aoSalvar?.();
            } catch (erro) {
              mostrarErro(alerta, erro);
            }
          },
        }, 'Remover'),
      ]),
    );
  }
}

function renderNovoCodigo(produto, container, alerta, aoSalvar) {
  const codigo = el('input', {
    class: 'campo', placeholder: 'Código de barras', 'aria-label': 'Novo código de barras',
  });
  const fator = el('input', {
    class: 'campo', type: 'number', min: '1', step: '1', value: '1',
    'aria-label': 'Unidades por leitura', style: { maxWidth: '9rem' },
  });

  return el('div', { class: 'formulario__linha' }, [
    codigo,
    fator,
    el('button', {
      class: 'btn btn--secundario', type: 'button',
      onclick: async () => {
        if (!codigo.value.trim()) return;
        try {
          const atualizado = await produtos.adicionarCodigoBarras(produto.id, {
            codigo_barras: codigo.value.trim(),
            fator_conversao: Number(fator.value) || 1,
            principal: produto.codigos_barras.length === 0,
          });
          codigo.value = '';
          fator.value = '1';
          alerta.hidden = true;
          renderListaCodigos(atualizado, container, alerta, aoSalvar);
          aoSalvar?.();
        } catch (erro) {
          mostrarErro(alerta, erro);
        }
      },
    }, 'Adicionar'),
  ]);
}

function mostrarErro(alerta, erro, campos = {}) {
  if (erro instanceof ErroHttp && aplicarErrosDaApi(erro, campos)) {
    alerta.hidden = true;
    return;
  }
  alerta.textContent = mensagemDoErro(erro, 'Não foi possível concluir a operação.');
  alerta.hidden = false;
}

export default { abrirFormularioProduto };
