import { el } from '../../utils/dom.js';
import { icone } from '../../components/ui/icones.js';
import { campoSelecao, campoTexto } from '../../components/ui/campos.js';
import { barraFiltros } from '../../components/ui/filtros.js';
import { anexarListaDeLojas } from '../../components/ui/listaDeLojas.js';
import { abrirDrawer } from '../../components/ui/Drawer.js';

/**
 * Filtros da T09 real — mesma composição validada no mockup
 * (`pages/mockups/mockupAuditoriasFiltros.js`), mas com DADOS REAIS: as
 * opções de regional/auditor vêm da API, não de um arquivo mockado, e cada
 * campo aciona a consulta de verdade. O mockup permanece intocado em
 * `pages/mockups/` até esta tela ser aprovada.
 */

const GRUPOS_STATUS = [
  { valor: 'RASCUNHO,AGENDADA,PREPARANDO', rotulo: 'Em preparação' },
  { valor: 'EM_CONTAGEM,EM_RECONTAGEM', rotulo: 'Em contagem' },
  { valor: 'CONTAGEM_FINALIZADA,EM_ANALISE,AGUARDANDO_JUSTIFICATIVA,AGUARDANDO_APROVACAO', rotulo: 'Em análise' },
  { valor: 'FINALIZADA', rotulo: 'Finalizadas' },
  { valor: 'CANCELADA', rotulo: 'Canceladas' },
];

const TIPOS = [
  { valor: 'GERAL', rotulo: 'Geral' },
  { valor: 'PARCIAL', rotulo: 'Parcial' },
  { valor: 'CICLICA', rotulo: 'Cíclica' },
  { valor: 'DIRIGIDA', rotulo: 'Dirigida' },
];

const ATALHOS_PERIODO = [
  { valor: '7d', dias: 7, rotulo: '7 dias' },
  { valor: '30d', dias: 30, rotulo: '30 dias' },
  { valor: '90d', dias: 90, rotulo: '90 dias' },
];

/** `data_inicio`/`data_fim` no formato AAAA-MM-DD que o backend espera
 * (`dataISO` em `auditoria.schema.js`), calculados sobre `data_prevista`. */
export function intervaloDoAtalho(valor) {
  const atalho = ATALHOS_PERIODO.find((a) => a.valor === valor);
  if (!atalho) return { data_inicio: '', data_fim: '' };
  const hoje = new Date();
  const inicio = new Date(hoje);
  inicio.setDate(inicio.getDate() - atalho.dias);
  const paraISO = (d) => d.toISOString().slice(0, 10);
  return { data_inicio: paraISO(inicio), data_fim: paraISO(hoje) };
}

/**
 * Chips de período. `AppShell` lê `acoes` uma única vez — quem chama precisa
 * guardar a referência devolvida e usar `marcar()` para refletir o estado,
 * nunca recriar a fileira (mesmo padrão de `CentralPage.#marcarPeriodo`).
 */
export function atalhosPeriodo(periodoAtivo, aoTrocar) {
  const botoes = ATALHOS_PERIODO.map((atalho) => el('button', {
    class: 'chip-periodo',
    type: 'button',
    dataset: { periodo: atalho.valor },
    'aria-pressed': String(periodoAtivo === atalho.valor),
    onclick: () => aoTrocar(atalho.valor),
  }, atalho.rotulo));

  const elemento = el('div', {
    class: 'chips-periodo',
    role: 'group',
    'aria-label': 'Período das auditorias',
  }, botoes);

  return {
    elemento,
    marcar: (valor) => {
      for (const botao of botoes) {
        botao.setAttribute('aria-pressed', String(botao.dataset.periodo === valor));
      }
    },
  };
}

/** Botão "Filtros" com contador de quantos filtros avançados estão ativos. */
export function botaoFiltros(aoAbrir) {
  const badge = el('span', { class: 'aud-badge', hidden: true });
  const elemento = el('button', {
    class: 'btn btn--secundario btn--pequeno',
    type: 'button',
    onclick: aoAbrir,
  }, [icone('filtrar', { tamanho: 16 }), ' Filtros', badge]);

  return {
    elemento,
    marcar: (quantidade) => {
      badge.hidden = quantidade === 0;
      badge.textContent = String(quantidade);
    },
  };
}

/**
 * Drawer de filtros avançados: criticidade, responsável, UF e intervalo de
 * data planejada — os quatro campos que o backend aceita e que não cabem na
 * faixa principal sem virar excesso (mesma decisão do mockup).
 *
 * `auditores`: lista `[{id, nome}]` já resolvida pela página — só ADMIN e
 * GESTOR_AUDITORIA têm `usuario.listar`; para os demais perfis o campo some
 * (array vazio) em vez de aparecer permanentemente vazio.
 */
