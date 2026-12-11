import { CATEGORIA, GRUPO, MODO, PRIORIDADE, administradores } from './comuns.js';

// ---------------------------------------------------------------------------
// USUÁRIOS
//
// Todos vão para ADMIN, e nenhum vai para a pessoa afetada: quem foi
// desativado não recebe nada (não deve mais entrar no sistema), e quem teve
// perfil alterado descobre pela própria tela. O destinatário aqui é quem
// responde pelo controle de acesso.
// ---------------------------------------------------------------------------

export const EVENTOS_USUARIO = [
  {
    codigo: 'USUARIO_CRIADO',
    categoria: CATEGORIA.USUARIO,
    grupo: GRUPO.USUARIOS,
    nome: 'Usuário criado',
    subgrupo: 'Contas',
    descricaoDisparo: 'Disparado quando um novo usuário é cadastrado no sistema.',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.SYNC,
    descricao: 'Um novo usuário foi cadastrado no sistema.',
    destinatarios: [administradores()],
    titulo: (ctx) => `Novo usuário: ${ctx.usuario?.nome ?? '—'}`,
    resumo: (ctx) => `Criado por ${ctx.autor?.nome ?? '—'}.`,
    whatsapp: (ctx) => `👤 Novo usuário\n${ctx.usuario?.nome} foi cadastrado no sistema.`,
    emailAssunto: (ctx) => `Novo usuário cadastrado — ${ctx.usuario?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'Um novo usuário passou a ter acesso ao sistema.',
      campos: [
        ['Usuário', ctx.usuario?.nome ?? '—'],
        ['E-mail', ctx.usuario?.email ?? '—'],
        ['Criado por', ctx.autor?.nome ?? '—'],
      ],
      acao: { texto: 'Ver usuários', url: '/usuarios' },
    }),
    entidade: (ctx) => ({ tipo: 'usuario', id: ctx.usuario?.id }),
    url: () => '/usuarios',
  },
  {
    codigo: 'USUARIO_ATIVADO',
    categoria: CATEGORIA.USUARIO,
    grupo: GRUPO.USUARIOS,
    nome: 'Usuário reativado',
    subgrupo: 'Contas',
    descricaoDisparo: 'Disparado quando um usuário inativo volta a ter acesso.',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.SYNC,
    descricao: 'Um usuário inativo voltou a ter acesso.',
    destinatarios: [administradores()],
    titulo: (ctx) => `Usuário reativado: ${ctx.usuario?.nome ?? '—'}`,
    resumo: (ctx) => `Reativado por ${ctx.autor?.nome ?? '—'}.`,
    whatsapp: (ctx) => `👤 Usuário reativado\n${ctx.usuario?.nome} voltou a ter acesso.`,
    emailAssunto: (ctx) => `Usuário reativado — ${ctx.usuario?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'Um usuário que estava inativo voltou a ter acesso ao sistema.',
      campos: [
        ['Usuário', ctx.usuario?.nome ?? '—'],
        ['E-mail', ctx.usuario?.email ?? '—'],
        ['Reativado por', ctx.autor?.nome ?? '—'],
      ],
      acao: { texto: 'Ver usuários', url: '/usuarios' },
    }),
    entidade: (ctx) => ({ tipo: 'usuario', id: ctx.usuario?.id }),
    url: () => '/usuarios',
  },
  {
    codigo: 'USUARIO_DESATIVADO',
    categoria: CATEGORIA.USUARIO,
    grupo: GRUPO.USUARIOS,
    nome: 'Usuário desativado',
    subgrupo: 'Contas',
    descricaoDisparo: 'Disparado quando um usuário perde o acesso ao sistema.',
    prioridadePadrao: PRIORIDADE.ATENCAO,
    modo: MODO.SYNC,
    descricao: 'Um usuário perdeu o acesso ao sistema.',
    destinatarios: [administradores()],
    titulo: (ctx) => `Usuário desativado: ${ctx.usuario?.nome ?? '—'}`,
    resumo: (ctx) => `Desativado por ${ctx.autor?.nome ?? '—'}.`,
    whatsapp: (ctx) =>
      `👤 Usuário desativado\n${ctx.usuario?.nome} perdeu o acesso ao sistema.`,
    emailAssunto: (ctx) => `Usuário desativado — ${ctx.usuario?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'Um usuário foi desativado e suas sessões foram encerradas.',
      campos: [
        ['Usuário', ctx.usuario?.nome ?? '—'],
        ['E-mail', ctx.usuario?.email ?? '—'],
        ['Desativado por', ctx.autor?.nome ?? '—'],
      ],
      acao: { texto: 'Ver usuários', url: '/usuarios' },
    }),
    entidade: (ctx) => ({ tipo: 'usuario', id: ctx.usuario?.id }),
    url: () => '/usuarios',
  },
  {
    codigo: 'USUARIO_IMPORTACAO_CONCLUIDA',
    categoria: CATEGORIA.USUARIO,
    grupo: GRUPO.USUARIOS,
    nome: 'Usuários importados em massa',
    subgrupo: 'Contas',
    descricaoDisparo: 'Disparado quando uma importação em massa de usuários é confirmada.',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.SYNC,
    descricao: 'Uma planilha de usuários foi importada.',
    destinatarios: [administradores()],
    // Um evento agregado por importação, não um USUARIO_CRIADO por linha —
    // uma planilha de 300 pessoas não deve gerar 300 avisos idênticos para
    // cada Administrador (seção 51 do pedido de importação em massa).
    titulo: (ctx) => `Importação de usuários: ${ctx.importacao?.criados ?? 0} criados`,
    resumo: (ctx) =>
      `${ctx.autor?.nome ?? '—'} importou "${ctx.importacao?.arquivo ?? '—'}" `
      + `(${ctx.importacao?.criados ?? 0} usuários criados).`,
    whatsapp: (ctx) =>
      `👥 Importação de usuários\n${ctx.importacao?.criados ?? 0} usuários criados a partir de `
      + `"${ctx.importacao?.arquivo ?? '—'}", por ${ctx.autor?.nome ?? '—'}.`,
    emailAssunto: () => 'Importação em massa de usuários concluída',
    emailBlocos: (ctx) => ({
      intro: 'Uma importação em massa de usuários foi confirmada.',
      campos: [
        ['Arquivo', ctx.importacao?.arquivo ?? '—'],
        ['Usuários criados', String(ctx.importacao?.criados ?? 0)],
        ['Importado por', ctx.autor?.nome ?? '—'],
      ],
      acao: { texto: 'Ver usuários', url: '/usuarios' },
    }),
    entidade: (ctx) => ({ tipo: 'usuario_importacao', id: ctx.importacao?.id }),
    url: () => '/usuarios',
  },
  {
    codigo: 'USUARIO_PERFIL_ALTERADO',
    categoria: CATEGORIA.USUARIO,
    grupo: GRUPO.USUARIOS,
    nome: 'Permissões alteradas',
    subgrupo: 'Acesso',
    descricaoDisparo: 'Disparado quando um perfil é concedido ou removido de um usuário.',
    prioridadePadrao: PRIORIDADE.IMPORTANTE,
    modo: MODO.SYNC,
    descricao: 'As permissões de um usuário mudaram.',
    destinatarios: [administradores()],
    titulo: (ctx) => `Permissões alteradas: ${ctx.usuario?.nome ?? '—'}`,
    resumo: (ctx) =>
      `${ctx.vinculo?.acao === 'REMOVIDO' ? 'Removido' : 'Adicionado'} o perfil `
      + `${ctx.vinculo?.perfil ?? '—'}.`,
    whatsapp: (ctx) =>
      `🔐 Permissões alteradas\n${ctx.usuario?.nome}: perfil ${ctx.vinculo?.perfil} `
      + `${ctx.vinculo?.acao === 'REMOVIDO' ? 'removido' : 'concedido'}.`,
    emailAssunto: (ctx) => `Permissões alteradas — ${ctx.usuario?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'O controle de acesso de um usuário foi alterado.',
      campos: [
        ['Usuário', ctx.usuario?.nome ?? '—'],
        ['Perfil', ctx.vinculo?.perfil ?? '—'],
        ['Alteração', ctx.vinculo?.acao === 'REMOVIDO' ? 'Removido' : 'Concedido'],
        ['Escopo', ctx.vinculo?.escopo ?? 'GLOBAL'],
        ['Alterado por', ctx.autor?.nome ?? '—'],
      ],
      acao: { texto: 'Ver usuários', url: '/usuarios' },
    }),
    entidade: (ctx) => ({ tipo: 'usuario', id: ctx.usuario?.id }),
    url: () => '/usuarios',
  },
];
