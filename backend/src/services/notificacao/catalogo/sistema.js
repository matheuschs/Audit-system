import {
  CATEGORIA, GRUPO, MODO, PRIORIDADE, administradores, usuarioDoContexto,
} from './comuns.js';

// ---------------------------------------------------------------------------
// SISTEMA
// ---------------------------------------------------------------------------

export const EVENTOS_SISTEMA = [
  {
    codigo: 'SISTEMA_INTEGRACAO_FALHOU',
    categoria: CATEGORIA.SISTEMA,
    grupo: GRUPO.SISTEMA,
    nome: 'Falha de integração',
    subgrupo: 'Falhas',
    descricaoDisparo: 'Disparado quando uma integração externa (ERP) falha.',
    prioridadePadrao: PRIORIDADE.IMPORTANTE,
    modo: MODO.SYNC,
    descricao: 'Uma integração externa (ERP) falhou.',
    destinatarios: [administradores()],
    titulo: (ctx) => `Falha na integração ${ctx.integracao?.nome ?? 'externa'}`,
    resumo: (ctx) => ctx.integracao?.mensagem ?? 'Falha ao comunicar com o sistema externo.',
    whatsapp: (ctx) =>
      `⚠️ Falha de integração\n${ctx.integracao?.nome ?? 'Sistema externo'} não respondeu.\n`
      + 'Verifique o sistema.',
    emailAssunto: (ctx) => `Falha na integração ${ctx.integracao?.nome ?? 'externa'}`,
    emailBlocos: (ctx) => ({
      intro: 'Uma integração com sistema externo falhou. A operação não foi concluída.',
      campos: [
        ['Integração', ctx.integracao?.nome ?? '—'],
        ['Operação', ctx.integracao?.operacao ?? '—'],
        ['Erro', ctx.integracao?.mensagem ?? '—'],
      ],
      proximosPassos: 'Verifique a disponibilidade do serviço externo e as credenciais configuradas.',
    }),
    entidade: (ctx) => ({ tipo: 'sistema', id: ctx.integracao?.referenciaId ?? null }),
    url: () => '/logs',
  },
  {
    codigo: 'SISTEMA_IMPORTACAO_FALHOU',
    categoria: CATEGORIA.SISTEMA,
    grupo: GRUPO.SISTEMA,
    nome: 'Falha técnica de importação',
    subgrupo: 'Falhas',
    descricaoDisparo: 'Disparado quando um arquivo de importação não pode nem ser lido '
      + '(formato inválido, arquivo corrompido).',
    prioridadePadrao: PRIORIDADE.IMPORTANTE,
    modo: MODO.SYNC,
    descricao: 'A leitura técnica de um arquivo de importação falhou.',
    destinatarios: [administradores(), usuarioDoContexto('autorId')],
    titulo: () => 'Falha ao processar arquivo de importação',
    resumo: (ctx) => ctx.falha?.mensagem ?? 'O arquivo não pôde ser lido.',
    whatsapp: (ctx) =>
      `⚠️ Falha na importação\nArquivo ${ctx.importacao?.arquivo ?? ''} não pôde ser lido.\n`
      + 'Verifique o sistema.',
    emailAssunto: () => 'Falha ao processar arquivo de importação',
    emailBlocos: (ctx) => ({
      intro: 'O arquivo enviado não pôde ser lido. Nenhum dado foi alterado.',
      campos: [
        ['Arquivo', ctx.importacao?.arquivo ?? '—'],
        ['Loja', ctx.loja?.nome ?? '—'],
        ['Erro', ctx.falha?.mensagem ?? '—'],
      ],
      proximosPassos: 'Confirme o formato do arquivo e tente novamente. Se persistir, '
        + 'acione o suporte técnico.',
    }),
    entidade: (ctx) => ({ tipo: 'importacao', id: ctx.importacao?.id ?? null }),
    url: (ctx) => (ctx.importacao?.id ? `/importacoes/${ctx.importacao.id}` : '/importacoes'),
  },
  {
    codigo: 'SISTEMA_ENVIO_FALHOU',
    categoria: CATEGORIA.SISTEMA,
    grupo: GRUPO.SISTEMA,
    nome: 'Falha de envio de notificação',
    subgrupo: 'Falhas',
    descricaoDisparo: 'Disparado quando um canal esgota as tentativas de entrega de uma '
      + 'notificação.',
    prioridadePadrao: PRIORIDADE.ATENCAO,
    modo: MODO.SYNC,
    descricao: 'Uma notificação não pôde ser entregue depois de todas as tentativas.',
    destinatarios: [administradores()],
    titulo: (ctx) => `Notificação não entregue (${ctx.envio?.canal ?? '—'})`,
    resumo: (ctx) =>
      `${ctx.envio?.tentativas ?? '?'} tentativa(s) sem sucesso: `
      + `${ctx.envio?.mensagem_erro ?? '—'}`,
    whatsapp: (ctx) =>
      `⚠️ Falha de envio\nUma notificação por ${ctx.envio?.canal} não pôde ser entregue.`,
    emailAssunto: (ctx) => `Falha ao entregar notificação por ${ctx.envio?.canal ?? '—'}`,
    emailBlocos: (ctx) => ({
      intro: 'Uma notificação esgotou as tentativas de entrega. O aviso continua '
        + 'disponível na central do destinatário.',
      campos: [
        ['Canal', ctx.envio?.canal ?? '—'],
        ['Destinatário', ctx.envio?.destinatario ?? '—'],
        ['Tentativas', String(ctx.envio?.tentativas ?? '—')],
        ['Último erro', ctx.envio?.mensagem_erro ?? '—'],
      ],
      proximosPassos: 'Verifique as credenciais do provedor e o cadastro do destinatário.',
    }),
    entidade: (ctx) => ({ tipo: 'notificacao_envio', id: ctx.envio?.id ?? null }),
    url: () => '/logs',
  },
  {
    codigo: 'SISTEMA_ERRO_CRITICO',
    categoria: CATEGORIA.SISTEMA,
    grupo: GRUPO.SISTEMA,
    nome: 'Erro crítico do sistema',
    subgrupo: 'Falhas',
    descricaoDisparo: 'Disparado por uma falha grave do sistema que exige intervenção '
      + 'imediata.',
    prioridadePadrao: PRIORIDADE.CRITICA,
    obrigatorio: true,
    modo: MODO.SYNC,
    descricao: 'Erro crítico do sistema que exige intervenção imediata.',
    destinatarios: [administradores()],
    titulo: (ctx) => `Erro crítico: ${ctx.erro?.operacao ?? 'sistema'}`,
    resumo: (ctx) => ctx.erro?.mensagem ?? 'Erro crítico não detalhado.',
    whatsapp: (ctx) =>
      `🚨 Erro crítico\n${ctx.erro?.operacao ?? 'Sistema'}: `
      + `${ctx.erro?.mensagem ?? 'falha grave'}\nIntervenção imediata necessária.`,
    emailAssunto: (ctx) => `[Crítico] Erro no sistema — ${ctx.erro?.operacao ?? 'geral'}`,
    emailBlocos: (ctx) => ({
      intro: 'Um erro crítico foi registrado e exige intervenção.',
      campos: [
        ['Operação', ctx.erro?.operacao ?? '—'],
        ['Mensagem', ctx.erro?.mensagem ?? '—'],
        ['Referência', ctx.erro?.referencia ?? '—'],
      ],
      proximosPassos: 'Consulte a trilha de auditoria para o contexto completo do erro.',
    }),
    entidade: (ctx) => ({ tipo: 'sistema', id: ctx.erro?.referenciaId ?? null }),
    url: () => '/logs',
  },
];
