import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import DataTable from '../../components/data/DataTable.js';
import { abrirModal } from '../../components/ui/Modal.js';
import { campoTexto, campoCheckbox, aplicarErrosDaApi } from '../../components/ui/campos.js';
import { el } from '../../utils/dom.js';
import { marcas } from '../../services/api/cadastroApi.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import { ErroHttp } from '../../services/http.js';
import { mensagemDoErro } from '../../services/erros.js';

/**
 * Cadastro mínimo (código + nome + ativo), no mesmo desenho de `RegionaisPage`.
 * Sem rota de exclusão: desativar é `PUT /marcas/:id { ativo: false }`, e o
 * backend recusa se alguma loja ativa ainda usar a marca (`EM_USO_POR_LOJAS`).
 */
export default class MarcasPage extends PaginaAutenticada {
  #tabela = null;

  get titulo() {
    return 'Marcas';
  }

  get acoes() {
    if (!sessao.pode('loja.criar')) return [];
    return [
      el('button', {
        class: 'btn btn--destaque',
        type: 'button',
        onclick: () => this.#abrirFormulario(),
      }, 'Nova marca'),
    ];
  }

  renderConteudo() {
    this.#tabela = this.filho(
      new DataTable({
        colunas: [
          { chave: 'codigo', rotulo: 'Código', classe: 'mono' },
          { chave: 'nome', rotulo: 'Nome' },
          {
            rotulo: 'Status',
            render: (m) => el('span', { class: `selo selo--${m.ativo ? 'ok' : 'neutro'}` },
              m.ativo ? 'Ativa' : 'Inativa'),
          },
        ],
        carregar: () => marcas.listar(),
        aoClicarLinha: sessao.pode('loja.editar') ? (m) => this.#abrirFormulario(m) : null,
        vazio: 'Nenhuma marca cadastrada.',
      }),
    );

    const container = el('div', { class: 'pilha cad-pagina' }, [null]);
    this.#tabela.mount(container);
    return container;
  }

  #abrirFormulario(marca = null) {
    const edicao = Boolean(marca);

    const campos = {
      codigo: campoTexto({
        rotulo: 'Código', nome: 'codigo', obrigatorio: true,
        valor: marca?.codigo ?? '', maxlength: 20,
      }),
      nome: campoTexto({
        rotulo: 'Nome', nome: 'nome', obrigatorio: true,
        valor: marca?.nome ?? '', maxlength: 100,
      }),
      ...(edicao ? {
        ativo: campoCheckbox({ rotulo: 'Ativa', nome: 'ativo', valor: marca.ativo }),
      } : {}),
    };

    const formularioValido = () => Boolean(campos.codigo.valor() && campos.nome.valor());

    let botaoSalvar = null;
    const atualizarBotaoSalvar = () => {
      if (botaoSalvar) botaoSalvar.disabled = !formularioValido();
    };

    for (const campo of Object.values(campos)) {
      campo.input.addEventListener('input', atualizarBotaoSalvar);
      campo.input.addEventListener('change', atualizarBotaoSalvar);
    }

    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });

    const modal = abrirModal({
      titulo: edicao ? `Marca ${marca.codigo}` : 'Nova marca',
      largura: '34rem',
      conteudo: el('div', { class: 'formulario' }, [
        alerta,
        el('div', { class: 'formulario__grade' }, Object.values(campos).map((c) => c.elemento)),
      ]),
      acoes: [
        { rotulo: 'Cancelar' },
        {
          rotulo: edicao ? 'Salvar' : 'Cadastrar',
          classe: 'btn--primario',
          fechaAoConcluir: false,
          executar: async ({ fechar }) => {
            const dados = {
              codigo: campos.codigo.valor(),
              nome: campos.nome.valor(),
              ...(edicao ? { ativo: campos.ativo.valor() } : {}),
            };

            try {
              if (edicao) await marcas.atualizar(marca.id, dados);
              else await marcas.criar(dados);

              toast.sucesso(edicao ? 'Marca atualizada.' : 'Marca cadastrada.');
              fechar();
              this.#tabela.recarregar();
            } catch (erro) {
              this.#mostrarErro(alerta, erro, campos);
            }
          },
        },
      ],
    });

    botaoSalvar = modal.botoes.at(-1);
    atualizarBotaoSalvar();
  }

  #mostrarErro(alerta, erro, campos = {}) {
    if (erro instanceof ErroHttp && aplicarErrosDaApi(erro, campos)) {
      alerta.hidden = true;
      return;
    }
    alerta.textContent = mensagemDoErro(erro, 'Não foi possível concluir a operação.');
    alerta.hidden = false;
  }
}
