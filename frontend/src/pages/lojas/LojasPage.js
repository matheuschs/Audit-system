import { PaginaAutenticada } from '../../components/layout/AppShell.js';
import DataTable from '../../components/data/DataTable.js';
import { abrirModal, confirmar } from '../../components/ui/Modal.js';
import { campoSelecao, campoTexto, campoCheckbox, aplicarErrosDaApi } from '../../components/ui/campos.js';
import { barraFiltros } from '../../components/ui/filtros.js';
import { icone } from '../../components/ui/icones.js';
import { el } from '../../utils/dom.js';
import { lojas, marcas, regionais } from '../../services/api/cadastroApi.js';
import sessao from '../../services/sessao.js';
import toast from '../../components/ui/Toast.js';
import { ErroHttp } from '../../services/http.js';
import { mensagemDoErro } from '../../services/erros.js';
import { SECOES_EXTRAS_LOJA } from '../../utils/camposExtrasLoja.js';
import { anexarListaDeLojas, esquecerLojas } from '../../components/ui/listaDeLojas.js';

/**
 * Seções comerciais/PDV do formulário da loja. Só envia o que de fato tem
 * valor ou mudou: texto apagado vai como '' (limpa); sim/não do PDV que nunca
 * foi informado (null) só vira false se a pessoa marcar e desmarcar de novo —
 * não basta abrir e salvar a loja para "inventar" um não.
 */
function camposExtras(loja) {
  const entradas = [];
  const secoes = SECOES_EXTRAS_LOJA.map((secao) => el('div', { class: 'formulario__secao' }, [
    el('h3', { class: 'formulario__titulo' }, secao.titulo),
    el('div', { class: 'formulario__grade' }, secao.campos.filter((def) => !def.principal).map((def) => {
      const original = loja?.[def.campo] ?? null;
      const componente = def.tipo === 'booleano'
        ? campoCheckbox({ rotulo: def.rotulo, nome: def.campo, valor: original === true })
        : campoTexto({
          rotulo: def.rotulo, nome: def.campo, valor: original ?? '',
          tipo: def.tipo === 'email' ? 'email' : 'text',
          ...(def.max ? { maxlength: def.max } : { inputmode: 'decimal' }),
        });
      entradas.push({ def, componente, original });
      return componente.elemento;
    })),
  ]));

  const coletar = () => {
    const dados = {};
    for (const { def, componente, original } of entradas) {
      if (def.tipo === 'booleano') {
        const marcado = componente.valor();
        if (original !== null || marcado) dados[def.campo] = marcado;
      } else if (def.tipo === 'coordenada') {
        const texto = String(componente.valor()).trim().replace(',', '.');
        if (texto !== '' && Number.isFinite(Number(texto))) dados[def.campo] = Number(texto);
      } else {
        const texto = String(componente.valor()).trim();
        if (texto !== '' || (original ?? '') !== '') dados[def.campo] = texto;
      }
    }
    return dados;
  };

  return { secoes, coletar };
}

const STATUS = [
  { valor: 'ATIVA', rotulo: 'Ativa' },
  { valor: 'INATIVA', rotulo: 'Inativa' },
  { valor: 'EM_IMPLANTACAO', rotulo: 'Em implantação' },
  { valor: 'ENCERRADA', rotulo: 'Encerrada' },
];

const TIPOS = [
  { valor: 'PROPRIA', rotulo: 'Própria' },
  { valor: 'FRANQUIA', rotulo: 'Franquia' },
  { valor: 'QUIOSQUE', rotulo: 'Quiosque' },
  { valor: 'CD', rotulo: 'Centro de distribuição' },
  { valor: 'OUTRO', rotulo: 'Outro' },
];

// Mesma lista de `backend/src/utils/uf.js` (UFS_VALIDAS) — duplicada aqui
// porque frontend e backend empacotam separadamente. Um select em vez de
// texto livre já impede, na própria interface, qualquer valor fora da lista;
// o backend continua sendo quem de fato valida.
const UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB',
  'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
].map((uf) => ({ valor: uf, rotulo: uf }));

export default class LojasPage extends PaginaAutenticada {
  #tabela = null;
  #filtros = { q: '', regional_id: '', status: '' };
  #listas = { regionais: [], marcas: [] };
  #barra = null;

  get titulo() {
    return 'Lojas';
  }

