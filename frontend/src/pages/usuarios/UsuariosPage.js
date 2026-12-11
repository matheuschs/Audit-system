import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import DataTable from '../../components/data/DataTable.js';
import { abrirModal, confirmar } from '../../components/ui/Modal.js';
import {
  campoCheckbox, campoSelecao, campoSenha, campoTexto, aplicarErrosDaApi,
} from '../../components/ui/campos.js';
import { barraFiltros } from '../../components/ui/filtros.js';
import { icone } from '../../components/ui/icones.js';
import { el, limpar } from '../../utils/dom.js';
import { dataHora } from '../../utils/format.js';
import usuariosApi from '../../services/api/usuariosApi.js';
import { lojas, regionais } from '../../services/api/cadastroApi.js';
import { listarTudo } from '../../services/api/listagemCompleta.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import { ErroHttp } from '../../services/http.js';
import { mensagemDoErro } from '../../services/erros.js';

const ESCOPOS = [
  { valor: 'GLOBAL', rotulo: 'Rede inteira' },
  { valor: 'REGIONAL', rotulo: 'Regional' },
  { valor: 'LOJA', rotulo: 'Loja' },
];

// O Gestor Regional só existe preso a uma regional (o backend recusa outro
// escopo: `usuarioService.aplicarVinculo`) — a tela já trava a abrangência.
const PERFIL_GESTOR_REGIONAL = 'GESTOR_REGIONAL';

export default class UsuariosPage extends PaginaAutenticada {
  #tabela = null;
  #filtros = { q: '', perfil: '', ativo: '' };
  #listas = { perfis: [], regionais: [], lojas: [] };
  #barra = null;

  get titulo() {
    return 'Usuários';
  }

  get subtitulo() {
    return 'Contas, perfis e escopo de acesso';
  }

  /**
   * "Importar usuários" vem antes de "Novo usuário" e em `btn--secundario`,
   * mesma regra visual de "Importar SKUs" em `ProdutosPage.js`: o destaque
   * teal é do gesto principal de criar UM registro.
   *
   * Exige `usuario.criar` E `perfil.gerenciar` (não só a primeira): a
   * importação decide e concede perfil/escopo linha a linha, o que hoje só
   * a segunda permissão faz no cadastro individual (backend:
   * `routes/usuarios.routes.js`, mesma checagem em `authorizeTodas`).
   */
  get acoes() {
    const acoes = [];

    if (sessao.pode('usuario.criar') && sessao.pode('perfil.gerenciar')) {
      acoes.push(el('a', {
        class: 'btn btn--secundario', href: '/usuarios/importar', 'data-rota': '',
      }, [icone('enviar'), 'Importar usuários']));
    }

    if (sessao.pode('usuario.criar')) {
      acoes.push(el('button', {
        class: 'btn btn--destaque', type: 'button',
        onclick: () => this.#abrirFormulario(),
      }, 'Novo usuário'));
    }

    return acoes;
  }

