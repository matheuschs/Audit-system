/**
 * Enums e catálogos do domínio.
 *
 * Fonte única de verdade: o seed do banco, os middlewares de autorização e o
 * endpoint /meta/enums consumido pelo frontend leem daqui. Divergência entre
 * banco e aplicação em um sistema de auditoria é falha de integridade.
 */

// ---------------------------------------------------------------------------
// Perfis
// ---------------------------------------------------------------------------
export const PERFIS = Object.freeze({
  ADMIN: 'ADMIN',
  GESTOR_AUDITORIA: 'GESTOR_AUDITORIA',
  AUDITOR: 'AUDITOR',
  GESTOR_LOJA: 'GESTOR_LOJA',
  DIRETORIA: 'DIRETORIA',
  GESTOR_REGIONAL: 'GESTOR_REGIONAL',
  AJUDANTE: 'AJUDANTE',
});

export const ESCOPO = Object.freeze({
  GLOBAL: 'GLOBAL',
  REGIONAL: 'REGIONAL',
  LOJA: 'LOJA',
});

// ---------------------------------------------------------------------------
// Permissões
// ---------------------------------------------------------------------------
export const PERM = Object.freeze({
  // usuários e perfis
  USUARIO_LISTAR: 'usuario.listar',
  USUARIO_CRIAR: 'usuario.criar',
  USUARIO_EDITAR: 'usuario.editar',
  USUARIO_EXCLUIR: 'usuario.excluir',
  USUARIO_RESETAR_SENHA: 'usuario.resetar_senha',
  PERFIL_GERENCIAR: 'perfil.gerenciar',

  // cadastros
  LOJA_LISTAR: 'loja.listar',
  LOJA_CRIAR: 'loja.criar',
  LOJA_EDITAR: 'loja.editar',
  LOJA_EXCLUIR: 'loja.excluir',
  LOJA_IMPORTAR: 'loja.importar',
  PRODUTO_LISTAR: 'produto.listar',
  PRODUTO_CRIAR: 'produto.criar',
  PRODUTO_EDITAR: 'produto.editar',
  PRODUTO_IMPORTAR: 'produto.importar',

  // parametrização
  CONFIGURACAO_LISTAR: 'configuracao.listar',
  CONFIGURACAO_EDITAR: 'configuracao.editar',
  CRITICIDADE_GERENCIAR: 'criticidade.gerenciar',
  MOTIVO_GERENCIAR: 'motivo.gerenciar',

  // auditoria — ciclo de vida
  AUDITORIA_LISTAR: 'auditoria.listar',
  AUDITORIA_CRIAR: 'auditoria.criar',
  AUDITORIA_EDITAR: 'auditoria.editar',
  AUDITORIA_EQUIPE: 'auditoria.equipe',
  AUDITORIA_IMPORTAR: 'auditoria.importar',
  AUDITORIA_INICIAR: 'auditoria.iniciar',
  AUDITORIA_CANCELAR: 'auditoria.cancelar',

  // auditoria — contagem
  AUDITORIA_CONTAR: 'auditoria.contar',
  AUDITORIA_PAUSAR: 'auditoria.pausar',
  AUDITORIA_AREA_CONCLUIR: 'auditoria.area_concluir',
  AUDITORIA_FINALIZAR_CONTAGEM: 'auditoria.finalizar_contagem',
  AUDITORIA_RECONTAGEM: 'auditoria.recontagem',
  // Setores livres (03/11/2026): auditor e gestor criam, renomeiam e removem
  // setores até a auditoria encerrar — não é `auditoria.editar` (cabeçalho).
  AUDITORIA_SETOR_GERIR: 'auditoria.setor_gerir',
  // Recontagem por edição (03/11/2026): corrigir a quantidade de um SKU na
  // tela de divergências, sem bipar de novo. Quem tem esta permissão também
  // LÊ as divergências — o auditor deixa de ser cego depois da contagem.
  AUDITORIA_AJUSTAR_QUANTIDADE: 'auditoria.ajustar_quantidade',

  // auditoria — análise e encerramento
  AUDITORIA_RECALCULAR: 'auditoria.recalcular',
  AUDITORIA_ANALISAR: 'auditoria.analisar',
  // Justificativa, evidência e aprovação (SOLICITAR_JUSTIFICATIVA, APROVAR, JUSTIFICATIVA_*,
  // EVIDENCIA_*) saíram do catálogo e dos perfis em 18/11/2026: ninguém as tem. As chaves
  // ficam só para o código antigo (leitura do histórico) compilar.
  AUDITORIA_SOLICITAR_JUSTIFICATIVA: 'auditoria.solicitar_justificativa',
  AUDITORIA_APROVAR: 'auditoria.aprovar',
  AUDITORIA_FINALIZAR: 'auditoria.finalizar',
  AUDITORIA_REABRIR: 'auditoria.reabrir',

  // tratativa
  JUSTIFICATIVA_REGISTRAR: 'justificativa.registrar',
  JUSTIFICATIVA_AVALIAR: 'justificativa.avaliar',
  EVIDENCIA_ENVIAR: 'evidencia.enviar',
  EVIDENCIA_EXCLUIR: 'evidencia.excluir',
  MOVIMENTACAO_REGISTRAR: 'movimentacao.registrar',

  // integração ERP (Fase 8+, seções 7 e 38)
  ERP_SINCRONIZAR: 'erp.sincronizar',

  // notificações de auditoria pendente (Fase 8+)
  NOTIFICACAO_VISUALIZAR: 'notificacao.visualizar',
  NOTIFICACAO_VERIFICAR: 'notificacao.verificar',
  // Regras administrativas de envio: evento -> quem recebe -> canal. Só ADMIN
  // (mesmo raciocínio de `configuracao.editar`): decide quem recebe mensagem
  // corporativa por e-mail/WhatsApp em nome da empresa, não é rotina
  // de quem conduz auditorias.
  NOTIFICACAO_REGRAS_GERENCIAR: 'notificacao.regras_gerenciar',

  // leitura
  INDICADOR_VISUALIZAR: 'indicador.visualizar',
  INDICADOR_HISTORICO_LOJA: 'indicador.historico_loja',
  RELATORIO_VISUALIZAR: 'relatorio.visualizar',
  RELATORIO_EXPORTAR: 'relatorio.exportar',
  LOG_VISUALIZAR: 'log.visualizar',

  // Agenda de Auditorias (RN-42): calendário das auditorias programadas.
  // Separada de `auditoria.listar` porque o AUDITOR tem `listar` (precisa
  // achar a auditoria que vai contar) mas NÃO deve ver a agenda geral —
  // quem acompanha o planejamento é gestor, diretoria e admin.
  AGENDA_VISUALIZAR: 'agenda.visualizar',

  // desempenho do auditor (Fase 9)
  DESEMPENHO_VISUALIZAR: 'desempenho.visualizar',
  DESEMPENHO_EQUIPE_VISUALIZAR: 'desempenho.equipe_visualizar',
  DESEMPENHO_META_GERENCIAR: 'desempenho.meta_gerenciar',
  DESEMPENHO_FEEDBACK_REGISTRAR: 'desempenho.feedback_registrar',
  // Correção de hierarquia de acesso: "equipe_visualizar" é "ver a MINHA
  // equipe" (GESTOR_AUDITORIA/GESTOR_LOJA); esta é "navegar QUALQUER
  // gestor/equipe da organização" (DIRETORIA/ADMIN) — de propósito duas
  // permissões diferentes, para não misturar "gerenciar minha equipe" com
  // "ter visão consolidada de leitura da rede inteira" (RN-37).
  DESEMPENHO_ORGANIZACAO_VISUALIZAR: 'desempenho.organizacao_visualizar',
});

