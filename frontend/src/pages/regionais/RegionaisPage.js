import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import DataTable from '../../components/data/DataTable.js';
import { abrirModal } from '../../components/ui/Modal.js';
import { campoTexto, campoCheckbox, campoSelecao, aplicarErrosDaApi } from '../../components/ui/campos.js';
import { el } from '../../utils/dom.js';
import { lojas, regionais } from '../../services/api/cadastroApi.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import { ErroHttp } from '../../services/http.js';
import { mensagemDoErro } from '../../services/erros.js';

// UFs do Nordeste — mesmos valores do CHECK `regionais_uf_nordeste` (migration 1700000038).
const UFS_NORDESTE = ['MA', 'PI', 'CE', 'RN', 'PB', 'PE', 'AL', 'SE', 'BA']
  .map((uf) => ({ valor: uf, rotulo: uf }));

/**
 * Cadastro mínimo (código + nome + ativo + e-mail opcional do gestor
 * regional, UF (só Nordeste) e gestor — os dois últimos opcionais) — não tem paginação real no backend (`GET /regionais` sempre
 * devolve a lista inteira, poucas dezenas) nem rota de exclusão: desativar
 * é só `PUT /regionais/:id` com `{ ativo: false }`, e o backend recusa se
 * alguma loja ativa ainda apontar para ela (`EM_USO_POR_LOJAS`) — por isso
 * não há botão "Desativar" com confirmação separada como em `LojasPage`, o
 * campo "Ativa" mora dentro do próprio formulário de edição.
 */
export default class RegionaisPage extends PaginaAutenticada {
  #tabela = null;
  #usuarios = [];

  get titulo() {
    return 'Regionais';
  }

  get acoes() {
    if (!sessao.pode('loja.criar')) return [];
    return [
      el('button', {
        class: 'btn btn--destaque',
        type: 'button',
        onclick: () => this.#abrirFormulario(),
      }, 'Nova regional'),
    ];
  }

  renderConteudo() {
    this.#tabela = this.filho(
      new DataTable({
        colunas: [
          { chave: 'codigo', rotulo: 'Código', classe: 'mono' },
          { chave: 'nome', rotulo: 'Nome' },
          { rotulo: 'UF', render: (r) => r.uf ?? '—' },
          { rotulo: 'Gestor', render: (r) => r.gestor?.nome ?? '—' },
          { rotulo: 'E-mail', render: (r) => r.email ?? '—' },
          {
            rotulo: 'Status',
            render: (r) => el('span', { class: `selo selo--${r.ativo ? 'ok' : 'neutro'}` },
              r.ativo ? 'Ativa' : 'Inativa'),
          },
        ],
        carregar: () => regionais.listar(),
        aoClicarLinha: sessao.pode('loja.editar') ? (r) => this.#abrirFormulario(r) : null,
        vazio: 'Nenhuma regional cadastrada.',
      }),
    );