  renderConteudo() {
    this.#tabela = this.filho(
      new DataTable({
        colunas: [
          {
            rotulo: 'Usuário',
            render: (u) =>
              el('div', {}, [
                el('strong', {}, u.nome),
                el('span', { class: 'sub' }, u.email),
              ]),
          },
          { rotulo: 'Matrícula', render: (u) => u.matricula ?? '—', classe: 'mono' },
          {
            rotulo: 'Perfis',
            render: (u) =>
              u.vinculos?.length
                ? el('div', { class: 'chips' }, u.vinculos.map((v) =>
                    el('span', { class: 'chip' }, this.#rotuloVinculo(v))))
                : el('span', { class: 'texto-suave' }, 'sem perfil'),
          },
          {
            rotulo: 'Status',
            render: (u) =>
              el('div', { class: 'chips' }, [
                el('span', { class: `selo selo--${u.ativo ? 'ok' : 'neutro'}` }, u.ativo ? 'Ativo' : (u.perfil_solicitado && !u.vinculos?.length ? 'Aguardando aprovação' : 'Inativo')),
                !u.ativo && u.perfil_solicitado && !u.vinculos?.length
                  ? el('span', { class: 'selo selo--atencao' }, `Pediu: ${u.perfil_solicitado}`) : null,
                u.deve_trocar_senha ? el('span', { class: 'selo selo--atencao' }, 'Senha provisória') : null,
              ].filter(Boolean)),
          },
          { rotulo: 'Último acesso', render: (u) => dataHora(u.ultimo_login_em) },
        ],
        carregar: (cursor) =>
          usuariosApi.listar({
            ...Object.fromEntries(Object.entries(this.#filtros).filter(([, v]) => v)),
            cursor, limit: 25,
          }),
        // A listagem não traz o `id` de cada vínculo (só a edição precisa
        // dele, para remover) — busca o usuário completo ao abrir o modal.
        aoClicarLinha: sessao.pode('usuario.editar')
          ? (u) => usuariosApi.obter(u.id)
              .then((completo) => this.#abrirFormulario(completo))
              .catch((erro) => toast.erro(mensagemDoErro(erro, 'Não foi possível carregar o usuário.')))
          : null,
        vazio: 'Nenhum usuário cadastrado.',
      }),
    );

    const container = el('div', { class: 'pilha cad-pagina' }, [this.#renderFiltros()]);
    this.#tabela.mount(container);
    return container;
  }

  async aoMontar() {
    try {
      // Cada lista falha sozinha: quem cadastra sem `perfil.gerenciar` (Gestor de Auditoria,
      // Auditor) pode não ter acesso à de regionais, e isso não pode esvaziar as outras.
      const [p, r, l] = await Promise.all([
        usuariosApi.listarPerfis().catch(() => ({ data: [] })),
        regionais.listar().catch(() => ({ data: [] })),
        listarTudo(lojas.listar).then((data) => ({ data })).catch(() => ({ data: [] })),
      ]);
      this.#listas = { perfis: p.data, regionais: r.data, lojas: l.data };
      this.#preencherSelectPerfil();
      // A tabela já pode ter renderizado antes destas listas chegarem — sem
      // recarregar, a coluna "Perfis" fica travada em "regional #7"/"loja #12"
      // (o fallback de #rotuloVinculo) até a próxima ação do usuário.
      this.#tabela?.recarregar();
    } catch {
      // Filtro/formulário seguem utilizáveis com listas vazias.
    }
  }

  #rotuloVinculo(v) {
    const perfil = this.#listas.perfis.find((p) => p.codigo === v.perfil);
    const nomePerfil = perfil?.nome ?? v.perfil;
    // Sem `usuario.editar` a API só devolve o código do perfil (diretório de candidatos a equipe).
    if (!v.escopo_tipo || v.escopo_tipo === 'GLOBAL') return nomePerfil;
    if (v.escopo_tipo === 'REGIONAL') {
      const regional = this.#listas.regionais.find((r) => String(r.id) === String(v.escopo_id));
      return `${nomePerfil} · ${regional?.nome ?? `regional #${v.escopo_id}`}`;
    }
    const loja = this.#listas.lojas.find((l) => String(l.id) === String(v.escopo_id));
    return `${nomePerfil} · ${loja?.codigo_loja ?? `loja #${v.escopo_id}`}`;
  }

  #renderFiltros() {
    const busca = el('input', {
      type: 'search', class: 'campo',
      placeholder: 'Buscar por nome ou e-mail…', 'aria-label': 'Buscar usuário',
    });

    let temporizador;
    busca.addEventListener('input', () => {
      clearTimeout(temporizador);
      temporizador = setTimeout(() => {
        this.#filtros.q = busca.value.trim();
        this.#tabela.recarregar();
        this.#barra.atualizar();
      }, 350);
    });
    this.aoDestruir(() => clearTimeout(temporizador));

    this.selectPerfil = el('select', { class: 'campo', 'aria-label': 'Filtrar por perfil' }, [
      el('option', { value: '' }, 'Todos os perfis'),
    ]);
    this.selectPerfil.addEventListener('change', () => {
      this.#filtros.perfil = this.selectPerfil.value;
      this.#tabela.recarregar();
      this.#barra.atualizar();
    });

    const selectAtivo = el('select', { class: 'campo', 'aria-label': 'Filtrar por status' }, [
      el('option', { value: '' }, 'Todos os status'),
      el('option', { value: 'true' }, 'Somente ativos'),
      el('option', { value: 'false' }, 'Somente inativos'),
    ]);
    selectAtivo.addEventListener('change', () => {
      this.#filtros.ativo = selectAtivo.value;
      this.#tabela.recarregar();
      this.#barra.atualizar();
    });

    this.#barra = barraFiltros({
      campos: [busca, this.selectPerfil, selectAtivo],
      estado: this.#filtros,
      aoLimpar: () => {
        busca.value = '';
        this.selectPerfil.value = '';
        selectAtivo.value = '';
        Object.assign(this.#filtros, { q: '', perfil: '', ativo: '' });
        this.#tabela.recarregar();
        this.#barra.atualizar();
      },
    });
    return this.#barra.elemento;
  }

  #preencherSelectPerfil() {
    for (const perfil of this.#listas.perfis) {
      this.selectPerfil.append(el('option', { value: perfil.codigo }, perfil.nome));
    }
  }

  #abrirFormulario(usuario = null) {
    const edicao = Boolean(usuario);

    const campos = {
      nome: campoTexto({
        rotulo: 'Nome completo', nome: 'nome', obrigatorio: true,
        valor: usuario?.nome ?? '', maxlength: 150,
      }),
      email: campoTexto({
        rotulo: 'E-mail', nome: 'email', tipo: 'email', obrigatorio: true,
        valor: usuario?.email ?? '',
      }),
      matricula: campoTexto({
        rotulo: 'Matrícula', nome: 'matricula', valor: usuario?.matricula ?? '', maxlength: 30,
      }),
      telefone: campoTexto({
        rotulo: 'Telefone', nome: 'telefone', valor: usuario?.telefone ?? '', maxlength: 20,
      }),
      ...(edicao ? {} : {
        senha: campoSenha({
          rotulo: 'Senha provisória', nome: 'senha',
          dica: 'Deixe em branco para o sistema gerar uma senha provisória.',
        }),
      }),
      ativo: campoCheckbox({
        rotulo: 'Usuário ativo', nome: 'ativo', valor: usuario?.ativo ?? true,
      }),
    };

    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });
    const listaVinculos = el('div', { class: 'pilha pilha--compacta' });

    // Cadastro: perfil e abrangência já na criação (uma transação só no
    // backend, `perfis` de POST /usuarios). Só para quem pode conceder perfil.
    const acesso = !edicao ? this.#camposDeAcesso() : null;

    const conteudo = el('div', { class: 'formulario' }, [
      alerta,
      el('div', { class: 'formulario__grade' }, Object.values(campos).map((c) => c.elemento)),
      edicao
        ? el('section', { class: 'formulario__secao' }, [
            el('h3', { class: 'formulario__titulo' }, 'Perfis e escopo de acesso'),
            listaVinculos,
            sessao.pode('perfil.gerenciar') ? this.#renderNovoVinculo(usuario, listaVinculos, alerta) : null,
          ])
        : (acesso
          ? el('section', { class: 'formulario__secao' }, [
              el('h3', { class: 'formulario__titulo' }, 'Acesso'),
              el('div', { class: 'formulario__grade' }, acesso.elementos),
            ])
          : el('p', { class: 'texto-suave' },
              'Perfis e escopo de acesso podem ser atribuídos depois de criar o usuário.')),
    ]);

    if (edicao) this.#renderListaVinculos(usuario, listaVinculos, alerta);

    const acoes = [{ rotulo: 'Fechar' }];

    if (edicao && sessao.pode('usuario.resetar_senha')) {
      acoes.push({
        rotulo: 'Resetar senha',
        fechaAoConcluir: false,
        executar: async () => {
          const confirmado = await confirmar({
            titulo: 'Resetar senha',
            mensagem:
              `Uma nova senha provisória será gerada para ${usuario.nome}. As sessões ativas ` +
              'dessa pessoa serão encerradas e ela precisará trocar a senha no próximo acesso.',
            rotuloConfirmar: 'Resetar',
            perigo: true,
          });
          if (!confirmado) return;

          try {
            const { senha_provisoria: senha } = await usuariosApi.resetarSenha(usuario.id);
            this.#mostrarSenhaProvisoria(usuario.nome, senha);
          } catch (erro) {
            this.#mostrarErro(alerta, erro);
          }
        },
      });
    }

    if (edicao && sessao.pode('usuario.excluir')) {
      acoes.push({
        rotulo: 'Desativar',
        classe: 'btn--perigo',
        fechaAoConcluir: false,
        executar: async ({ fechar }) => {
          const confirmado = await confirmar({
            titulo: 'Desativar usuário',
            mensagem: `${usuario.nome} perde o acesso ao sistema. O histórico é preservado.`,
            rotuloConfirmar: 'Desativar',
            perigo: true,
          });
          if (!confirmado) return;

          try {
            await usuariosApi.desativar(usuario.id);
            toast.sucesso('Usuário desativado.');
            fechar();
            this.#tabela.recarregar();
          } catch (erro) {
            this.#mostrarErro(alerta, erro);
          }
        },
      });
    }

    acoes.push({
      rotulo: edicao ? 'Salvar' : 'Cadastrar',
      classe: 'btn--primario',
      fechaAoConcluir: false,
      executar: async ({ fechar }) => {
        const dados = {};
        for (const [nome, campo] of Object.entries(campos)) {
          const valor = campo.valor();
          if (nome === 'ativo') dados[nome] = valor;
          else if (valor !== '') dados[nome] = valor;
        }
        if (acesso) {
          const vinculo = acesso.vinculo();
          if (vinculo?.erro) {
            alerta.textContent = vinculo.erro;
            alerta.hidden = false;
            return;
          }
          if (vinculo) dados.perfis = [vinculo];
        }

        try {
          if (edicao) {
            await usuariosApi.atualizar(usuario.id, dados);
            toast.sucesso('Usuário atualizado.');
            fechar();
            this.#tabela.recarregar();
          } else {
            const criado = await usuariosApi.criar(dados);
            toast.sucesso('Usuário cadastrado.');
            fechar();
            this.#tabela.recarregar();
            if (criado.senha_provisoria) this.#mostrarSenhaProvisoria(criado.nome, criado.senha_provisoria);
          }
        } catch (erro) {
          this.#mostrarErro(alerta, erro, campos);
        }
      },
    });

    abrirModal({
      titulo: edicao ? usuario.nome : 'Novo usuário',
      largura: '44rem',
      conteudo,
      acoes,
    });
  }