/** Descrição e módulo de cada permissão — alimenta o seed e a tela de perfis. */
export const CATALOGO_PERMISSOES = Object.freeze([
  [PERM.USUARIO_LISTAR, 'usuarios', 'Visualizar usuários'],
  [PERM.USUARIO_CRIAR, 'usuarios', 'Cadastrar usuários'],
  [PERM.USUARIO_EDITAR, 'usuarios', 'Editar usuários'],
  [PERM.USUARIO_EXCLUIR, 'usuarios', 'Desativar usuários'],
  [PERM.USUARIO_RESETAR_SENHA, 'usuarios', 'Redefinir senha de outro usuário'],
  [PERM.PERFIL_GERENCIAR, 'usuarios', 'Gerenciar perfis e permissões'],

  [PERM.LOJA_LISTAR, 'cadastros', 'Visualizar lojas'],
  [PERM.LOJA_CRIAR, 'cadastros', 'Cadastrar lojas'],
  [PERM.LOJA_EDITAR, 'cadastros', 'Editar lojas'],
  [PERM.LOJA_EXCLUIR, 'cadastros', 'Desativar lojas'],
  [PERM.LOJA_IMPORTAR, 'cadastros', 'Importar cadastro de lojas em massa'],
  [PERM.PRODUTO_LISTAR, 'cadastros', 'Visualizar produtos'],
  [PERM.PRODUTO_CRIAR, 'cadastros', 'Cadastrar produtos'],
  [PERM.PRODUTO_EDITAR, 'cadastros', 'Editar produtos e códigos de barras'],
  [PERM.PRODUTO_IMPORTAR, 'cadastros', 'Importar cadastro de produtos em massa'],

  [PERM.CONFIGURACAO_LISTAR, 'configuracao', 'Visualizar parâmetros do sistema'],
  [PERM.CONFIGURACAO_EDITAR, 'configuracao', 'Alterar parâmetros do sistema'],
  [PERM.CRITICIDADE_GERENCIAR, 'configuracao', 'Gerenciar faixas de criticidade'],
  [PERM.MOTIVO_GERENCIAR, 'configuracao', 'Gerenciar motivos de divergência'],

  [PERM.AUDITORIA_LISTAR, 'auditoria', 'Visualizar auditorias'],
  [PERM.AUDITORIA_CRIAR, 'auditoria', 'Criar auditorias'],
  [PERM.AUDITORIA_EDITAR, 'auditoria', 'Editar auditoria em rascunho'],
  [PERM.AUDITORIA_EQUIPE, 'auditoria', 'Definir equipe da auditoria'],
  [PERM.AUDITORIA_IMPORTAR, 'auditoria', 'Importar saldo de estoque'],
  [PERM.AUDITORIA_INICIAR, 'auditoria', 'Iniciar auditoria e congelar snapshot'],
  [PERM.AUDITORIA_CANCELAR, 'auditoria', 'Cancelar auditoria'],

  [PERM.AUDITORIA_CONTAR, 'contagem', 'Registrar contagem física (bipar)'],
  [PERM.AUDITORIA_PAUSAR, 'contagem', 'Pausar e retomar contagem'],
  [PERM.AUDITORIA_AREA_CONCLUIR, 'contagem', 'Concluir a contagem de uma área'],
  [PERM.AUDITORIA_FINALIZAR_CONTAGEM, 'contagem', 'Encerrar a contagem da auditoria'],
  [PERM.AUDITORIA_RECONTAGEM, 'contagem', 'Gerar recontagem'],
  [PERM.AUDITORIA_SETOR_GERIR, 'contagem', 'Criar, renomear e remover setores da auditoria'],
  [PERM.AUDITORIA_AJUSTAR_QUANTIDADE, 'contagem', 'Ver divergências e editar a quantidade contada (recontagem)'],

  [PERM.AUDITORIA_RECALCULAR, 'analise', 'Recalcular divergências'],
  [PERM.AUDITORIA_ANALISAR, 'analise', 'Analisar divergências'],
  [PERM.AUDITORIA_FINALIZAR, 'analise', 'Encerrar auditoria'],
  [PERM.AUDITORIA_REABRIR, 'analise', 'Reabrir auditoria finalizada'],

  [PERM.MOVIMENTACAO_REGISTRAR, 'tratativa', 'Registrar movimentação durante a auditoria'],

  [PERM.ERP_SINCRONIZAR, 'erp', 'Sincronizar saldo e movimentações com o ERP'],

  [PERM.NOTIFICACAO_VISUALIZAR, 'notificacoes', 'Visualizar histórico de notificações de auditoria pendente'],
  [PERM.NOTIFICACAO_VERIFICAR, 'notificacoes', 'Forçar verificação manual de auditorias pendentes'],
  [PERM.NOTIFICACAO_REGRAS_GERENCIAR, 'notificacoes', 'Configurar quem recebe cada evento e por quais canais'],

  [PERM.INDICADOR_VISUALIZAR, 'indicadores', 'Visualizar dashboards e indicadores'],
  [PERM.INDICADOR_HISTORICO_LOJA, 'indicadores', 'Visualizar o histórico das lojas do próprio escopo'],
  [PERM.RELATORIO_VISUALIZAR, 'relatorios', 'Visualizar relatórios'],
  [PERM.RELATORIO_EXPORTAR, 'relatorios', 'Exportar relatórios'],
  [PERM.LOG_VISUALIZAR, 'auditoria', 'Consultar trilha de auditoria do sistema'],

  [PERM.AGENDA_VISUALIZAR, 'agenda', 'Visualizar a agenda de auditorias programadas'],

  [PERM.DESEMPENHO_VISUALIZAR, 'desempenho', 'Visualizar a própria jornada e indicadores de desempenho'],
  [PERM.DESEMPENHO_EQUIPE_VISUALIZAR, 'desempenho', 'Visualizar indicadores agregados da equipe de auditores'],
  [PERM.DESEMPENHO_META_GERENCIAR, 'desempenho', 'Definir metas de desempenho para auditores'],
  [PERM.DESEMPENHO_FEEDBACK_REGISTRAR, 'desempenho', 'Registrar feedback sobre o desempenho de um auditor'],
  [PERM.DESEMPENHO_ORGANIZACAO_VISUALIZAR, 'desempenho', 'Navegar a hierarquia de gestores, equipes e auditores da organização'],
]);

