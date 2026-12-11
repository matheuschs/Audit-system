/**
 * Navegação lateral — configuração e regras puras (sem DOM).
 *
 * Fica fora do `AppShell.js` para poder ser testada isolada
 * (`test/navegacao.test.js`): qual grupo abre para uma rota, qual item fica
 * ativo e o que cada perfil enxerga são regras, não markup.
 *
 * Barra PLANA por seções: os atalhos diretos (Central, Prioridades) no topo
 * e cada GRUPO como uma seção com título, todos visíveis ao mesmo tempo —
 * nada abre nem substitui nada. `grupoDaRota` continua aqui para quem
 * precisar saber a que seção a rota atual pertence.
 *
 * Cada item mantém `permissao` (string ou lista: basta QUALQUER uma — mesmo
 * critério de `core/router.js`) e `perfil` opcional. `perfil` existe porque
 * `sessao.pode` libera qualquer permissão para ADMIN (mesmo atalho do
 * backend): itens exclusivos de um perfil (Meu Desempenho só do AUDITOR, as
 * duas telas de administração só do ADMIN) não seriam filtrados só pela
 * permissão. A checagem aqui é conveniência de interface — a decisão real
 * continua no servidor.
 *
 * `prefixos`: rotas além do `href` que pertencem ao item (ex.: Indicadores
 * mora em `/dashboard` mas também dono de `/indicadores/*`).
 */

/** Atalhos que ficam sempre no nível principal (fora de grupo). */
export const ATALHOS = [
  // Home do AUDITOR (`services/inicio.js`): as auditorias abertas dele, com o
  // botão de contar. Exclusivo do perfil. `prefixos` faz as telas de setor e
  // de contagem (`/auditorias/:id/...`) marcarem este item — o Auditor não
  // tem a lista geral no menu (ver "Auditorias" abaixo).
  {
    id: 'minhas-auditorias', rotulo: 'Minhas auditorias', href: '/minhas-auditorias', icone: 'auditoria',
    permissao: 'auditoria.listar', perfil: ['AUDITOR', 'AJUDANTE'], prefixos: ['/auditorias'],
  },
  {
    id: 'meu-desempenho', rotulo: 'Meu Desempenho', href: '/meu-desempenho', icone: 'desempenho',
    permissao: 'desempenho.visualizar', perfil: 'AUDITOR',
  },
  {
    id: 'central', rotulo: 'Central de Auditoria', href: '/central', icone: 'central',
    permissao: 'indicador.visualizar',
  },
  // Fila de ação do dia. Badge com o total (mesmo número que a Central mostra
  // como "atenção") — ver `AppShell.js`.
  {
    id: 'prioridades', rotulo: 'Alertas', href: '/prioridades', icone: 'prioridades',
    permissao: 'indicador.visualizar', contador: 'prioridades',
  },
];

export const GRUPOS = [
  {
    id: 'operacao', rotulo: 'Operação', icone: 'auditoria',
    itens: [
      // A lista geral é de quem planeja e acompanha a rede. O AUDITOR não a
      // tem no menu: ele acha o que contar em "Minhas auditorias". A permissão
      // exigida é `indicador.visualizar`, que só ele não possui (até 18/11/2026
      // era a da Agenda, que agora o auditor também tem).
      // Quem conduz auditoria (`auditoria.equipe`) também a vê, inclusive o Auditor desde
      // 23/11/2026; a Diretoria e o Gestor de Loja entram por `indicador.visualizar`.
      {
        id: 'auditorias', rotulo: 'Auditorias', href: '/auditorias', icone: 'auditoria',
        permissao: ['indicador.visualizar', 'auditoria.equipe'],
      },
      // Todos os perfis, inclusive o AUDITOR (18/11/2026), recortada pelo escopo.
      { id: 'agenda', rotulo: 'Agenda', href: '/agenda', icone: 'data', permissao: 'agenda.visualizar' },
      {
        id: 'nao-conformidades', rotulo: 'Conformidade', href: '/nao-conformidades', icone: 'alerta',
        permissao: ['auditoria.analisar', 'relatorio.visualizar'],
      },
    ],
  },
  {
    id: 'analises', rotulo: 'Análises', icone: 'indicadores',
    itens: [
      {
        id: 'indicadores', rotulo: 'Indicadores', href: '/dashboard', icone: 'indicadores',
        permissao: 'indicador.visualizar', prefixos: ['/indicadores'],
      },
      // Três entradas, uma por perfil, todas "Equipes" para quem gere a rede:
      // - Gestor de Auditoria → a própria equipe (lista plana);
      // - Gestor de Loja      → idem, com o rótulo original;
      // - Diretoria/ADMIN     → hierarquia Gestor → Equipe → Auditor.
      // O ADMIN não tem atalho para a lista plana (pedido pontual), só para a
      // hierarquia — a rota `/desempenho/equipe` segue aberta por URL.
      {
        id: 'equipes-gestor', rotulo: 'Equipes', href: '/desempenho/equipe', icone: 'desempenho',
        permissao: 'desempenho.equipe_visualizar', perfil: 'GESTOR_AUDITORIA',
      },
      {
        id: 'equipes-loja', rotulo: 'Desempenho da Equipe', href: '/desempenho/equipe', icone: 'desempenho',
        permissao: 'desempenho.equipe_visualizar', perfil: 'GESTOR_LOJA',
      },
      // Gestor Regional: auditores das lojas da sua regional (o escopo recorta).
      {
        id: 'equipes-regional', rotulo: 'Equipes', href: '/desempenho/equipe', icone: 'desempenho',
        permissao: 'desempenho.equipe_visualizar', perfil: 'GESTOR_REGIONAL',
      },
      {
        id: 'equipes-organizacao', rotulo: 'Equipes', href: '/desempenho/organizacao', icone: 'desempenho',
        permissao: 'desempenho.organizacao_visualizar', prefixos: ['/desempenho/pessoa'],
      },
    ],
  },
  {
    id: 'cadastros', rotulo: 'Cadastros', icone: 'loja',
    itens: [
      { id: 'lojas', rotulo: 'Lojas', href: '/lojas', icone: 'loja', permissao: 'loja.listar' },
      { id: 'regionais', rotulo: 'Regionais', href: '/regionais', icone: 'painel', permissao: 'loja.listar' },
      { id: 'marcas', rotulo: 'Marcas', href: '/marcas', icone: 'categoria', permissao: 'loja.listar' },
      { id: 'produtos', rotulo: 'Produtos', href: '/produtos', icone: 'produto', permissao: 'produto.listar' },
      { id: 'usuarios', rotulo: 'Usuários', href: '/usuarios', icone: 'usuarios', permissao: 'usuario.listar' },
    ],
  },
  {
    id: 'administracao', rotulo: 'Administração', icone: 'configuracoes',
    itens: [
      {
        id: 'logs', rotulo: 'Auditoria do Sistema', href: '/logs', icone: 'historico',
        permissao: 'log.visualizar', perfil: 'ADMIN',
      },
      {
        id: 'configuracoes', rotulo: 'Configurações', href: '/configuracoes', icone: 'configuracoes',
        permissao: 'configuracao.listar', perfil: 'ADMIN',
      },
    ],
  },
];