  /**
   * Perfil + abrangência + regional/loja do cadastro. Perfil vazio = criar sem
   * acesso (como antes). Gestor Regional trava a abrangência em "Regional".
   * @returns {{ elementos: HTMLElement[], vinculo: () => object|null }}
   */
  #camposDeAcesso() {
    // Sem `perfil.gerenciar` só dá para cadastrar o que está abaixo da própria função, dentro do
    // próprio escopo: o Gestor de Auditoria escolhe entre Auditor e Ajudante; o Auditor só cadastra
    // Ajudante (quem ajuda a bipar) e o perfil já vem escolhido. A abrangência não pode ser a rede toda.
    const restrito = !sessao.pode('perfil.gerenciar');
    const permitidos = new Set();
    if (sessao.temPerfil('GESTOR_AUDITORIA')) { permitidos.add('AUDITOR'); permitidos.add('AJUDANTE'); }
    if (sessao.temPerfil('AUDITOR')) permitidos.add('AJUDANTE');
    const opcoesPerfil = (restrito
      ? this.#listas.perfis.filter((p) => permitidos.has(p.codigo))
      : this.#listas.perfis).map((p) => ({ valor: p.codigo, rotulo: p.nome }));
    const perfil = campoSelecao({
      rotulo: 'Perfil', nome: 'perfil', vazio: restrito ? undefined : 'Sem perfil por enquanto',
      opcoes: opcoesPerfil,
      valor: restrito ? (opcoesPerfil[0]?.valor ?? '') : '',
    });
    if (restrito && opcoesPerfil.length <= 1) perfil.input.disabled = true;
    const abrangencia = campoSelecao({
      rotulo: 'Abrangência', nome: 'escopo_tipo',
      opcoes: restrito ? ESCOPOS.filter((e) => e.valor !== 'GLOBAL') : ESCOPOS,
      valor: restrito ? 'LOJA' : 'GLOBAL',
    });
    const alvo = campoSelecao({ rotulo: 'Regional', nome: 'escopo_id', vazio: 'Selecione…' });

    const atualizar = () => {
      const semPerfil = !perfil.valor();
      const regionalFixa = perfil.valor() === PERFIL_GESTOR_REGIONAL;
      if (regionalFixa) abrangencia.input.value = 'REGIONAL';
      abrangencia.input.disabled = regionalFixa;
      abrangencia.elemento.hidden = semPerfil;

      const tipo = abrangencia.input.value;
      alvo.elemento.hidden = semPerfil || tipo === 'GLOBAL';
      const anterior = alvo.input.value;
      limpar(alvo.input);
      alvo.input.append(el('option', { value: '' }, 'Selecione…'));
      const itens = tipo === 'LOJA'
        ? this.#listas.lojas.map((l) => [l.id, `${l.codigo_loja} · ${l.nome_loja}`])
        : this.#listas.regionais.filter((r) => r.ativo !== false).map((r) => [r.id, r.nome]);
      alvo.input.append(...itens.map(([valor, rotulo]) => el('option', { value: valor }, rotulo)));
      alvo.input.value = itens.some(([v]) => String(v) === anterior) ? anterior : '';
      alvo.elemento.querySelector('.rotulo').firstChild.textContent = tipo === 'LOJA' ? 'Loja' : 'Regional';
    };
    perfil.input.addEventListener('change', atualizar);
    abrangencia.input.addEventListener('change', atualizar);
    atualizar();

    return {
      elementos: [perfil.elemento, abrangencia.elemento, alvo.elemento],
      vinculo: () => {
        if (!perfil.valor()) return null;
        const tipo = abrangencia.input.value;
        if (tipo === 'GLOBAL') return { perfil: perfil.valor(), escopo_tipo: 'GLOBAL' };
        if (!alvo.valor()) {
          return { erro: tipo === 'LOJA' ? 'Escolha a loja do acesso.' : 'Escolha a regional do acesso.' };
        }
        return { perfil: perfil.valor(), escopo_tipo: tipo, escopo_id: alvo.valor() };
      },
    };
  }