const TODAS_PERMISSOES = CATALOGO_PERMISSOES.map(([codigo]) => codigo);

/**
 * Permissões padrão de cada perfil.
 *
 * Duas escolhas que merecem registro:
 *
 * · `auditoria.reabrir` NÃO pertence ao Gestor de Auditoria. Reabrir uma
 *   auditoria finalizada desfaz uma prova; exige o perfil ADMIN (RN-33).
 *
 * · `notificacao.verificar` também é só ADMIN — mesmo raciocínio de
 *   `configuracao.editar` não estar liberado para o Gestor de Auditoria:
 *   forçar um ciclo fora de hora é operação de quem administra o sistema,
 *   não do dia a dia de conduzir auditorias.
 *
 * · O AUDITOR conclui a própria ÁREA, mas quem encerra a contagem da
 *   auditoria é o GESTOR. Separar as duas ações mantém o controle sem
 *   travar a equipe em campo quando o gestor não está presente.
 *
 * · `indicador.historico_loja` existe separada de `indicador.visualizar`
 *   por causa da RN-37: o auditor precisa do histórico das lojas do seu
 *   escopo (contexto antes de auditar), mas não do painel executivo nem
 *   dos rankings de rede. Uma permissão só não distinguiria os dois, e
 *   dar `indicador.visualizar` ao auditor abriria a comparação entre
 *   lojas que a regra nega a ele.
 */