/**
 * Até este total de destinos, a barra é uma lista simples (sem títulos de
 * seção). Separar 3 itens em seções só acrescentaria ruído — é o caso do
 * AUDITOR (Minhas auditorias, Meu Desempenho, Produtos).
 */
export const LIMITE_LISTA_PLANA = 5;

/**
 * @param {{ pode: (p: string) => boolean, temPerfil: (p: string) => boolean }} acesso
 */
export function itemVisivel(item, acesso) {
  const permitido = !item.permissao || [item.permissao].flat().some((p) => acesso.pode(p));
  const doPerfil = !item.perfil || [item.perfil].flat().some((p) => acesso.temPerfil(p));
  return permitido && doPerfil;
}

/**
 * Árvore filtrada para quem está logado. Grupo sem nenhum item permitido
 * some; grupo com acesso parcial mostra só o permitido.
 *
 * @returns {{ plana: boolean, atalhos: object[], grupos: object[], itens: object[] }}
 *   `itens` = todos os destinos visíveis, na ordem da barra (usado no modo plano).
 */
export function montarNavegacao(acesso) {
  const atalhos = ATALHOS.filter((i) => itemVisivel(i, acesso));
  const grupos = GRUPOS
    .map((g) => ({ ...g, itens: g.itens.filter((i) => itemVisivel(i, acesso)) }))
    .filter((g) => g.itens.length > 0);
  const itens = [...atalhos, ...grupos.flatMap((g) => g.itens)];
  return { plana: itens.length <= LIMITE_LISTA_PLANA, atalhos, grupos, itens };
}

/** `caminho` pertence a `base`? Igual, ou começa com `base/` (nunca `/lojasX`). */
function pertence(caminho, base) {
  return caminho === base || caminho.startsWith(`${base}/`);
}

/**
 * O item ativo é o de prefixo MAIS LONGO que casa com a rota — exatamente um.
 * (`startsWith` puro marcaria `/desempenho/equipe` e qualquer irmão com o
 * mesmo começo; e `/lojas` casaria com `/lojas-qualquer-coisa`.)
 *
 * @returns {object|null}
 */
export function itemAtivo(itens, caminho) {
  let melhor = null;
  let tamanho = -1;
  for (const item of itens) {
    for (const base of [item.href, ...(item.prefixos ?? [])]) {
      if (pertence(caminho, base) && base.length > tamanho) {
        melhor = item;
        tamanho = base.length;
      }
    }
  }
  return melhor;
}

/** Grupo que contém o item ativo da rota (ou `null` = nível principal). */
export function grupoDaRota(navegacao, caminho) {
  const ativo = itemAtivo(navegacao.itens, caminho);
  if (!ativo) return null;
  return navegacao.grupos.find((g) => g.itens.includes(ativo)) ?? null;
}

export default { ATALHOS, GRUPOS, montarNavegacao, itemAtivo, grupoDaRota, itemVisivel };
