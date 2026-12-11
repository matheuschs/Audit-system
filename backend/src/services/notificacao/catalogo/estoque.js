import {
  CATEGORIA, GRUPO, MODO, PRIORIDADE,
  agora, assuntoAuditoria, codLoja, camposAuditoria, dinheiro, entidadeAuditoria, linkAuditoria, numero,
  percentual, rotulo,
  diretoria, gestoresDaLoja, gestoresDeAuditoria, participantes, usuarioDoContexto,
} from './comuns.js';

// ---------------------------------------------------------------------------
// ESTOQUE
// ---------------------------------------------------------------------------

export const EVENTOS_ESTOQUE = [
  {
    codigo: 'ESTOQUE_IMPORTACAO_CONCLUIDA',
    categoria: CATEGORIA.ESTOQUE,
    grupo: GRUPO.ESTOQUE,
    nome: 'Importação concluída',
    subgrupo: 'Importação do saldo',
    descricaoDisparo: 'Disparado quando um arquivo de saldo de estoque é validado com sucesso.',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.SYNC,
    descricao: 'Um arquivo de saldo de estoque foi validado com sucesso.',
    destinatarios: [usuarioDoContexto('autorId')],
    titulo: (ctx) => `Importação concluída — ${ctx.loja?.nome ?? 'estoque'}`,
    resumo: (ctx) =>
      `${numero(ctx.importacao?.linhas_validas)} linha(s) válida(s) em `
      + `${ctx.importacao?.arquivo ?? 'arquivo'}.`,
    whatsapp: (ctx) =>
      `✅ Importação concluída\n${ctx.loja?.nome ?? 'Estoque'}: `
      + `${numero(ctx.importacao?.linhas_validas)} linha(s) prontas para aplicar.`,
    emailAssunto: (ctx) => `Importação de estoque concluída — ${ctx.loja?.nome ?? 'estoque'}`,
    emailBlocos: (ctx) => ({
      intro: 'O arquivo foi lido e validado. Nenhum erro impeditivo foi encontrado.',
      campos: [
        ['Arquivo', ctx.importacao?.arquivo ?? '—'],
        ['Loja', ctx.loja?.nome ?? '—'],
        ['Linhas válidas', numero(ctx.importacao?.linhas_validas)],
        ['Linhas com aviso', numero(ctx.importacao?.linhas_aviso)],
      ],
      acao: { texto: 'Abrir importação', url: `/importacoes/${ctx.importacao?.id}` },
      proximosPassos: 'Revise o resumo e aplique a importação para gerar o snapshot.',
    }),
    entidade: (ctx) => ({ tipo: 'importacao', id: ctx.importacao?.id }),
    url: (ctx) => `/importacoes/${ctx.importacao?.id}`,
  },
  {
    codigo: 'ESTOQUE_IMPORTACAO_REJEITADA',
    categoria: CATEGORIA.ESTOQUE,
    grupo: GRUPO.ESTOQUE,
    nome: 'Importação rejeitada',
    subgrupo: 'Importação do saldo',
    descricaoDisparo: 'Disparado quando um arquivo de saldo de estoque é rejeitado na validação.',
    prioridadePadrao: PRIORIDADE.IMPORTANTE,
    modo: MODO.SYNC,
    descricao: 'Um arquivo de saldo de estoque foi rejeitado na validação.',
    destinatarios: [usuarioDoContexto('autorId'), gestoresDeAuditoria()],
    titulo: (ctx) => `Importação rejeitada — ${ctx.loja?.nome ?? 'estoque'}`,
    resumo: (ctx) => `${numero(ctx.importacao?.total_erros)} erro(s) impediram a importação.`,
    whatsapp: (ctx) =>
      `⚠️ Erro na importação\n${ctx.loja?.nome ?? 'Estoque'}: `
      + `${numero(ctx.importacao?.total_erros)} erro(s) no arquivo.\nVerifique o sistema.`,
    emailAssunto: (ctx) => `Erro na importação de estoque — ${ctx.loja?.nome ?? 'estoque'}`,
    emailBlocos: (ctx) => ({
      intro: 'O arquivo foi lido, mas não passou na validação. Nada foi aplicado ao estoque.',
      campos: [
        ['Arquivo', ctx.importacao?.arquivo ?? '—'],
        ['Loja', ctx.loja?.nome ?? '—'],
        ['Linhas com erro', numero(ctx.importacao?.total_erros)],
        ['Linhas lidas', numero(ctx.importacao?.total_linhas)],
      ],
      acao: { texto: 'Ver erros da importação', url: `/importacoes/${ctx.importacao?.id}` },
      proximosPassos: 'Corrija as linhas apontadas e envie o arquivo novamente.',
    }),
    entidade: (ctx) => ({ tipo: 'importacao', id: ctx.importacao?.id }),
    url: (ctx) => `/importacoes/${ctx.importacao?.id}`,
  },
  {
    codigo: 'ESTOQUE_PRODUTOS_NAO_IDENTIFICADOS',
    categoria: CATEGORIA.ESTOQUE,
    grupo: GRUPO.ESTOQUE,
    nome: 'Produtos não identificados',
    subgrupo: 'Cadastro',
    descricaoDisparo: 'Disparado quando produtos ou códigos de barras do arquivo importado '
      + 'não são reconhecidos.',
    prioridadePadrao: PRIORIDADE.ATENCAO,
    modo: MODO.SYNC,
    descricao: 'Produtos ou códigos de barras do arquivo não foram reconhecidos.',
    destinatarios: [usuarioDoContexto('autorId'), gestoresDeAuditoria()],
    titulo: (ctx) => `${numero(ctx.importacao?.produtos_desconhecidos)} produto(s) não identificado(s)`,
    resumo: (ctx) =>
      `A importação de ${ctx.loja?.nome ?? 'estoque'} encontrou SKUs sem cadastro.`,
    whatsapp: (ctx) =>
      `⚠️ Produtos não identificados\n${ctx.loja?.nome ?? 'Estoque'}: `
      + `${numero(ctx.importacao?.produtos_desconhecidos)} SKU(s) sem cadastro.`,
    emailAssunto: (ctx) => `Produtos não identificados na importação — ${ctx.loja?.nome ?? 'estoque'}`,
    emailBlocos: (ctx) => ({
      intro: 'Alguns códigos do arquivo não correspondem a produtos cadastrados.',
      campos: [
        ['Arquivo', ctx.importacao?.arquivo ?? '—'],
        ['Loja', ctx.loja?.nome ?? '—'],
        ['Produtos não identificados', numero(ctx.importacao?.produtos_desconhecidos)],
      ],
      acao: { texto: 'Revisar importação', url: `/importacoes/${ctx.importacao?.id}` },
      proximosPassos: 'Cadastre os produtos ausentes ou confirme o tratamento configurado '
        + 'para SKU desconhecido.',
    }),
    entidade: (ctx) => ({ tipo: 'importacao', id: ctx.importacao?.id }),
    url: (ctx) => `/importacoes/${ctx.importacao?.id}`,
  },
  {
    codigo: 'ESTOQUE_DIVERGENCIA_RELEVANTE',
    categoria: CATEGORIA.ESTOQUE,
    grupo: GRUPO.DIVERGENCIAS,
    nome: 'Divergência relevante',
    subgrupo: 'Análise',
    descricaoDisparo: 'Disparado quando a auditoria apura divergências de estoque relevantes.',
    prioridadePadrao: PRIORIDADE.IMPORTANTE,
    modo: MODO.SYNC,
    descricao: 'A auditoria apurou divergências de estoque relevantes.',
    destinatarios: [participantes('GESTOR'), gestoresDaLoja()],
    titulo: (ctx) => `Divergência de estoque — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) =>
      `${numero(ctx.apuracao?.divergentes)} item(ns) divergente(s), `
      + `${percentual(ctx.apuracao?.indice_divergencia)} do total.`,
    whatsapp: (ctx) =>
      `⚠️ Divergência de estoque\n${ctx.loja?.nome} apresentou divergência de `
      + `${percentual(ctx.apuracao?.indice_divergencia)} na auditoria da loja ${codLoja(ctx)}.\n`
      + 'Verifique o sistema para mais detalhes.',
    emailAssunto: (ctx) => `Divergência de estoque identificada — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'Foi identificada uma divergência relevante durante a auditoria.',
      campos: [
        ...camposAuditoria(ctx),
        ['Auditor responsável', ctx.autor?.nome ?? '—'],
        ['Produtos analisados', numero(ctx.apuracao?.total)],
        ['Produtos com divergência', numero(ctx.apuracao?.divergentes)],
        ['Índice de divergência', percentual(ctx.apuracao?.indice_divergencia)],
        ['Impacto financeiro', dinheiro(ctx.apuracao?.valor_divergencia)],
      ],
      acao: { texto: 'Ver produtos divergentes', url: linkAuditoria(ctx, '/divergencias') },
      proximosPassos: 'Acesse a auditoria para visualizar os produtos divergentes e os '
        + 'detalhes da contagem.',
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/divergencias'),
  },
  {
    codigo: 'ESTOQUE_DIVERGENCIA_CRITICA',
    categoria: CATEGORIA.ESTOQUE,
    grupo: GRUPO.DIVERGENCIAS,
    nome: 'Divergência crítica',
    subgrupo: 'Alertas críticos',
    descricaoDisparo: 'Disparado quando um ou mais produtos ficam na faixa de criticidade '
      + 'mais alta.',
    prioridadePadrao: PRIORIDADE.CRITICA,
    obrigatorio: true,
    modo: MODO.SYNC,
    descricao: 'Um ou mais produtos ficaram na faixa de criticidade CRÍTICA.',
    destinatarios: [participantes('GESTOR'), gestoresDaLoja(), diretoria()],
    titulo: (ctx) => `Divergência crítica — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) =>
      `${numero(ctx.criticos?.itens)} item(ns) em faixa crítica, `
      + `${dinheiro(ctx.criticos?.valor)} de impacto.`,
    whatsapp: (ctx) =>
      `🚨 Divergência crítica\n${ctx.loja?.nome} — auditoria da loja ${codLoja(ctx)}\n`
      + `${numero(ctx.criticos?.itens)} item(ns) crítico(s), `
      + `${dinheiro(ctx.criticos?.valor)}.`,
    emailAssunto: (ctx) => assuntoAuditoria('Atenção: divergência crítica identificada', ctx),
    emailBlocos: (ctx) => {
      // Quem não pode ver divergência (contagem cega) recebe só o aviso e a
      // lista de produtos, sem quantidade, valor ou índice — `detalhe` dos
      // exemplos traz "esperado X, contado Y" e por isso é descartado aqui.
      const exemplos = (ctx.criticos?.exemplos ?? [])
        .map((e) => (ctx.restrito ? { descricao: e.descricao } : e));
      return {
        intro: 'Divergências classificadas como críticas foram identificadas na auditoria '
          + `${codLoja(ctx)}.`,
        campos: [
          ['Loja', ctx.loja?.nome],
          ['Criticidade', 'Crítica'],
          ['Identificadas em', agora()],
          ...(ctx.restrito ? [] : [
            ['Itens críticos', ctx.criticos ? numero(ctx.criticos.itens) : null],
            ['Impacto dos itens críticos', ctx.criticos ? dinheiro(ctx.criticos.valor) : null],
          ]),
        ],
        itens: exemplos,
        proximosPassos: 'A situação requer acompanhamento. Consulte o sistema para verificar as '
          + 'evidências, responsáveis e tratativas relacionadas.',
        acao: { texto: 'Analisar divergência', url: linkAuditoria(ctx, '/divergencias') },
      };
    },
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/divergencias'),
  },
  {
    codigo: 'ESTOQUE_INDICE_DIVERGENCIA_ALTO',
    categoria: CATEGORIA.ESTOQUE,
    grupo: GRUPO.DIVERGENCIAS,
    nome: 'Índice de divergência alto',
    subgrupo: 'Alertas críticos',
    descricaoDisparo: 'Disparado quando o índice de divergência da auditoria passa do limite '
      + 'configurado.',
    prioridadePadrao: PRIORIDADE.CRITICA,
    obrigatorio: true,
    modo: MODO.SYNC,
    descricao: 'O índice de divergência da auditoria passou do limite configurado.',
    destinatarios: [participantes('GESTOR'), gestoresDaLoja(), diretoria(), gestoresDeAuditoria()],
    titulo: (ctx) => `Índice de divergência alto — ${ctx.loja?.nome}`,
    resumo: (ctx) =>
      `${percentual(ctx.apuracao?.indice_divergencia)} contra limite de `
      + `${percentual(ctx.limite)}.`,
    whatsapp: (ctx) =>
      `🚨 Índice de divergência alto\n${ctx.loja?.nome} — auditoria da loja ${codLoja(ctx)}\n`
      + `${percentual(ctx.apuracao?.indice_divergencia)} (limite: ${percentual(ctx.limite)}).`,
    emailAssunto: (ctx) => `[Crítico] Divergência ${percentual(ctx.apuracao?.indice_divergencia)} `
      + `(limite ${percentual(ctx.limite)}) — ${ctx.loja?.nome} — auditoria da loja ${codLoja(ctx)}`,
    emailBlocos: (ctx) => ({
      intro: 'O índice de divergência apurado ultrapassou o limite configurado para a rede.',
      resumo: [
        ['Loja', `${codLoja(ctx)} — ${ctx.loja?.nome ?? ''}`],
        [`Índice (limite ${percentual(ctx.limite)})`, percentual(ctx.apuracao?.indice_divergencia)],
      ],
      campos: [
        ...camposAuditoria(ctx),
        ['Índice apurado', percentual(ctx.apuracao?.indice_divergencia)],
        ['Limite configurado', percentual(ctx.limite)],
        ['Produtos analisados', numero(ctx.apuracao?.total)],
        ['Produtos com divergência', numero(ctx.apuracao?.divergentes)],
        ['Impacto financeiro', dinheiro(ctx.apuracao?.valor_divergencia)],
      ],
      acao: { texto: 'Analisar auditoria', url: linkAuditoria(ctx, '/divergencias') },
      proximosPassos: 'Avalie a necessidade de recontagem e de tratativa das divergências na loja.',
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/divergencias'),
  },
];