export const PERMISSOES_POR_PERFIL = Object.freeze({
  // `desempenho.visualizar` ("Meu Desempenho") é a ÚNICA exceção ao ADMIN ter
  // TODAS_PERMISSOES: a tela mostra a jornada de QUEM CONDUZ a contagem
  // (RN-07), e o ADMIN não conduz auditorias — mesma régua que já excluía a
  // DIRETORIA. "Desempenho da Equipe"/"das Equipes" continuam de fora dessa
  // exceção, o ADMIN mantém as duas.
  [PERFIS.ADMIN]: TODAS_PERMISSOES.filter((perm) => perm !== PERM.DESEMPENHO_VISUALIZAR),

  [PERFIS.GESTOR_AUDITORIA]: [
    PERM.USUARIO_LISTAR,
    // 30/11/2026: o Gestor de Auditoria também cadastra usuários, mas só com o perfil Auditor e
    // dentro do próprio escopo (sem `perfil.gerenciar`, `usuarioService.criar` recusa o resto).
    // Exige `npm run seed` para valer no banco.
    PERM.USUARIO_CRIAR,
    PERM.LOJA_LISTAR,
    PERM.PRODUTO_LISTAR,
    PERM.PRODUTO_CRIAR,
    PERM.PRODUTO_EDITAR,
    PERM.PRODUTO_IMPORTAR,
    // Configurações e Auditoria do Sistema (`log.visualizar`) são exclusivas
    // do ADMIN (out/2026) — as rotas também exigem o perfil, ver
    // `parametrizacao.routes.js` e `logs.routes.js`.
    PERM.AUDITORIA_LISTAR,
    PERM.AUDITORIA_CRIAR,
    PERM.AUDITORIA_EDITAR,
    PERM.AUDITORIA_EQUIPE,
    PERM.AUDITORIA_IMPORTAR,
    PERM.AUDITORIA_INICIAR,
    PERM.AUDITORIA_CANCELAR,
    PERM.AUDITORIA_CONTAR,
    PERM.AUDITORIA_PAUSAR,
    PERM.AUDITORIA_AREA_CONCLUIR,
    PERM.AUDITORIA_FINALIZAR_CONTAGEM,
    PERM.AUDITORIA_RECONTAGEM,
    PERM.AUDITORIA_SETOR_GERIR,
    PERM.AUDITORIA_AJUSTAR_QUANTIDADE,
    PERM.AUDITORIA_RECALCULAR,
    PERM.AUDITORIA_ANALISAR,
    PERM.AUDITORIA_FINALIZAR,
    PERM.MOVIMENTACAO_REGISTRAR,
    PERM.ERP_SINCRONIZAR,
    PERM.NOTIFICACAO_VISUALIZAR,
    PERM.INDICADOR_VISUALIZAR,
    PERM.RELATORIO_VISUALIZAR,
    PERM.RELATORIO_EXPORTAR,
    // RN-42: a Agenda mostra as auditorias sob a gestão dele (escopo RN-35).
    PERM.AGENDA_VISUALIZAR,
    // "Meu Desempenho" (`desempenho.visualizar`) é exclusivo de quem CONDUZ
    // a contagem (AUDITOR) — o Gestor de Auditoria mantém a visão da equipe
    // (`equipe_visualizar`) e as ações de gestor (meta/feedback), só não a
    // tela "minha jornada", que não faz sentido pra quem não conta.
    PERM.DESEMPENHO_EQUIPE_VISUALIZAR,
    PERM.DESEMPENHO_META_GERENCIAR,
    PERM.DESEMPENHO_FEEDBACK_REGISTRAR,
  ],

  [PERFIS.AUDITOR]: [
    PERM.AUDITORIA_LISTAR,
    // 18/11/2026: o auditor também cria auditoria (como o Gestor de Auditoria).
    // `loja.listar` vem junto: o formulário de nova auditoria escolhe a loja
    // numa lista. Exige `npm run seed` para valer no banco.
    PERM.AUDITORIA_CRIAR,
    PERM.LOJA_LISTAR,
    // 18/11/2026: o auditor também vê a Agenda (recortada pelo escopo dele, como a
    // de qualquer perfil). Exige `npm run seed` para valer no banco.
    PERM.AGENDA_VISUALIZAR,
    // Contar inclui a PAUSA PESSOAL (`minha-pausa`). `auditoria.pausar` — a
    // pausa da auditoria inteira, que trava os colegas — é do Gestor: saiu do
    // perfil em 30/10/2026. Exige `npm run seed` para valer no banco.
    PERM.AUDITORIA_CONTAR,
    PERM.AUDITORIA_AREA_CONCLUIR,
    // 03/11/2026: o auditor cria/edita setores e corrige a quantidade na tela
    // de divergências (que passa a ver). Exige `npm run seed` para valer.
    PERM.AUDITORIA_SETOR_GERIR,
    PERM.AUDITORIA_AJUSTAR_QUANTIDADE,
    PERM.PRODUTO_LISTAR,
    PERM.INDICADOR_HISTORICO_LOJA,
    PERM.DESEMPENHO_VISUALIZAR,
    // 18/11/2026: o auditor também finaliza a auditoria. Exige `npm run seed`.
    PERM.AUDITORIA_FINALIZAR,
    // 23/11/2026: o auditor conduz a auditoria como o Gestor de Auditoria — o "Próximos
    // passos", a equipe (incluir e tirar gente, quem bipa), iniciar, saldo, recontagem,
    // análise, pausa, cancelamento e a planilha de lançamento. `usuario.listar` é para
    // escolher as pessoas da equipe. Ficam de fora os indicadores da rede (RN-37) e os
    // cadastros. Exige `npm run seed` para valer no banco (RN-58).
    PERM.USUARIO_LISTAR,
    // 30/11/2026: o auditor também cadastra usuários (só o perfil Auditor, dentro do próprio
    // escopo). Exige `npm run seed` para valer no banco.
    PERM.USUARIO_CRIAR,
    PERM.AUDITORIA_EDITAR,
    PERM.AUDITORIA_EQUIPE,
    PERM.AUDITORIA_IMPORTAR,
    PERM.AUDITORIA_INICIAR,
    PERM.AUDITORIA_CANCELAR,
    PERM.AUDITORIA_PAUSAR,
    PERM.AUDITORIA_FINALIZAR_CONTAGEM,
    PERM.AUDITORIA_RECONTAGEM,
    PERM.AUDITORIA_RECALCULAR,
    PERM.AUDITORIA_ANALISAR,
    PERM.MOVIMENTACAO_REGISTRAR,
    PERM.ERP_SINCRONIZAR,
    PERM.RELATORIO_VISUALIZAR,
    PERM.RELATORIO_EXPORTAR,
  ],

  [PERFIS.GESTOR_LOJA]: [
    PERM.AUDITORIA_LISTAR,
    PERM.INDICADOR_VISUALIZAR,
    PERM.RELATORIO_VISUALIZAR,
    // RN-42: a Agenda das auditorias da PRÓPRIA loja (o escopo LOJA do
    // vínculo recorta sozinho; nenhuma regra extra na tela).
    PERM.AGENDA_VISUALIZAR,
    // RN-37: vê a equipe (auditores das lojas do seu escopo) — nunca
    // meta/feedback, que continuam exclusivos de quem gerencia pessoas
    // (GESTOR_AUDITORIA). "Meu Desempenho" (`desempenho.visualizar`) é
    // exclusivo de quem CONDUZ a contagem (AUDITOR): o Gestor de Loja não
    // conta, só acompanha.
    PERM.DESEMPENHO_EQUIPE_VISUALIZAR,
  ],

  [PERFIS.DIRETORIA]: [
    PERM.AUDITORIA_LISTAR,
    // Nenhum acesso de leitura a Cadastros (Lojas/Produtos/Usuários, RN-??):
    // perfil "somente leitura: dashboards, indicadores, rankings e
    // relatórios", sem precisar ver o cadastro cru por trás. Os filtros de
    // loja/regional/marca/categoria que a Diretoria usa (Dashboard, Central,
    // Histórico de Conformidade) passaram a vir de rotas que não exigem
    // `loja.listar`/`produto.listar` — ver `GET /lojas/minha` e
    // `GET /regionais`/`GET /marcas` (sem gate de permissão).
    PERM.INDICADOR_VISUALIZAR,
    PERM.RELATORIO_VISUALIZAR,
    PERM.RELATORIO_EXPORTAR,
    // RN-42: Agenda de toda a rede (leitura). Desde 18/11/2026 o AUDITOR também a tem.
    PERM.AGENDA_VISUALIZAR,
    // RN-37: leitura consolidada, navegando gestor → equipe → auditor.
    // NUNCA `DESEMPENHO_EQUIPE_VISUALIZAR` — essa permissão também controla
    // o link de menu "Desempenho da Equipe" (a lista plana de TODOS os
    // auditores do escopo), e a Diretoria não pode ter esse atalho: "a
    // primeira visão não pode listar diretamente todos os auditores" é
    // justamente o que essa lista faria. A rota de perfil individual
    // (`/desempenho/equipe/:auditorId`) aceita `ORGANIZACAO_VISUALIZAR`
    // como alternativa (ver `desempenho.routes.js`) — é como a Diretoria
    // chega a UMA pessoa, só depois de navegar gestor → equipe.
    PERM.DESEMPENHO_ORGANIZACAO_VISUALIZAR,
  ],

  // Gestor Regional (out/2026): acompanha as lojas da SUA regional e aprova.
  // O vínculo é sempre REGIONAL (`usuarioService.aplicarVinculo` recusa outro
  // escopo), então todo o recorte vem da RN-35 sem regra nova. Não cria nem
  // conduz auditoria, não conta e não mexe em cadastro — isso continua com o
  // Gestor de Auditoria. `relatorio.visualizar` é o que abre as telas de
  // divergências, encerramento e timeline; `auditoria.aprovar` e
  // `justificativa.avaliar` são as duas decisões que ele toma.
  [PERFIS.GESTOR_REGIONAL]: [
    PERM.AUDITORIA_LISTAR,
    PERM.LOJA_LISTAR,
    PERM.NOTIFICACAO_VISUALIZAR,
    PERM.INDICADOR_VISUALIZAR,
    PERM.RELATORIO_VISUALIZAR,
    PERM.RELATORIO_EXPORTAR,
    PERM.AGENDA_VISUALIZAR,
    PERM.DESEMPENHO_EQUIPE_VISUALIZAR,
  ],

  // 30/11/2026: o Ajudante só ajuda a BIPAR. É o único perfil que o Auditor pode cadastrar. Vê as
  // auditorias em que está na equipe e conta (inclui "terminei este setor"); não cria nem conduz
  // auditoria, não vê divergências nem indicadores, não cadastra ninguém. Exige `npm run seed`.
  [PERFIS.AJUDANTE]: [
    PERM.AUDITORIA_LISTAR,
    PERM.AUDITORIA_CONTAR,
    PERM.AUDITORIA_AREA_CONCLUIR,
  ],
});