    const container = el('div', { class: 'pilha cad-pagina' }, [null]);
    this.#tabela.mount(container);
    return container;
  }

  async aoMontar() {
    // Lista de usuários para o seletor de gestor: só quem pode editar precisa.
    if (!sessao.pode('loja.criar') && !sessao.pode('loja.editar')) return;
    try {
      // Só quem tem o perfil Gestor Regional pode gerir uma regional.
      const { data } = await lojas.responsaveis({ perfil: 'GESTOR_REGIONAL' });
      this.#usuarios = data;
    } catch {
      // Sem a lista, o seletor de gestor fica vazio e o resto do formulário funciona.
    }
  }

  /** Usuários ativos; o gestor atual continua listado mesmo se tiver sido desativado. */
  #opcoesGestor(regional) {
    const opcoes = this.#usuarios.map((u) => ({
      valor: u.id, rotulo: u.email ? `${u.nome} — ${u.email}` : u.nome,
    }));
    const atual = regional?.gestor;
    if (atual && !opcoes.some((o) => o.valor === atual.id)) {
      opcoes.unshift({ valor: atual.id, rotulo: `${atual.nome ?? 'Usuário'} (inativo)` });
    }
    return opcoes;
  }

  #abrirFormulario(regional = null) {
    const edicao = Boolean(regional);

    const campos = {
      codigo: campoTexto({
        rotulo: 'Código', nome: 'codigo', obrigatorio: true,
        valor: regional?.codigo ?? '', maxlength: 20,
      }),
      nome: campoTexto({
        rotulo: 'Nome', nome: 'nome', obrigatorio: true,
        valor: regional?.nome ?? '', maxlength: 100,
      }),
      uf: campoSelecao({
        rotulo: 'UF', nome: 'uf', vazio: 'Não informada',
        valor: regional?.uf ?? '', opcoes: UFS_NORDESTE,
        dica: 'Estados do Nordeste.',
      }),
      gestor_usuario_id: campoSelecao({
        rotulo: 'Gestor da regional', nome: 'gestor_usuario_id', vazio: 'Não informado',
        valor: regional?.gestor?.id ?? '', opcoes: this.#opcoesGestor(regional),
        dica: this.#usuarios.length
          ? 'Usuários com o perfil Gestor Regional.'
          : 'Nenhum usuário tem o perfil Gestor Regional. Cadastre um em Usuários.',
      }),
      email: campoTexto({
        rotulo: 'E-mail', nome: 'email', tipo: 'email',
        valor: regional?.email ?? '', maxlength: 180,
        dica: 'Contato do gestor regional. Opcional.',
      }),
      ...(edicao ? {
        ativo: campoCheckbox({ rotulo: 'Ativa', nome: 'ativo', valor: regional.ativo }),
      } : {}),
    };

    const CAMPOS_OBRIGATORIOS = ['codigo', 'nome'];
    const formularioValido = () => CAMPOS_OBRIGATORIOS.every((nome) => campos[nome].valor());

    let botaoSalvar = null;
    const atualizarBotaoSalvar = () => {
      if (botaoSalvar) botaoSalvar.disabled = !formularioValido();
    };

    for (const campo of Object.values(campos)) {
      campo.input.addEventListener('input', atualizarBotaoSalvar);
      campo.input.addEventListener('change', atualizarBotaoSalvar);
    }

    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });

    const acoes = [
      { rotulo: 'Cancelar' },
      {
        rotulo: edicao ? 'Salvar' : 'Cadastrar',
        classe: 'btn--primario',
        fechaAoConcluir: false,
        executar: async ({ fechar }) => {
          const email = campos.email.valor().trim();
          const uf = campos.uf.valor();
          const gestor = campos.gestor_usuario_id.valor();
          const dados = {
            codigo: campos.codigo.valor(),
            nome: campos.nome.valor(),
            ...(edicao ? { ativo: campos.ativo.valor() } : {}),
            // Criar: omite se vazio (schema não aceita null na criação).
            // Editar: envia sempre — string vazia vira `null` explícito, que
            // o backend entende como "limpar o contato" (ver
            // `atualizarRegionalSchema`/`cadastrosBasicos.repository.js`);
            // omitir o campo, em vez disso, preservaria o valor atual.
            ...(edicao ? { email: email || null } : (email ? { email } : {})),
            // Mesma regra do e-mail: na edição, vazio limpa (null).
            ...(edicao ? { uf: uf || null } : (uf ? { uf } : {})),
            ...(edicao
              ? { gestor_usuario_id: gestor || null }
              : (gestor ? { gestor_usuario_id: gestor } : {})),
          };

          try {
            if (edicao) await regionais.atualizar(regional.id, dados);
            else await regionais.criar(dados);

            toast.sucesso(edicao ? 'Regional atualizada.' : 'Regional cadastrada.');
            fechar();
            this.#tabela.recarregar();
          } catch (erro) {
            this.#mostrarErro(alerta, erro, campos);
          }
        },
      },
    ];

    const modal = abrirModal({
      titulo: edicao ? `Regional ${regional.codigo}` : 'Nova regional',
      largura: '34rem',
      conteudo: el('div', { class: 'formulario' }, [
        alerta,
        el('div', { class: 'formulario__grade' }, Object.values(campos).map((c) => c.elemento)),
      ]),
      acoes,
    });

    botaoSalvar = modal.botoes.at(-1);
    atualizarBotaoSalvar();
  }

  #mostrarErro(alerta, erro, campos = {}) {
    const casou = erro instanceof ErroHttp && aplicarErrosDaApi(erro, campos);
    if (casou) {
      alerta.hidden = true;
      return;
    }
    alerta.textContent = mensagemDoErro(erro, 'Não foi possível concluir a operação.');
    alerta.hidden = false;
  }
}