  #renderListaVinculos(usuario, container, alerta) {
    limpar(container);

    if (!usuario.vinculos?.length) {
      container.append(el('p', { class: 'texto-suave' }, 'Nenhum perfil atribuído — este usuário não acessa nada.'));
      return;
    }

    for (const vinculo of usuario.vinculos) {
      container.append(
        el('div', { class: 'linha-item' }, [
          el('div', {}, [el('strong', {}, this.#rotuloVinculo(vinculo))]),
          sessao.pode('perfil.gerenciar')
            ? el('button', {
                class: 'btn btn--secundario btn--pequeno',
                type: 'button',
                onclick: async () => {
                  try {
                    const { vinculos } = await usuariosApi.removerVinculo(usuario.id, vinculo.id);
                    usuario.vinculos = vinculos;
                    toast.sucesso('Perfil removido.');
                    this.#renderListaVinculos(usuario, container, alerta);
                    this.#tabela.recarregar();
                  } catch (erro) {
                    this.#mostrarErro(alerta, erro);
                  }
                },
              }, 'Remover')
            : null,
        ]),
      );
    }
  }

  /**
   * Linha "adicionar perfil" da edição. Sem seletor de regional/loja (pedido
   * de 21/10/2026): concede sempre para a rede inteira. Por isso o Gestor
   * Regional, que só existe preso a uma regional, não aparece aqui — ele é
   * concedido no pop-up de cadastro, que escolhe a regional.
   */
  #renderNovoVinculo(usuario, container, alerta) {
    const selectPerfil = el('select', { class: 'campo', 'aria-label': 'Perfil' },
      this.#listas.perfis
        .filter((p) => p.codigo !== PERFIL_GESTOR_REGIONAL)
        .map((p) => el('option', { value: p.codigo }, p.nome)));

    return el('div', { class: 'formulario__linha' }, [
      selectPerfil,
      el('button', {
        class: 'btn btn--secundario', type: 'button',
        onclick: async () => {
          const dados = { perfil: selectPerfil.value, escopo_tipo: 'GLOBAL' };

          try {
            const { vinculos } = await usuariosApi.vincularPerfil(usuario.id, dados);
            usuario.vinculos = vinculos;
            alerta.hidden = true;
            this.#renderListaVinculos(usuario, container, alerta);
            this.#tabela.recarregar();
          } catch (erro) {
            this.#mostrarErro(alerta, erro);
          }
        },
      }, 'Adicionar'),
    ]);
  }

  #mostrarSenhaProvisoria(nome, senha) {
    abrirModal({
      titulo: 'Senha provisória gerada',
      conteudo: el('div', { class: 'pilha' }, [
        el('p', {}, `Repasse esta senha para ${nome} por um canal seguro — ela só aparece aqui, uma vez.`),
        el('p', { class: 'mono', style: { fontSize: 'var(--txt-xl)', textAlign: 'center' } }, senha),
      ]),
      acoes: [{ rotulo: 'Entendi', classe: 'btn--primario' }],
    });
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