export const DESCRICAO_PERFIS = Object.freeze({
  [PERFIS.ADMIN]: [
    'Administrador',
    'Acesso total: usuários, parâmetros, cadastros e todas as auditorias.',
    1,
  ],
  [PERFIS.GESTOR_AUDITORIA]: [
    'Gestor de Auditoria',
    'Cria e conduz auditorias, analisa divergências e finaliza a auditoria.',
    2,
  ],
  [PERFIS.AUDITOR]: [
    'Auditor',
    'Executa a contagem física e conduz a auditoria como o Gestor de Auditoria: cria, monta a equipe, importa o saldo, recontagem e finaliza.',
    3,
  ],
  [PERFIS.GESTOR_LOJA]: [
    'Gestor da Loja',
    'Acompanha a auditoria da própria loja.',
    4,
  ],
  [PERFIS.DIRETORIA]: [
    'Diretoria / Consulta',
    'Somente leitura: dashboards, indicadores, rankings e relatórios.',
    5,
  ],
  [PERFIS.GESTOR_REGIONAL]: [
    'Gestor Regional',
    'Acompanha as lojas da sua regional.',
    6,
  ],
  [PERFIS.AJUDANTE]: [
    'Ajudante',
    'Ajuda a bipar os produtos nas auditorias em que está na equipe. Não conduz a auditoria.',
    7,
  ],
});