  /**
   * "Importar lojas" vem antes de "Nova loja" e em `btn--secundario`, mesma
   * regra visual de "Importar usuários"/"Importar SKUs": o destaque teal
   * é do gesto principal de criar UM registro.
   */
  get acoes() {
    const acoes = [];

    if (sessao.pode('loja.importar')) {
      acoes.push(el('a', {
        class: 'btn btn--secundario', href: '/lojas/importar', 'data-rota': '',
      }, [icone('enviar'), 'Importar lojas']));
    }

    if (sessao.pode('loja.criar')) {
      acoes.push(el('button', {
        class: 'btn btn--destaque',
        type: 'button',
        onclick: () => this.#abrirFormulario(),
      }, 'Nova loja'));
    }

    return acoes;
  }

  renderConteudo() {
    this.#tabela = this.filho(
      new DataTable({
        colunas: [
          { chave: 'codigo_loja', rotulo: 'Código', classe: 'mono' },
          {
            rotulo: 'Loja',
            render: (l) =>
              el('div', {}, [
                el('strong', {}, l.nome_loja),
                l.nome_fantasia ? el('span', { class: 'sub' }, l.nome_fantasia) : null,
              ]),
          },
          { rotulo: 'Regional', render: (l) => l.regional?.nome ?? '—' },
          { rotulo: 'Marca', render: (l) => l.marca?.nome ?? '—' },
          {
            rotulo: 'Canal',
            render: (l) => (l.canal
              ? el('div', {}, [l.canal, l.classificacao ? el('span', { class: 'sub' }, l.classificacao) : null])
              : '—'),
          },
          {
            rotulo: 'Responsável',
            // Responsável = nome do líder. Loja sem ele: o selo avisa que a
            // próxima edição vai pedir o responsável.
            render: (l) => (l.lider_responsavel
              ? l.lider_responsavel
              : el('span', { class: 'selo selo--atencao' }, 'Sem responsável')),
          },
          {
            rotulo: 'Local',
            render: (l) => [l.cidade, l.estado].filter(Boolean).join('/') || '—',
          },
          {
            rotulo: 'Status',
            render: (l) =>
              el('span', { class: `selo selo--${l.status === 'ATIVA' ? 'ok' : 'neutro'}` },
                STATUS.find((s) => s.valor === l.status)?.rotulo ?? l.status),
          },
          // Entrada para o histórico de conformidade.
          //
          // É um `<a data-rota>` de verdade, não um botão: leva a outra
          // página, então precisa abrir em nova aba com o meio do mouse e
          // aparecer como link para o leitor de tela. O `stopPropagation`
          // existe porque a linha inteira já abre o formulário de edição
          // desde a Fase 2 — sem ele, um clique aqui dispararia as duas
          // coisas.
          //
          // `visualizar` (olho) é ícone de AÇÃO, não o `indicadores` do
          // módulo: o que este controle faz é ver, e misturar os dois
          // vocabulários é exatamente o que `components/ui/icones.js` proíbe.
          //
          // As duas permissões, como no servidor: `indicador.historico_loja`
          // é a permissão estreita da RN-37, e quem a tem alcança esta tela
          // tanto quanto quem tem `indicador.visualizar`. Hoje nenhum perfil
          // padrão chega aqui só com ela (o auditor não tem `loja.listar` e
          // entra pela auditoria), mas perfis são editáveis em banco — a
          // coluna não pode sumir para uma combinação que o servidor aceita.
          ...(sessao.pode('indicador.visualizar') || sessao.pode('indicador.historico_loja') ? [{
            rotulo: 'Conformidade',
            alinhamento: 'direita',
            render: (l) => el('a', {
              class: 'btn-icone',
              href: `/indicadores/evolucao-loja/${l.id}`,
              'data-rota': '',
              'aria-label': `Ver evolução da conformidade da loja ${l.codigo_loja}`,
              title: 'Evolução da conformidade',
              onclick: (evento) => evento.stopPropagation(),
            }, icone('visualizar')),
          }] : []),
        ],
        carregar: (cursor) =>
          lojas.listar({
            ...Object.fromEntries(Object.entries(this.#filtros).filter(([, v]) => v)),
            cursor,
            limit: 25,
          }),
        aoClicarLinha: sessao.pode('loja.editar') ? (l) => this.#abrirFormulario(l) : null,
        vazio: 'Nenhuma loja cadastrada.',
      }),
    );

    const container = el('div', { class: 'pilha cad-pagina' }, [this.#renderFiltros(), null]);
    this.#tabela.mount(container);
    return container;
  }

  async aoMontar() {
    // Carrega as listas de apoio depois da primeira pintura: a tabela já
    // aparece enquanto os selects de filtro se completam.
    try {
      const [r, m] = await Promise.all([regionais.listar(), marcas.listar()]);
      this.#listas = { ...this.#listas, regionais: r.data, marcas: m.data };
      this.#preencherSelectRegional();
    } catch {
      // Filtro sem opções não impede o uso da tela.
    }
  }

  #renderFiltros() {
    const busca = el('input', {
      type: 'search',
      class: 'campo',
      placeholder: 'Buscar por código, nome ou CNPJ…',
      'aria-label': 'Buscar loja',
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
    this.aoDestruir(anexarListaDeLojas(busca).destruir);

    this.selectRegional = el('select', { class: 'campo', 'aria-label': 'Filtrar por regional' }, [
      el('option', { value: '' }, 'Todas as regionais'),
    ]);
    this.selectRegional.addEventListener('change', () => {
      this.#filtros.regional_id = this.selectRegional.value;
      this.#tabela.recarregar();
      this.#barra.atualizar();
    });

    const selectStatus = el('select', { class: 'campo', 'aria-label': 'Filtrar por status' }, [
      el('option', { value: '' }, 'Todos os status'),
      ...STATUS.map((s) => el('option', { value: s.valor }, s.rotulo)),
    ]);
    selectStatus.addEventListener('change', () => {
      this.#filtros.status = selectStatus.value;
      this.#tabela.recarregar();
      this.#barra.atualizar();
    });

    this.#barra = barraFiltros({
      campos: [busca, this.selectRegional, selectStatus],
      estado: this.#filtros,
      aoLimpar: () => {
        busca.value = '';
        this.selectRegional.value = '';
        selectStatus.value = '';
        Object.assign(this.#filtros, { q: '', regional_id: '', status: '' });
        this.#tabela.recarregar();
        this.#barra.atualizar();
      },
    });
    return this.#barra.elemento;
  }

  #preencherSelectRegional() {
    for (const regional of this.#listas.regionais) {
      this.selectRegional.append(el('option', { value: regional.id }, regional.nome));
    }
  }

  #abrirFormulario(loja = null) {
    const edicao = Boolean(loja);

    const campos = {
      codigo_loja: campoTexto({
        rotulo: 'Código da loja', nome: 'codigo_loja', obrigatorio: true,
        valor: loja?.codigo_loja ?? '', maxlength: 20,
        dica: 'Como a loja é identificada no ERP.',
      }),
      nome_loja: campoTexto({
        rotulo: 'Razão social', nome: 'nome_loja', obrigatorio: true,
        valor: loja?.nome_loja ?? '', maxlength: 150,
      }),
      nome_fantasia: campoTexto({
        rotulo: 'Nome fantasia', nome: 'nome_fantasia',
        valor: loja?.nome_fantasia ?? '', maxlength: 150,
      }),
      cnpj: campoTexto({
        rotulo: 'CNPJ', nome: 'cnpj', valor: loja?.cnpj ?? '',
        dica: 'Com ou sem pontuação. Os dígitos verificadores são conferidos.',
      }),
      regional_id: campoSelecao({
        rotulo: 'Regional', nome: 'regional_id', vazio: 'Selecione…',
        valor: loja?.regional?.id ?? '',
        opcoes: this.#listas.regionais.map((r) => ({ valor: r.id, rotulo: r.nome })),
      }),
      marca_id: campoSelecao({
        rotulo: 'Marca', nome: 'marca_id', vazio: 'Selecione…',
        valor: loja?.marca?.id ?? '',
        opcoes: this.#listas.marcas.map((m) => ({ valor: m.id, rotulo: m.nome })),
      }),
      lider_responsavel: campoTexto({
        rotulo: 'Responsável da loja', nome: 'lider_responsavel',
        valor: loja?.lider_responsavel ?? '', maxlength: 150,
        dica: 'Opcional. Nome do líder responsável pela loja.',
      }),
      cidade: campoTexto({ rotulo: 'Cidade', nome: 'cidade', valor: loja?.cidade ?? '' }),
      estado: campoSelecao({
        rotulo: 'UF', nome: 'estado', vazio: 'Selecione…',
        valor: loja?.estado ?? '', opcoes: UFS,
      }),
      tipo_loja: campoSelecao({
        rotulo: 'Tipo', nome: 'tipo_loja', opcoes: TIPOS, valor: loja?.tipo_loja ?? 'PROPRIA',
      }),
      status: campoSelecao({
        rotulo: 'Status', nome: 'status', opcoes: STATUS, valor: loja?.status ?? 'ATIVA',
      }),
    };

    // Código, Nome e UF são obrigatórios para toda loja ATIVA (o backend garante
    // isso de verdade — ver `lojaValidator.js`; CNPJ, Marca, Cidade e Regional
    // são opcionais). Uma loja EM_IMPLANTACAO pode nascer incompleta, daí o
    // `*`/`required` da UF acompanhar o Status escolhido no formulário, em vez
    // de ser fixo.
    const exigirCompletude = () => campos.status.valor() === 'ATIVA';

    // O rótulo da UF ganha '*' só enquanto o status selecionado for
    // ATIVA — refeito a cada mudança de Status, porque `campoSelecao`/
    // `campoTexto` fixam o `*` na hora de montar o elemento.
    const CAMPOS_CONDICIONAIS = ['estado'];
    const atualizarObrigatoriedade = () => {
      const exigir = exigirCompletude();
      for (const nome of CAMPOS_CONDICIONAIS) {
        const campo = campos[nome];
        campo.input.required = exigir;
        campo.elemento.querySelector('.rotulo__obrigatorio')?.remove();
        if (exigir) {
          campo.elemento.querySelector('.rotulo')
            ?.append(el('span', { class: 'rotulo__obrigatorio', 'aria-hidden': 'true' }, ' *'));
        }
      }
    };
    // Válido para salvar = todo campo obrigatório (fixo ou condicional ao
    // Status) preenchido. UX apenas: o backend revalida tudo de novo e é
    // quem de fato decide — ver `lojaValidator.js`/`lojaService.js`.
    const CAMPOS_FIXOS = ['codigo_loja', 'nome_loja'];
    const formularioValido = () => {
      for (const nome of CAMPOS_FIXOS) {
        if (!campos[nome].valor()) return false;
      }
      if (exigirCompletude()) {
        for (const nome of CAMPOS_CONDICIONAIS) {
          if (!campos[nome].valor()) return false;
        }
      }
      return true;
    };

    // Preenchido depois de `abrirModal` devolver o botão "Salvar"/"Cadastrar"
    // (sempre o último de `acoes`) — a referência precisa existir antes do
    // listener de Status acima poder chamá-la, por isso é function, não const.
    let botaoSalvar = null;
    function atualizarBotaoSalvar() {
      if (botaoSalvar) botaoSalvar.disabled = !formularioValido();
    }

    campos.status.input.addEventListener('change', () => {
      atualizarObrigatoriedade();
      atualizarBotaoSalvar();
    });
    atualizarObrigatoriedade();

    for (const [nome, campo] of Object.entries(campos)) {
      if (nome === 'status') continue;
      campo.input.addEventListener('input', atualizarBotaoSalvar);
      campo.input.addEventListener('change', atualizarBotaoSalvar);
    }

    const alerta = el('p', { class: 'login__erro', role: 'alert', hidden: true });
    const extras = camposExtras(loja);

    const acoes = [{ rotulo: 'Cancelar' }];

    if (edicao && sessao.pode('loja.excluir')) {
      acoes.push({
        rotulo: 'Desativar',
        classe: 'btn--perigo',
        fechaAoConcluir: false,
        executar: async ({ fechar }) => {
          const confirmado = await confirmar({
            titulo: 'Desativar loja',
            mensagem:
              `A loja ${loja.codigo_loja} deixará de aparecer nas listagens e não poderá ` +
              'receber novas auditorias. O histórico é preservado.',
            rotuloConfirmar: 'Desativar',
            perigo: true,
          });
          if (!confirmado) return;

          try {
            await lojas.desativar(loja.id);
            esquecerLojas();
            toast.sucesso('Loja desativada.');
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
          if (valor !== '') dados[nome] = valor;
        }
        if (dados.estado) dados.estado = dados.estado.toUpperCase();
        Object.assign(dados, extras.coletar());

        try {
          if (edicao) await lojas.atualizar(loja.id, dados);
          else await lojas.criar(dados);

          esquecerLojas();
          toast.sucesso(edicao ? 'Loja atualizada.' : 'Loja cadastrada.');
          fechar();
          this.#tabela.recarregar();
        } catch (erro) {
          this.#mostrarErro(alerta, erro, campos);
        }
      },
    });

    const modal = abrirModal({
      titulo: edicao ? `Loja ${loja.codigo_loja}` : 'Nova loja',
      largura: '44rem',
      conteudo: el('div', { class: 'formulario' }, [
        alerta,
        el('div', { class: 'formulario__grade' }, Object.values(campos).map((c) => c.elemento)),
        ...extras.secoes,
      ]),
      acoes,
    });

    // O botão "Salvar"/"Cadastrar" é sempre o último de `acoes` (Cancelar e,
    // se houver, Desativar vêm antes dele).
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