export function abrirFiltrosAvancados(estado, auditores, aoAplicar) {
  const criticidade = campoSelecao({
    rotulo: 'Criticidade da divergência',
    nome: 'criticidade',
    vazio: 'Qualquer criticidade',
    valor: estado.criticidade,
    dica: 'Auditoria com divergência nessa faixa ainda sem tratativa aprovada.',
    opcoes: [
      { valor: 'BAIXA', rotulo: 'Baixa' },
      { valor: 'MEDIA', rotulo: 'Média' },
      { valor: 'ALTA', rotulo: 'Alta' },
      { valor: 'CRITICA', rotulo: 'Crítica' },
    ],
  });

  const campos = { criticidade };

  if (auditores.length) {
    campos.auditor_id = campoSelecao({
      rotulo: 'Auditor',
      nome: 'auditor_id',
      vazio: 'Todos os auditores',
      valor: estado.auditor_id,
      opcoes: auditores.map((a) => ({ valor: a.id, rotulo: a.nome })),
    });
  }

  campos.uf = campoSelecao({
    rotulo: 'UF', nome: 'uf', vazio: 'Todas as UFs', valor: estado.uf,
    opcoes: ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG',
      'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO']
      .map((v) => ({ valor: v, rotulo: v })),
  });

  campos.data_inicio = campoTexto({
    rotulo: 'Data planejada — de', nome: 'data_inicio', tipo: 'date', valor: estado.data_inicio,
  });
  campos.data_fim = campoTexto({
    rotulo: 'Data planejada — até', nome: 'data_fim', tipo: 'date', valor: estado.data_fim,
  });

  abrirDrawer({
    titulo: 'Filtros avançados',
    conteudo: el('div', { class: 'pilha pilha--compacta' },
      Object.values(campos).map((campo) => campo.elemento)),
    acoes: [
      {
        rotulo: 'Limpar',
        classe: 'btn--secundario',
        fechaAoConcluir: false,
        executar: () => {
          for (const campo of Object.values(campos)) campo.definir('');
        },
      },
      {
        rotulo: 'Aplicar filtros',
        classe: 'btn--primario',
        executar: () => {
          const valores = {};
          for (const [chave, campo] of Object.entries(campos)) valores[chave] = campo.valor();
          // O período (chips) não deve ser desfeito ao aplicar os avançados:
          // o intervalo de data explícito do drawer substitui só se a pessoa
          // mexeu nesses dois campos.
          aoAplicar(valores);
        },
      },
    ],
  });
}

/**
 * Faixa de filtros principal: busca, status, tipo e regional.
 *
 * `regionais`: `[{id, nome}]` já resolvida pela página — `GET /regionais`
 * exige `loja.listar`, que AUDITOR e GESTOR_LOJA não têm (403). Para esses
 * perfis a página passa `[]` e o campo simplesmente não é montado, em vez de
 * aparecer sempre vazio ou estourar em erro de console.
 */
export function filtrosAuditorias({ estado, regionais, aoMudar, aoLimpar }) {
  const busca = campoTexto({
    rotulo: 'Buscar auditoria',
    nome: 'q',
    tipo: 'search',
    valor: estado.q,
    // `q` no backend procura em número, nome e código da loja — não no
    // responsável (que tem filtro próprio no drawer avançado).
    placeholder: 'Buscar por número, loja ou código…',
  });

  const status = campoSelecao({
    rotulo: 'Status',
    nome: 'status',
    valor: estado.status,
    opcoes: GRUPOS_STATUS,
    vazio: 'Todos os status',
  });

  const tipo = campoSelecao({
    rotulo: 'Tipo de auditoria',
    nome: 'tipo',
    valor: estado.tipo,
    opcoes: TIPOS,
    vazio: 'Todos os tipos',
  });

  const regional = regionais.length ? campoSelecao({
    rotulo: 'Regional',
    nome: 'regional_id',
    valor: estado.regional_id,
    opcoes: regionais.map((r) => ({ valor: r.id, rotulo: r.nome })),
    vazio: 'Todas as regionais',
  }) : null;

  const campos = { q: busca, status, tipo, ...(regional ? { regional_id: regional } : {}) };

  let temporizador;
  // Clicar no campo abre a lista de lojas; como ele também busca por número, sem loja correspondente a lista some.
  anexarListaDeLojas(busca.input, { mensagemVazio: null });
  busca.input.addEventListener('input', () => {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => aoMudar('q', busca.valor()), 350);
  });
  for (const [chave, campo] of Object.entries(campos)) {
    if (chave === 'q') continue;
    campo.input.addEventListener('change', () => aoMudar(chave, campo.valor()));
  }

  const barra = barraFiltros({
    campos: Object.values(campos).map((c) => c.elemento),
    estado,
    classeFiltros: 'aud-filtros',
    // `periodo` tem valor padrão truthy e não deve contar como "filtro
    // ativo" — mesma armadilha documentada em `components/ui/filtros.js`.
    chaves: ['q', 'status', 'tipo', 'regional_id', 'criticidade', 'auditor_id', 'uf',
      'data_inicio', 'data_fim'],
    aoLimpar: () => {
      for (const campo of Object.values(campos)) campo.definir('');
      aoLimpar();
    },
  });

  return {
    elemento: barra.elemento,
    atualizar: barra.atualizar,
    refletir: (chave, valor) => campos[chave]?.definir(valor ?? ''),
    cancelarDebounce: () => clearTimeout(temporizador),
  };
}

export default { filtrosAuditorias, atalhosPeriodo, botaoFiltros, abrirFiltrosAvancados, intervaloDoAtalho };