// ---------------------------------------------------------------------------
// Ações da trilha de auditoria
// ---------------------------------------------------------------------------
/**
 * Quanto tempo uma sessão de importação (lojas, usuários, SKUs) aceita confirmação depois de criada.
 * Lojas e usuários guardam isto em `expira_em` (default da migration, 24 h); SKUs não têm a coluna
 * e usam `created_at` + este valor, para que sessões antigas já nasçam expiradas.
 */
export const IMPORTACAO_SESSAO_TTL_HORAS = 24;

export const ACAO_LOG = Object.freeze({
  LOGIN: 'LOGIN',
  LOGIN_FALHA: 'LOGIN_FALHA',
  LOGOUT: 'LOGOUT',
  CRIAR: 'CRIAR',
  ATUALIZAR: 'ATUALIZAR',
  EXCLUIR: 'EXCLUIR',
  TROCAR_SENHA: 'TROCAR_SENHA',
  RESETAR_SENHA: 'RESETAR_SENHA',
  VINCULAR_PERFIL: 'VINCULAR_PERFIL',
  DESVINCULAR_PERFIL: 'DESVINCULAR_PERFIL',
  MUDAR_STATUS: 'MUDAR_STATUS',
  // Estorno tem ação própria porque é a correção de uma contagem: quem
  // procura "o que foi desfeito nesta auditoria" precisa de um filtro, não
  // de uma varredura em todos os ATUALIZAR da trilha (RN-13).
  ESTORNAR: 'ESTORNAR',
  APROVAR: 'APROVAR',
  REABRIR: 'REABRIR',
  EXPORTAR: 'EXPORTAR',
  // Leitura de um relatório gerencial dirigido a um registro específico
  // (histórico de conformidade de uma loja). É a única AÇÃO DE LEITURA da
  // trilha: num sistema de auditoria, quem consultou o desempenho de qual
  // loja é informação de negócio — mas só vale para relatório dirigido a um
  // registro, nunca para navegação comum, que inundaria uma tabela que
  // nunca expira.
  CONSULTAR: 'CONSULTAR',
  ACESSO_NEGADO: 'ACESSO_NEGADO',
});

/** Rótulo de cada ação, na voz de quem lê a trilha ("João Silva editou…"). */
export const ROTULO_ACAO_LOG = Object.freeze({
  [ACAO_LOG.LOGIN]: 'Entrou',
  [ACAO_LOG.LOGIN_FALHA]: 'Falha de login',
  [ACAO_LOG.LOGOUT]: 'Saiu',
  [ACAO_LOG.CRIAR]: 'Criou',
  [ACAO_LOG.ATUALIZAR]: 'Editou',
  [ACAO_LOG.EXCLUIR]: 'Excluiu',
  [ACAO_LOG.TROCAR_SENHA]: 'Trocou a senha',
  [ACAO_LOG.RESETAR_SENHA]: 'Redefiniu a senha',
  [ACAO_LOG.VINCULAR_PERFIL]: 'Vinculou perfil',
  [ACAO_LOG.DESVINCULAR_PERFIL]: 'Removeu perfil',
  [ACAO_LOG.MUDAR_STATUS]: 'Mudou o status',
  [ACAO_LOG.ESTORNAR]: 'Estornou',
  [ACAO_LOG.APROVAR]: 'Aprovou',
  [ACAO_LOG.REABRIR]: 'Reabriu',
  [ACAO_LOG.EXPORTAR]: 'Exportou',
  [ACAO_LOG.CONSULTAR]: 'Consultou',
  [ACAO_LOG.ACESSO_NEGADO]: 'Acesso negado',
});

/**
 * Ações que MODIFICAM dado de negócio.
 *
 * Separa o indicador "alterações" do volume bruto de eventos: numa trilha
 * saudável a maior parte das linhas é LOGIN/LOGOUT, e contar tudo junto
 * esconderia justamente o que o administrador abriu a tela para procurar.
 */
export const ACOES_ALTERACAO = Object.freeze([
  ACAO_LOG.CRIAR,
  ACAO_LOG.ATUALIZAR,
  ACAO_LOG.EXCLUIR,
  ACAO_LOG.MUDAR_STATUS,
  ACAO_LOG.VINCULAR_PERFIL,
  ACAO_LOG.DESVINCULAR_PERFIL,
  ACAO_LOG.ESTORNAR,
  ACAO_LOG.APROVAR,
  ACAO_LOG.REABRIR,
  ACAO_LOG.RESETAR_SENHA,
]);

// ---------------------------------------------------------------------------
// Módulos da trilha de auditoria
// ---------------------------------------------------------------------------
/**
 * `audit_logs.entidade` guarda o NOME DA TABELA — granularidade certa para
 * quem investiga um registro específico, granularidade errada para o filtro
 * de uma tela: ninguém procura por "auditoria_itens_resultado", procura por
 * "Divergências". Este mapa é a tradução, e vive aqui (não no frontend)
 * porque o filtro por módulo é resolvido no WHERE, não no cliente.
 *
 * Entidade não mapeada cai em `outros`. É de propósito: uma tabela nova
 * criada por uma fase futura não pode sumir da trilha por esquecimento
 * neste arquivo — no pior caso ela aparece sem módulo próprio.
 */
export const MODULO_LOG = Object.freeze({
  USUARIOS: 'usuarios',
  LOJAS: 'lojas',
  PRODUTOS: 'produtos',
  AUDITORIAS: 'auditorias',
  ESTOQUE: 'estoque',
  CONTAGEM: 'contagem',
  DIVERGENCIAS: 'divergencias',
  RELATORIOS: 'relatorios',
  CONFIGURACOES: 'configuracoes',
  SEGURANCA: 'seguranca',
  OUTROS: 'outros',
});

export const MODULO_POR_ENTIDADE = Object.freeze({
  usuarios: MODULO_LOG.USUARIOS,
  usuarios_perfis: MODULO_LOG.USUARIOS,

  lojas: MODULO_LOG.LOJAS,
  regionais: MODULO_LOG.LOJAS,
  marcas: MODULO_LOG.LOJAS,

  produtos: MODULO_LOG.PRODUTOS,
  produtos_codigos_barras: MODULO_LOG.PRODUTOS,
  // Importação do CADASTRO de produtos. Fica em PRODUTOS, e não em ESTOQUE
  // como `auditoria_importacoes`: quem procura "de onde veio este SKU" está
  // olhando o catálogo, não o saldo de uma auditoria.
  produto_importacoes: MODULO_LOG.PRODUTOS,

  auditorias: MODULO_LOG.AUDITORIAS,
  auditoria_areas: MODULO_LOG.AUDITORIAS,
  auditoria_participantes: MODULO_LOG.AUDITORIAS,
  auditoria_aprovacoes: MODULO_LOG.AUDITORIAS,

  auditoria_importacoes: MODULO_LOG.ESTOQUE,
  auditoria_erp_sincronizacoes: MODULO_LOG.ESTOQUE,
  auditoria_snapshot_itens: MODULO_LOG.ESTOQUE,
  auditoria_movimentacoes: MODULO_LOG.ESTOQUE,

  auditoria_contagens: MODULO_LOG.CONTAGEM,
  auditoria_scans: MODULO_LOG.CONTAGEM,

  auditoria_itens_resultado: MODULO_LOG.DIVERGENCIAS,
  auditoria_justificativas: MODULO_LOG.DIVERGENCIAS,
  auditoria_evidencias: MODULO_LOG.DIVERGENCIAS,
  // Análise por IA acontece durante a contagem, não a tratativa — mesmo
  // módulo de auditoria_scans, não DIVERGENCIAS.
  auditoria_contagem_ia_analises: MODULO_LOG.CONTAGEM,

  relatorios: MODULO_LOG.RELATORIOS,

  configuracoes: MODULO_LOG.CONFIGURACOES,
  criticidades: MODULO_LOG.CONFIGURACOES,
  motivos_divergencia: MODULO_LOG.CONFIGURACOES,

  // Acesso negado (`authorize`) e reuso de refresh token (`authService`)
  // não são alteração de dado, são evento de segurança — e é por isso que
  // merecem um módulo só deles no filtro, em vez de diluir em "outros".
  rota: MODULO_LOG.SEGURANCA,
  refresh_tokens: MODULO_LOG.SEGURANCA,
});

/** Rótulo e entidades de cada módulo — alimenta o filtro da tela e o WHERE. */
export const MODULOS_LOG = Object.freeze(
  Object.entries({
    [MODULO_LOG.USUARIOS]: 'Usuários',
    [MODULO_LOG.LOJAS]: 'Lojas',
    [MODULO_LOG.PRODUTOS]: 'Produtos',
    [MODULO_LOG.AUDITORIAS]: 'Auditorias',
    [MODULO_LOG.ESTOQUE]: 'Estoque',
    [MODULO_LOG.CONTAGEM]: 'Contagem',
    [MODULO_LOG.DIVERGENCIAS]: 'Divergências',
    [MODULO_LOG.RELATORIOS]: 'Relatórios',
    [MODULO_LOG.CONFIGURACOES]: 'Configurações',
    [MODULO_LOG.SEGURANCA]: 'Segurança',
    [MODULO_LOG.OUTROS]: 'Outros',
  }).map(([codigo, rotulo]) => ({
    codigo,
    rotulo,
    entidades: Object.entries(MODULO_POR_ENTIDADE)
      .filter(([, modulo]) => modulo === codigo)
      .map(([entidade]) => entidade),
  })),
);

/**
 * Entidades do módulo. Vazio para `outros` — que não é uma lista, é o
 * complemento de todas as outras, e por isso o WHERE o trata com NOT IN.
 */
export function entidadesDoModulo(codigo) {
  return MODULOS_LOG.find((m) => m.codigo === codigo)?.entidades ?? [];
}

export function moduloDaEntidade(entidade) {
  return MODULO_POR_ENTIDADE[entidade] ?? MODULO_LOG.OUTROS;
}

/** Toda entidade com módulo próprio — o "resto" de `outros` sai daqui. */
export const ENTIDADES_MAPEADAS = Object.freeze(Object.keys(MODULO_POR_ENTIDADE));

export default {
  PERFIS,
  ESCOPO,
  PERM,
  PERMISSOES_POR_PERFIL,
  ACAO_LOG,
  ROTULO_ACAO_LOG,
  ACOES_ALTERACAO,
  MODULO_LOG,
  MODULOS_LOG,
  MODULO_POR_ENTIDADE,
  ENTIDADES_MAPEADAS,
  entidadesDoModulo,
  moduloDaEntidade,
};
