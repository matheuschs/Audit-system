import {
  CATEGORIA, GRUPO, MODO, PRIORIDADE,
  agora, assuntoAuditoria, codLoja, camposAuditoria, dataBR, dataHoraBR, diasDeAtraso, dinheiro,
  acuracidadeUnidades, entidadeAuditoria, horaBR, linkAuditoria, numero, papelBR, percentual, rotulo,
  statusAuditoriaBR, tipoAuditoriaBR,
  administradores, diretoria, gestoresDaLoja, gestoresDeAuditoria, participantes, usuarioDoContexto,
} from './comuns.js';
import { blocosRelatorioFinal } from './relatorioFinal.js';
import { CHAVES } from '../../../config/parametros.js';

// ---------------------------------------------------------------------------
// AUDITORIAS — ciclo de vida
// ---------------------------------------------------------------------------

export const EVENTOS_AUDITORIA = [
  {
    codigo: 'AUDITORIA_CRIADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.AUDITORIAS,
    nome: 'Auditoria criada',
    subgrupo: 'Ciclo da auditoria',
    descricaoDisparo: 'Disparado quando uma nova auditoria é cadastrada no sistema.',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.SYNC,
    descricao: 'Uma nova auditoria foi cadastrada no sistema.',
    destinatarios: [participantes('GESTOR'), gestoresDaLoja()],
    titulo: (ctx) => `Nova auditoria ${rotulo(ctx)}`,
    resumo: (ctx) =>
      `Auditoria criada para ${ctx.loja?.nome ?? 'a loja'}, prevista para `
      + `${dataBR(ctx.auditoria?.data_prevista)}.`,
    whatsapp: (ctx) =>
      `🔔 Nova auditoria\nAuditoria da loja ${codLoja(ctx)}\n`
      + `Loja: ${ctx.loja?.nome}\nData: ${dataBR(ctx.auditoria?.data_prevista)}\nStatus: Rascunho`,
    emailAssunto: (ctx) => `Nova auditoria criada — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'Uma nova auditoria foi criada e já aparece na sua lista de trabalho.',
      campos: camposAuditoria(ctx),
      acao: { texto: 'Abrir auditoria', url: linkAuditoria(ctx) },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx),
  },
  {
    codigo: 'AUDITORIA_AGENDADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.AUDITORIAS,
    nome: 'Auditoria agendada',
    subgrupo: 'Ciclo da auditoria',
    descricaoDisparo: 'Disparado quando a auditoria sai de rascunho e ganha data confirmada.',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.SYNC,
    descricao: 'A auditoria saiu de rascunho e ganhou data confirmada.',
    // Admin entra como destinatário (02/12/2026): as regras da tela só liberam CANAIS para
    // quem o catálogo já lista; sem isto, "Admin recebe e-mail" não tinha efeito.
    destinatarios: [participantes('GESTOR', 'AUDITOR'), gestoresDaLoja(), administradores()],
    titulo: (ctx) => `Auditoria ${rotulo(ctx)} agendada`,
    resumo: (ctx) => `Agendada para ${dataBR(ctx.auditoria?.data_prevista)}.`,
    whatsapp: (ctx) =>
      `📅 Auditoria agendada\nAuditoria da loja ${codLoja(ctx)}\n`
      + `Loja: ${ctx.loja?.nome}\nData: ${dataBR(ctx.auditoria?.data_prevista)}`,
    emailAssunto: (ctx) => `Auditoria da loja ${codLoja(ctx)} agendada — ${ctx.loja?.nome ?? ''}`
      + (ctx.auditoria?.data_prevista ? ` — ${dataBR(ctx.auditoria.data_prevista)}` : ''),
    emailBlocos: (ctx) => ({
      intro: 'A auditoria foi agendada. A equipe já pode se organizar para a contagem.',
      resumo: [
        ['Loja', `${codLoja(ctx)} — ${ctx.loja?.nome ?? ''}`],
        ['Data prevista', dataBR(ctx.auditoria?.data_prevista)],
      ],
      campos: camposAuditoria(ctx),
      acao: { texto: 'Abrir auditoria', url: linkAuditoria(ctx) },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx),
  },
  {
    codigo: 'AUDITORIA_REAGENDADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.AUDITORIAS,
    nome: 'Auditoria reagendada',
    subgrupo: 'Ciclo da auditoria',
    descricaoDisparo: 'Disparado quando a data ou o horário previsto de uma auditoria já '
      + 'agendada mudam.',
    prioridadePadrao: PRIORIDADE.ATENCAO,
    modo: MODO.SYNC,
    descricao: 'A data ou o horário previsto da auditoria mudaram.',
    destinatarios: [participantes('GESTOR', 'AUDITOR'), gestoresDaLoja()],
    titulo: (ctx) => `Auditoria ${rotulo(ctx)} reagendada`,
    resumo: (ctx) =>
      `Nova data prevista: ${dataBR(ctx.auditoria?.data_prevista)} `
      + `(era ${dataBR(ctx.dataAnterior)}).`,
    whatsapp: (ctx) =>
      `📅 Auditoria reagendada\nAuditoria da loja ${codLoja(ctx)}\n`
      + `Loja: ${ctx.loja?.nome}\nNova data: ${dataBR(ctx.auditoria?.data_prevista)} `
      + `(era ${dataBR(ctx.dataAnterior)})`,
    emailAssunto: (ctx) => `Auditoria reagendada — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'A data prevista desta auditoria foi alterada.',
      campos: [
        ...camposAuditoria(ctx),
        ['Data anterior', dataBR(ctx.dataAnterior)],
      ],
      acao: { texto: 'Abrir auditoria', url: linkAuditoria(ctx) },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx),
  },
  {
    codigo: 'AUDITORIA_PARTICIPANTE_ADICIONADO',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.AUDITORIAS,
    nome: 'Participante adicionado',
    subgrupo: 'Equipe',
    descricaoDisparo: 'Disparado quando alguém é atribuído a uma auditoria.',
    prioridadePadrao: PRIORIDADE.IMPORTANTE,
    modo: MODO.SYNC,
    descricao: 'Você foi atribuído a uma auditoria.',
    // Só quem foi atribuído: avisar a equipe inteira a cada troca de escala
    // transformaria o canal em ruído, e é justamente o que o pedido chama de
    // spam. Quem coordena vê a mudança na própria tela da auditoria.
    destinatarios: [usuarioDoContexto('participanteUsuarioId')],
    relacoes: { participanteUsuarioId: 'Usuário atribuído' },
    titulo: (ctx) => `Você foi atribuído à auditoria ${rotulo(ctx)}`,
    resumo: (ctx) =>
      `Papel: ${ctx.participante?.papel ?? 'AUDITOR'}. `
      + `Prevista para ${dataBR(ctx.auditoria?.data_prevista)}.`,
    whatsapp: (ctx) =>
      `🔔 Nova auditoria atribuída\nAuditoria da loja ${codLoja(ctx)}\n`
      + `Loja: ${ctx.loja?.nome}\nAuditor: ${ctx.participante?.nome ?? '—'}\n`
      + `Data: ${dataBR(ctx.auditoria?.data_prevista)}\nStatus: ${ctx.auditoria?.status ?? '—'}`,
    emailAssunto: (ctx) => assuntoAuditoria('Nova auditoria atribuída a você', ctx),
    emailBlocos: (ctx) => ({
      intro: `Você foi definido como participante da auditoria da loja ${codLoja(ctx)}.`,
      campos: [
        ['Loja', ctx.loja?.nome],
        ['Tipo de auditoria', tipoAuditoriaBR(ctx.auditoria?.tipo)],
        ['Data planejada', dataBR(ctx.auditoria?.data_prevista)],
        ['Horário', horaBR(ctx.auditoria?.hora_inicio_prevista)],
        ['Sua função', papelBR(ctx.participante?.papel ?? 'AUDITOR')],
        ['Responsável', ctx.auditoria?.responsavel],
      ],
      proximosPassos: 'Consulte o planejamento, seu escopo de atuação e as informações '
        + 'necessárias para a execução.',
      acao: { texto: 'Ver auditoria', url: linkAuditoria(ctx) },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx),
  },
  {
    codigo: 'AUDITORIA_PARTICIPANTE_REMOVIDO',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.AUDITORIAS,
    nome: 'Participante removido',
    subgrupo: 'Equipe',
    descricaoDisparo: 'Disparado quando alguém deixa de participar de uma auditoria.',
    prioridadePadrao: PRIORIDADE.ATENCAO,
    modo: MODO.SYNC,
    descricao: 'Você deixou de participar de uma auditoria.',
    destinatarios: [usuarioDoContexto('participanteUsuarioId')],
    relacoes: { participanteUsuarioId: 'Usuário removido' },
    titulo: (ctx) => `Você saiu da auditoria ${rotulo(ctx)}`,
    resumo: () => 'A auditoria foi reatribuída e não está mais na sua lista.',
    whatsapp: (ctx) =>
      `ℹ️ Auditoria reatribuída\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome}) `
      + 'não está mais sob sua responsabilidade.',
    emailAssunto: (ctx) => `Auditoria reatribuída — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'Sua participação nesta auditoria foi encerrada. Nenhuma ação é necessária.',
      campos: camposAuditoria(ctx),
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx),
  },
  {
    codigo: 'AUDITORIA_INICIADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.CONTAGEM,
    nome: 'Contagem iniciada',
    subgrupo: 'Andamento',
    descricaoDisparo: 'Disparado quando a contagem da auditoria começa e o estoque teórico '
      + 'é congelado.',
    prioridadePadrao: PRIORIDADE.ATENCAO,
    modo: MODO.SYNC,
    descricao: 'A contagem da auditoria começou.',
    destinatarios: [participantes('GESTOR'), gestoresDaLoja()],
    titulo: (ctx) => `Contagem iniciada — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) => `A equipe começou a contagem em ${ctx.loja?.nome ?? 'loja'}.`,
    whatsapp: (ctx) =>
      `▶️ Contagem iniciada\nAuditoria da loja ${codLoja(ctx)}\nLoja: ${ctx.loja?.nome}`,
    emailAssunto: (ctx) => `Contagem iniciada — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'A contagem foi iniciada e o estoque teórico ficou congelado neste momento.',
      campos: camposAuditoria(ctx),
      acao: { texto: 'Acompanhar contagem', url: linkAuditoria(ctx, '/contagem') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/contagem'),
  },
  {
    codigo: 'AUDITORIA_CONTAGEM_PAUSADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.CONTAGEM,
    nome: 'Contagem pausada',
    subgrupo: 'Andamento',
    descricaoDisparo: 'Disparado quando a contagem em andamento é pausada.',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.SYNC,
    descricao: 'A contagem em andamento foi pausada.',
    destinatarios: [participantes('GESTOR')],
    titulo: (ctx) => `Contagem pausada — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) => `Pausada por ${ctx.autor?.nome ?? '—'}.`,
    whatsapp: (ctx) =>
      `⏸️ Contagem pausada\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})`,
    emailAssunto: (ctx) => `Contagem pausada — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'A contagem desta auditoria foi pausada.',
      campos: [...camposAuditoria(ctx), ['Pausada por', ctx.autor?.nome ?? '—']],
      acao: { texto: 'Acompanhar contagem', url: linkAuditoria(ctx, '/contagem') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/contagem'),
  },
  {
    codigo: 'AUDITORIA_CONTAGEM_RETOMADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.CONTAGEM,
    nome: 'Contagem retomada',
    subgrupo: 'Andamento',
    descricaoDisparo: 'Disparado quando uma contagem pausada volta a ser trabalhada.',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.SYNC,
    descricao: 'A contagem pausada foi retomada.',
    destinatarios: [participantes('GESTOR')],
    titulo: (ctx) => `Contagem retomada — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) => `Retomada por ${ctx.autor?.nome ?? '—'}.`,
    whatsapp: (ctx) =>
      `▶️ Contagem retomada\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})`,
    emailAssunto: (ctx) => `Contagem retomada — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'A contagem desta auditoria voltou a ser trabalhada.',
      campos: [...camposAuditoria(ctx), ['Retomada por', ctx.autor?.nome ?? '—']],
      acao: { texto: 'Acompanhar contagem', url: linkAuditoria(ctx, '/contagem') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/contagem'),
  },
  {
    codigo: 'AUDITORIA_CONTAGEM_FINALIZADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.CONTAGEM,
    nome: 'Contagem finalizada',
    subgrupo: 'Fim da contagem',
    descricaoDisparo: 'Disparado quando a contagem é encerrada e o resultado apurado fica '
      + 'disponível.',
    prioridadePadrao: PRIORIDADE.ATENCAO,
    modo: MODO.SYNC,
    descricao: 'A contagem foi encerrada e o resultado está disponível.',
    destinatarios: [participantes('GESTOR'), gestoresDaLoja()],
    titulo: (ctx) => `Resultado disponível — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) =>
      `${numero(ctx.apuracao?.divergentes)} item(ns) divergente(s) de `
      + `${numero(ctx.apuracao?.total)} analisado(s).`,
    whatsapp: (ctx) =>
      `✅ Contagem concluída\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + `Divergência: ${percentual(ctx.apuracao?.indice_divergencia)}`,
    emailAssunto: (ctx) => `Resultado da auditoria disponível — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'A contagem foi encerrada e o resultado já pode ser analisado.',
      campos: [
        ...camposAuditoria(ctx),
        ['Produtos analisados', numero(ctx.apuracao?.total)],
        ['Produtos com divergência', numero(ctx.apuracao?.divergentes)],
        ['Índice de divergência', percentual(ctx.apuracao?.indice_divergencia)],
        ['Impacto financeiro', dinheiro(ctx.apuracao?.valor_divergencia)],
      ],
      acao: { texto: 'Ver divergências', url: linkAuditoria(ctx, '/divergencias') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/divergencias'),
  },
  {
    codigo: 'AUDITORIA_CONTAGEM_REABERTA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.CONTAGEM,
    nome: 'Contagem reaberta',
    subgrupo: 'Fim da contagem',
    descricaoDisparo: 'Disparado quando uma contagem já encerrada é reaberta para correção.',
    prioridadePadrao: PRIORIDADE.ATENCAO,
    modo: MODO.SYNC,
    descricao: 'Uma contagem já encerrada foi reaberta.',
    destinatarios: [participantes('GESTOR'), gestoresDeAuditoria()],
    titulo: (ctx) => `Contagem reaberta — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) => `Motivo: ${ctx.motivo ?? '—'}`,
    whatsapp: (ctx) =>
      `⚠️ Contagem reaberta\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + 'O resultado anterior será recalculado.',
    emailAssunto: (ctx) => `Contagem reaberta — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'Uma contagem encerrada foi reaberta. O resultado anterior deixa de valer.',
      campos: [...camposAuditoria(ctx), ['Motivo informado', ctx.motivo ?? '—']],
      acao: { texto: 'Abrir auditoria', url: linkAuditoria(ctx) },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx),
  },
  {
    codigo: 'AUDITORIA_RECONTAGEM_GERADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.CONTAGEM,
    nome: 'Recontagem gerada',
    subgrupo: 'Fim da contagem',
    descricaoDisparo: 'Disparado quando uma nova contagem é aberta para conferir itens '
      + 'divergentes.',
    prioridadePadrao: PRIORIDADE.ATENCAO,
    modo: MODO.SYNC,
    descricao: 'Uma recontagem foi gerada para conferir as divergências.',
    destinatarios: [participantes('GESTOR', 'AUDITOR')],
    titulo: (ctx) => `Recontagem gerada — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) =>
      `${numero(ctx.recontagem?.itens)} item(ns) para recontar `
      + `(contagem nº ${ctx.recontagem?.numero ?? '—'}).`,
    whatsapp: (ctx) =>
      `🔁 Recontagem gerada\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + `${numero(ctx.recontagem?.itens)} item(ns) para recontar.`,
    // Contagem cega: o e-mail diz QUE há recontagem e onde, nunca o que foi
    // contado antes, o saldo esperado ou a divergência que motivou a rodada.
    emailAssunto: (ctx) => assuntoAuditoria('Recontagem solicitada', ctx),
    emailBlocos: (ctx) => ({
      intro: `Uma nova rodada de contagem foi solicitada para a auditoria da loja ${codLoja(ctx)}.`,
      campos: [
        ['Loja', ctx.loja?.nome],
        ['Setor', ctx.setor?.nome],
        ['Rodada', ctx.recontagem?.numero ? `${ctx.recontagem.numero}ª contagem` : null],
        ['Solicitada por', ctx.autor?.nome],
        ['Data/Hora', agora()],
      ],
      proximosPassos: 'Consulte o escopo da nova contagem e inicie a atividade.',
      acao: { texto: 'Iniciar recontagem', url: linkAuditoria(ctx, '/contagem') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/contagem'),
  },
  {
    codigo: 'AUDITORIA_SETOR_INICIADO',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.SETORES,
    nome: 'Setor iniciado',
    subgrupo: 'Setores',
    descricaoDisparo: 'Disparado quando um auditor inicia a contagem de um setor/área.',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.SYNC,
    descricao: 'Um setor da auditoria entrou em contagem.',
    destinatarios: [participantes('GESTOR')],
    titulo: (ctx) => `Setor ${ctx.setor?.nome ?? '—'} iniciado — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) => `Iniciado por ${ctx.autor?.nome ?? '—'}.`,
    whatsapp: (ctx) =>
      `▶️ Setor iniciado\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + `Setor: ${ctx.setor?.nome ?? '—'}`,
    emailAssunto: (ctx) => `Setor iniciado — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'Um setor desta auditoria entrou em contagem.',
      campos: [...camposAuditoria(ctx), ['Setor', ctx.setor?.nome ?? '—']],
      acao: { texto: 'Acompanhar contagem', url: linkAuditoria(ctx, '/contagem') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/contagem'),
  },
  {
    codigo: 'AUDITORIA_CODIGO_NAO_IDENTIFICADO',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.SETORES,
    nome: 'Produto sem SKU bipado',
    subgrupo: 'Produtos',
    descricaoDisparo: 'Disparado quando o auditor bipa um código sem cadastro na loja e envia a '
      + 'foto do produto (uma vez por código em cada auditoria).',
    prioridadePadrao: PRIORIDADE.IMPORTANTE,
    modo: MODO.SYNC,
    descricao: 'Um produto sem SKU cadastrado foi bipado e fotografado na contagem.',
    destinatarios: [participantes('GESTOR')],
    // RN-07: só o código lido e a foto — nada de saldo nem divergência.
    titulo: (ctx) => `Produto sem SKU bipado — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) =>
      `${ctx.autor?.nome ?? 'O auditor'} bipou o código ${ctx.leitura?.codigo ?? '—'}, que não está `
      + 'no cadastro da loja, e enviou a foto. Vincule, cadastre o SKU ou descarte.',
    whatsapp: (ctx) =>
      `📷 Produto sem SKU\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + `Código: ${ctx.leitura?.codigo ?? '—'}\nAuditor: ${ctx.autor?.nome ?? '—'}`,
    emailAssunto: (ctx) => `Produto sem SKU bipado — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'Um código sem cadastro na loja foi bipado na contagem. A foto do produto está na '
        + 'tela de pendências para você analisar.',
      campos: [
        ...camposAuditoria(ctx),
        ['Código lido', ctx.leitura?.codigo ?? '—'],
        ['Auditor', ctx.autor?.nome ?? '—'],
        ...(ctx.leitura?.observacao ? [['Observação', ctx.leitura.observacao]] : []),
      ],
      acao: { texto: 'Analisar pendência', url: linkAuditoria(ctx, '/contagem/pendencias') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/contagem/pendencias'),
  },
  {
    codigo: 'AUDITORIA_SETOR_CONCLUIDO',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.SETORES,
    nome: 'Setor concluído',
    subgrupo: 'Setores',
    descricaoDisparo: 'Disparado quando um setor/área da auditoria é concluído.',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.SYNC,
    descricao: 'Um setor da auditoria foi concluído.',
    destinatarios: [participantes('GESTOR')],
    // RN-07 (contagem cega): nenhum número de divergência aqui — só "concluído".
    // O AUDITOR nunca é destinatário-padrão deste evento por decisão de produto
    // (é aviso de coordenação), mas mesmo que uma regra do admin o inclua, o
    // texto abaixo já não tem o que a contagem cega proibiria mostrar.
    titulo: (ctx) => `Setor ${ctx.setor?.nome ?? '—'} concluído — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) => `Concluído por ${ctx.autor?.nome ?? '—'}.`,
    whatsapp: (ctx) =>
      `✅ Setor concluído\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + `Setor: ${ctx.setor?.nome ?? '—'}`,
    emailAssunto: (ctx) => `Setor concluído — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'Um setor desta auditoria foi concluído.',
      campos: [...camposAuditoria(ctx), ['Setor', ctx.setor?.nome ?? '—']],
      acao: { texto: 'Acompanhar contagem', url: linkAuditoria(ctx, '/contagem') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/contagem'),
  },
  {
    codigo: 'AUDITORIA_SETORES_CONCLUIDOS',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.SETORES,
    nome: 'Todos os setores concluídos',
    subgrupo: 'Setores',
    descricaoDisparo: 'Disparado quando o último setor/área pendente da auditoria é concluído.',
    prioridadePadrao: PRIORIDADE.ATENCAO,
    modo: MODO.SYNC,
    descricao: 'Todos os setores da auditoria foram concluídos.',
    destinatarios: [participantes('GESTOR')],
    titulo: (ctx) => `Todos os setores concluídos — auditoria ${rotulo(ctx)}`,
    resumo: () => 'A contagem está pronta para ser encerrada.',
    whatsapp: (ctx) =>
      `✅ Todos os setores concluídos\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + 'A contagem está pronta para ser encerrada.',
    emailAssunto: (ctx) => `Todos os setores concluídos — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'O último setor pendente desta auditoria foi concluído.',
      campos: camposAuditoria(ctx),
      acao: { texto: 'Encerrar contagem', url: linkAuditoria(ctx, '/contagem') },
      proximosPassos: 'A contagem pode ser encerrada quando o gestor confirmar.',
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/contagem'),
  },
  {
    codigo: 'AUDITORIA_EM_ANALISE',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.DIVERGENCIAS,
    nome: 'Auditoria em análise',
    subgrupo: 'Análise',
    descricaoDisparo: 'Disparado quando a auditoria entra na etapa de análise das divergências.',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.SYNC,
    descricao: 'A auditoria entrou em análise das divergências.',
    destinatarios: [participantes('GESTOR')],
    titulo: (ctx) => `Auditoria ${rotulo(ctx)} em análise`,
    resumo: () => 'As divergências entraram na etapa de análise e tratativa.',
    whatsapp: (ctx) =>
      `🔎 Em análise\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})`,
    emailAssunto: (ctx) => `Auditoria em análise — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'A auditoria avançou para a análise das divergências.',
      campos: camposAuditoria(ctx),
      acao: { texto: 'Ver divergências', url: linkAuditoria(ctx, '/divergencias') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/divergencias'),
  },
  {
    codigo: 'AUDITORIA_JUSTIFICATIVA_SOLICITADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.JUSTIFICATIVAS,
    nome: 'Justificativa solicitada',
    descricaoDisparo: 'Disparado quando a auditoria passa a aguardar justificativa das '
      + 'divergências.',
    prioridadePadrao: PRIORIDADE.IMPORTANTE,
    modo: MODO.SYNC,
    descricao: 'A auditoria aguarda justificativa das divergências.',
    destinatarios: [gestoresDaLoja(), participantes('RESPONSAVEL_LOJA')],
    titulo: (ctx) => `Justificativa solicitada — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) =>
      `${numero(ctx.pendencias?.itens)} item(ns) aguardando explicação.`,
    whatsapp: (ctx) =>
      `📝 Justificativa solicitada\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + `${numero(ctx.pendencias?.itens)} item(ns) aguardando sua explicação.`,
    emailAssunto: (ctx) => assuntoAuditoria('Justificativa necessária', ctx),
    emailBlocos: (ctx) => ({
      intro: `Divergências da auditoria da loja ${codLoja(ctx)} necessitam de justificativa.`,
      campos: [
        ['Loja', ctx.loja?.nome],
        ['Itens pendentes', ctx.pendencias?.itens ? numero(ctx.pendencias.itens) : null],
        ['Solicitada por', ctx.autor?.nome],
        ['Data/Hora', agora()],
      ],
      proximosPassos: 'Informe o motivo da divergência, a quantidade coberta pela justificativa '
        + 'e anexe as evidências necessárias.',
      acao: { texto: 'Registrar justificativa', url: linkAuditoria(ctx, '/divergencias') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/divergencias'),
  },
  {
    codigo: 'AUDITORIA_JUSTIFICATIVA_REGISTRADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.JUSTIFICATIVAS,
    nome: 'Justificativa registrada',
    descricaoDisparo: 'Disparado quando uma justificativa de divergência de item é registrada.',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.SYNC,
    descricao: 'Uma justificativa de divergência foi registrada.',
    destinatarios: [participantes('GESTOR')],
    titulo: (ctx) => `Justificativa registrada — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) => `Registrada por ${ctx.autor?.nome ?? '—'} para ${ctx.item?.produto ?? 'um item'}.`,
    whatsapp: (ctx) =>
      `📝 Justificativa registrada\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})`,
    emailAssunto: (ctx) => assuntoAuditoria('Justificativa aguardando sua avaliação', ctx),
    emailBlocos: (ctx) => ({
      intro: 'Uma justificativa foi enviada e está aguardando avaliação.',
      campos: [
        ['Código da loja', codLoja(ctx)],
        ['Loja', ctx.loja?.nome],
        ['Produto', ctx.item?.produto],
        ['Código', ctx.item?.codigo],
        ['Enviada por', ctx.autor?.nome],
        ['Data/Hora', agora()],
        ['Motivo informado', ctx.justificativa?.motivo],
      ],
      proximosPassos: 'Confira as informações e as evidências anexadas e registre seu parecer.',
      acao: { texto: 'Avaliar justificativa', url: linkAuditoria(ctx, '/divergencias') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/divergencias'),
  },
  {
    codigo: 'AUDITORIA_JUSTIFICATIVA_APROVADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.JUSTIFICATIVAS,
    nome: 'Justificativa aprovada',
    descricaoDisparo: 'Disparado quando uma justificativa de item é aprovada.',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.SYNC,
    descricao: 'Uma justificativa de divergência foi aprovada.',
    destinatarios: [usuarioDoContexto('autorId')],
    relacoes: { autorId: 'Autor da justificativa' },
    titulo: (ctx) => `Justificativa aprovada — auditoria ${rotulo(ctx)}`,
    resumo: () => 'Sua justificativa foi aprovada.',
    whatsapp: (ctx) =>
      `✅ Justificativa aprovada\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})`,
    emailAssunto: (ctx) => `Justificativa aprovada — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'A justificativa que você registrou foi aprovada.',
      campos: camposAuditoria(ctx),
      acao: { texto: 'Ver justificativa', url: linkAuditoria(ctx, '/divergencias') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/divergencias'),
  },
  {
    codigo: 'AUDITORIA_JUSTIFICATIVA_REPROVADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.JUSTIFICATIVAS,
    nome: 'Justificativa reprovada',
    descricaoDisparo: 'Disparado quando uma justificativa de item é reprovada e precisa ser '
      + 'refeita.',
    prioridadePadrao: PRIORIDADE.IMPORTANTE,
    modo: MODO.SYNC,
    descricao: 'Uma justificativa de divergência foi reprovada.',
    destinatarios: [usuarioDoContexto('autorId')],
    relacoes: { autorId: 'Autor da justificativa' },
    titulo: (ctx) => `Justificativa reprovada — auditoria ${rotulo(ctx)}`,
    resumo: () => 'Sua justificativa foi devolvida/reprovada. Veja o parecer.',
    whatsapp: (ctx) =>
      `↩️ Justificativa reprovada\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + 'Precisa ser revisada.',
    emailAssunto: (ctx) => assuntoAuditoria('Justificativa necessita de correção', ctx),
    emailBlocos: (ctx) => ({
      intro: `A justificativa enviada para a auditoria da loja ${codLoja(ctx)} foi devolvida `
        + 'e necessita de revisão.',
      campos: [
        ['Loja', ctx.loja?.nome],
        ['Produto', ctx.item?.produto],
        ['Código', ctx.item?.codigo],
        ['Avaliada por', ctx.autor?.nome],
        ['Data/Hora', agora()],
      ],
      destaque: ctx.motivo ? `Parecer da avaliação:\n${ctx.motivo}` : null,
      proximosPassos: 'Revise as informações solicitadas, faça os ajustes necessários e envie '
        + 'novamente para avaliação.',
      acao: { texto: 'Corrigir justificativa', url: linkAuditoria(ctx, '/divergencias') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/divergencias'),
  },
  {
    codigo: 'AUDITORIA_APROVACAO_SOLICITADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.ENCERRAMENTO,
    nome: 'Aprovação solicitada',
    descricaoDisparo: 'Disparado quando a análise termina e a auditoria passa a aguardar '
      + 'decisão de aprovação.',
    prioridadePadrao: PRIORIDADE.IMPORTANTE,
    modo: MODO.SYNC,
    descricao: 'A auditoria aguarda decisão de aprovação.',
    destinatarios: [participantes('GESTOR'), gestoresDeAuditoria()],
    titulo: (ctx) => `Aprovação pendente — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) =>
      `Impacto apurado: ${dinheiro(ctx.apuracao?.valor_divergencia)}.`,
    whatsapp: (ctx) =>
      `⏳ Aprovação pendente\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + `Impacto: ${dinheiro(ctx.apuracao?.valor_divergencia)}`,
    emailAssunto: (ctx) => `Auditoria aguardando aprovação de encerramento — ${codLoja(ctx)}`
      .trim(),
    emailBlocos: (ctx) => ({
      intro: `Foi solicitada a aprovação para encerramento da auditoria da loja ${codLoja(ctx)}.`,
      campos: [
        ['Loja', ctx.loja?.nome],
        ['Tipo', tipoAuditoriaBR(ctx.auditoria?.tipo)],
        ['Solicitada por', ctx.autor?.nome],
        ['Data/Hora', agora()],
        ['Status', 'Aguardando aprovação'],
        // Números de divergência só para quem pode vê-los (contexto podado
        // + `restrito`).
        ...(ctx.restrito ? [] : [
          ['Produtos com divergência', ctx.apuracao ? numero(ctx.apuracao.divergentes) : null],
          ['Impacto financeiro', ctx.apuracao ? dinheiro(ctx.apuracao.valor_divergencia) : null],
        ]),
      ],
      destaque: ctx.motivo ? `Justificativa de encerramento:\n${ctx.motivo}` : null,
      proximosPassos: 'Revise o checklist, os indicadores, as tratativas e a cadeia de aprovação '
        + 'antes de tomar uma decisão.',
      acao: { texto: 'Analisar encerramento', url: linkAuditoria(ctx, '/encerramento') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/encerramento'),
  },
  {
    codigo: 'AUDITORIA_ETAPA_APROVADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.ENCERRAMENTO,
    nome: 'Etapa de aprovação concluída',
    subgrupo: 'Fechamento',
    descricaoDisparo: 'Disparado quando uma etapa intermediária de aprovação é aprovada e '
      + 'a auditoria segue para a próxima etapa (sem ainda finalizar).',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.SYNC,
    descricao: 'Uma etapa de aprovação foi concluída e a auditoria segue para a próxima.',
    destinatarios: [participantes('GESTOR'), gestoresDeAuditoria()],
    titulo: (ctx) => `Etapa aprovada — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) => `Etapa "${ctx.etapa ?? '—'}" aprovada por ${ctx.autor?.nome ?? '—'}.`,
    whatsapp: (ctx) =>
      `✅ Etapa aprovada\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + `Etapa: ${ctx.etapa ?? '—'}`,
    emailAssunto: (ctx) => `Etapa de aprovação concluída — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'Uma etapa da aprovação em cadeia foi concluída.',
      campos: [...camposAuditoria(ctx), ['Etapa aprovada', ctx.etapa ?? '—']],
      acao: { texto: 'Acompanhar aprovação', url: linkAuditoria(ctx, '/encerramento') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/encerramento'),
  },
  {
    codigo: 'AUDITORIA_DEVOLVIDA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.ENCERRAMENTO,
    nome: 'Auditoria devolvida',
    descricaoDisparo: 'Disparado quando a aprovação devolve a auditoria para correção, '
      + 'voltando para aguardar justificativa ou para análise.',
    prioridadePadrao: PRIORIDADE.IMPORTANTE,
    modo: MODO.SYNC,
    descricao: 'A auditoria foi devolvida para correção.',
    destinatarios: [participantes('GESTOR'), gestoresDaLoja()],
    titulo: (ctx) => `Auditoria ${rotulo(ctx)} devolvida para correção`,
    resumo: (ctx) => `Parecer: ${ctx.motivo ?? '—'}`,
    whatsapp: (ctx) =>
      `↩️ Auditoria devolvida\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + 'Precisa de correção antes de seguir.',
    emailAssunto: (ctx) => assuntoAuditoria('Etapa devolvida para correção', ctx),
    emailBlocos: (ctx) => ({
      intro: `A etapa ${ctx.etapa ?? 'de aprovação'} da auditoria da loja ${codLoja(ctx)} foi devolvida `
        + 'e necessita de ajustes.',
      campos: [
        ['Loja', ctx.loja?.nome],
        ['Responsável atual', ctx.auditoria?.responsavel],
        ['Devolvida por', ctx.autor?.nome],
        ['Data/Hora', agora()],
        ['Situação atual', statusAuditoriaBR(ctx.auditoria?.status)],
      ],
      destaque: ctx.motivo ? `Motivo / parecer:\n${ctx.motivo}` : null,
      proximosPassos: 'Faça as correções necessárias e encaminhe novamente a etapa conforme o '
        + 'fluxo da auditoria.',
      acao: { texto: 'Ver pendências', url: linkAuditoria(ctx, '/divergencias') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/divergencias'),
  },
  {
    codigo: 'AUDITORIA_REPROVADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.ENCERRAMENTO,
    nome: 'Auditoria reprovada',
    descricaoDisparo: 'Disparado quando a aprovação reprova a auditoria, retornando-a para '
      + 'análise.',
    prioridadePadrao: PRIORIDADE.IMPORTANTE,
    modo: MODO.SYNC,
    descricao: 'A auditoria foi reprovada e retornou para análise.',
    destinatarios: [participantes('GESTOR'), gestoresDaLoja(), gestoresDeAuditoria()],
    titulo: (ctx) => `Auditoria ${rotulo(ctx)} reprovada`,
    resumo: (ctx) => `Parecer: ${ctx.motivo ?? '—'}`,
    whatsapp: (ctx) =>
      `❌ Auditoria reprovada\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + 'Retornou para análise.',
    emailAssunto: (ctx) => assuntoAuditoria('Etapa reprovada — correção necessária', ctx),
    emailBlocos: (ctx) => ({
      intro: `A etapa ${ctx.etapa ?? 'de aprovação'} da auditoria da loja ${codLoja(ctx)} foi reprovada `
        + 'e necessita de ajustes.',
      campos: [
        ['Loja', ctx.loja?.nome],
        ['Responsável atual', ctx.auditoria?.responsavel],
        ['Reprovada por', ctx.autor?.nome],
        ['Data/Hora', agora()],
        ['Situação atual', statusAuditoriaBR(ctx.auditoria?.status)],
      ],
      destaque: ctx.motivo ? `Motivo / parecer:\n${ctx.motivo}` : null,
      proximosPassos: 'Faça as correções necessárias e encaminhe novamente a etapa conforme o '
        + 'fluxo da auditoria.',
      acao: { texto: 'Ver pendências', url: linkAuditoria(ctx, '/divergencias') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/divergencias'),
  },
  {
    codigo: 'AUDITORIA_FINALIZADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.ENCERRAMENTO,
    nome: 'Auditoria finalizada',
    subgrupo: 'Fechamento',
    descricaoDisparo: 'Disparado quando todas as etapas são concluídas e a auditoria é '
      + 'finalizada.',
    prioridadePadrao: PRIORIDADE.IMPORTANTE,
    modo: MODO.SYNC,
    descricao: 'A auditoria foi aprovada e encerrada.',
    destinatarios: [participantes('GESTOR', 'AUDITOR'), gestoresDaLoja(), diretoria(), administradores()],
    titulo: (ctx) => `Auditoria ${rotulo(ctx)} concluída`,
    resumo: (ctx) =>
      `Acuracidade final (unidades): ${acuracidadeUnidades(ctx)} `
      + `(impacto ${dinheiro(ctx.apuracao?.valor_divergencia)}).`,
    whatsapp: (ctx) =>
      `✅ Auditoria concluída\nAuditoria da loja ${codLoja(ctx)} foi concluída por `
      + `${ctx.autor?.nome ?? '—'}.\nAcuracidade (unidades): ${acuracidadeUnidades(ctx)}`,
    // Resultado no assunto: dá para decidir se abre sem entrar no e-mail. Quem tem o
    // contexto podado (sem visibilidade de divergência) recebe só loja e número.
    emailAssunto: (ctx) => {
      const base = `Auditoria da loja ${codLoja(ctx)} finalizada — ${ctx.loja?.nome ?? ''}`;
      return (ctx.restrito || !ctx.apuracao
        ? base
        : `${base} — acuracidade ${acuracidadeUnidades(ctx)}`).trim();
    },
    // PDF do relatório anexado só a quem recebe o relatório (contexto não restrito).
    anexoEmail: (ctx) => (!ctx.restrito && ctx.relatorio
      ? { tipo: 'RELATORIO_AUDITORIA', auditoria_id: ctx.auditoria?.id } : null),
    emailBlocos: (ctx) => (!ctx.restrito && ctx.relatorio ? blocosRelatorioFinal(ctx) : {
      intro: `A auditoria da loja ${codLoja(ctx)} foi finalizada e seus resultados estão `
        + 'disponíveis para consulta.',
      resumo: [
        ['Loja', `${codLoja(ctx)} — ${ctx.loja?.nome ?? ''}`],
        ...(ctx.restrito || !ctx.apuracao
          ? []
          : [['Acuracidade (unidades)', acuracidadeUnidades(ctx)]]),
      ],
      campos: [
        ['Loja', ctx.loja?.nome],
        ['Tipo', tipoAuditoriaBR(ctx.auditoria?.tipo)],
        ['Data planejada', dataBR(ctx.auditoria?.data_prevista)],
        ['Responsável', ctx.auditoria?.responsavel],
        ['Finalizada por', ctx.autor?.nome],
        ['Data/Hora da finalização', ctx.auditoria?.finalizada_em
          ? dataHoraBR(ctx.auditoria.finalizada_em) : agora()],
        // Resultado consolidado: só para quem tem visibilidade de divergência.
        // Para os demais o contexto chega podado e o bloco inteiro some.
        ...(ctx.restrito || !ctx.apuracao ? [] : [
          ['Produtos/SKUs verificados', numero(ctx.apuracao.total)],
          ['Divergências identificadas', numero(ctx.apuracao.divergentes)],
          ['Acuracidade (unidades)', acuracidadeUnidades(ctx)],
          ['Impacto financeiro', dinheiro(ctx.apuracao.valor_divergencia)],
        ]),
      ],
      proximosPassos: 'Os dados da auditoria estão finalizados e o histórico permanece '
        + 'disponível no sistema.',
      acao: { texto: 'Ver auditoria completa', url: linkAuditoria(ctx, '/encerramento') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/encerramento'),
  },
  {
    codigo: 'AUDITORIA_CANCELADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.AUDITORIAS,
    nome: 'Auditoria cancelada',
    subgrupo: 'Ciclo da auditoria',
    descricaoDisparo: 'Disparado quando uma auditoria é cancelada antes de terminar.',
    prioridadePadrao: PRIORIDADE.ATENCAO,
    modo: MODO.SYNC,
    descricao: 'A auditoria foi cancelada.',
    destinatarios: [participantes('GESTOR', 'AUDITOR'), gestoresDaLoja()],
    titulo: (ctx) => `Auditoria ${rotulo(ctx)} cancelada`,
    resumo: (ctx) => `Motivo: ${ctx.motivo ?? '—'}`,
    whatsapp: (ctx) =>
      `❌ Auditoria cancelada\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + `Motivo: ${ctx.motivo ?? '—'}`,
    emailAssunto: (ctx) => `Auditoria cancelada — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: 'Esta auditoria foi cancelada e não terá continuidade.',
      campos: [
        ...camposAuditoria(ctx),
        ['Cancelada por', ctx.autor?.nome ?? '—'],
        ['Motivo', ctx.motivo ?? '—'],
      ],
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx),
  },
  {
    codigo: 'AUDITORIA_REABERTA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.ENCERRAMENTO,
    nome: 'Auditoria reaberta',
    subgrupo: 'Fechamento',
    descricaoDisparo: 'Disparado quando uma auditoria já finalizada é reaberta, alterando um '
      + 'resultado antes considerado oficial.',
    prioridadePadrao: PRIORIDADE.CRITICA,
    // Obrigatório: reabrir uma auditoria encerrada altera um resultado que já
    // foi dado como oficial. É o único evento que o admin não pode deixar sem
    // NENHUM destinatário — pode reconfigurar quem recebe, nunca zerar.
    obrigatorio: true,
    modo: MODO.SYNC,
    descricao: 'Uma auditoria já encerrada foi reaberta (evento crítico).',
    destinatarios: [administradores(), participantes('GESTOR'), diretoria()],
    titulo: (ctx) => `Auditoria ${rotulo(ctx)} foi reaberta`,
    resumo: (ctx) => `Motivo: ${ctx.motivo ?? '—'}`,
    whatsapp: (ctx) =>
      `🚨 Auditoria reaberta\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome}) foi `
      + `reaberta por ${ctx.autor?.nome ?? '—'}.\nO resultado oficial será alterado.`,
    emailAssunto: (ctx) => assuntoAuditoria('Atenção: auditoria reaberta', ctx),
    emailBlocos: (ctx) => ({
      intro: `A auditoria da loja ${codLoja(ctx)}, anteriormente finalizada, foi reaberta.`,
      campos: [
        ['Loja', ctx.loja?.nome],
        ['Reaberta por', ctx.autor?.nome],
        ['Data/Hora', agora()],
        ['Versão anterior', ctx.versaoAnterior],
        ['Nova versão', ctx.versaoNova],
      ],
      destaque: ctx.motivo ? `Motivo da reabertura:\n${ctx.motivo}` : null,
      proximosPassos: 'O histórico da versão anterior permanece preservado para rastreabilidade. '
        + 'Novas alterações serão registradas na versão atual da auditoria.',
      acao: { texto: 'Ver auditoria', url: linkAuditoria(ctx) },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx),
  },
];

// ---------------------------------------------------------------------------
// AUDITORIAS — condições de tempo (detectadas pelo worker, não por hook)
//
// São os quatro gatilhos da Fase 8, agora dentro do catálogo. `chaveDias` e
// `listar` continuam apontando para os mesmos parâmetros e para as mesmas
// consultas de detecção que já existiam — o que mudou é para onde o resultado
// vai (caixa de entrada + outbox, em vez de envio direto). O quinto gatilho
// (prazo próximo) é a seção 19 do pedido: aviso ANTES do atraso, para dar
// tempo de agir — os quatro anteriores só avisam DEPOIS que algo já atrasou.
// ---------------------------------------------------------------------------

export const EVENTOS_AUDITORIA_POLLED = [
  {
    codigo: 'AUDITORIA_PRAZO_PROXIMO',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.PRAZOS,
    nome: 'Prazo da auditoria próximo',
    subgrupo: 'Prazos e atrasos',
    descricaoDisparo: 'Disparado quando a data prevista de uma auditoria agendada está a '
      + 'poucos dias de chegar, antes de vencer.',
    prioridadePadrao: PRIORIDADE.INFORMATIVA,
    modo: MODO.POLLED,
    deteccao: {
      tipo: 'PRAZO_PROXIMO',
      chaveDias: CHAVES.NOTIFICACAO_DIAS_ANTECEDENCIA_PRAZO, diasPadrao: 1,
    },
    descricao: 'Auditoria agendada cuja data prevista está próxima.',
    destinatarios: [participantes('GESTOR')],
    titulo: (ctx) => `Auditoria ${rotulo(ctx)} vence em breve`,
    resumo: (ctx) =>
      `Prevista para ${dataBR(ctx.auditoria?.data_prevista)}, em até ${ctx.dias} dia(s).`,
    whatsapp: (ctx) =>
      `📅 Prazo se aproximando\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + `Prevista para ${dataBR(ctx.auditoria?.data_prevista)}.`,
    emailAssunto: (ctx) => `Auditoria vence em breve — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: `A data prevista desta auditoria está a ${ctx.dias} dia(s) de chegar.`,
      campos: camposAuditoria(ctx),
      acao: { texto: 'Abrir auditoria', url: linkAuditoria(ctx) },
      proximosPassos: 'Confirme se a equipe está pronta para iniciar na data prevista.',
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx),
  },
  {
    codigo: 'AUDITORIA_AGENDADA_VENCIDA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.PRAZOS,
    nome: 'Auditoria atrasada',
    subgrupo: 'Prazos e atrasos',
    descricaoDisparo: 'Disparado quando a data prevista de uma auditoria agendada já passou '
      + 'sem a contagem começar.',
    prioridadePadrao: PRIORIDADE.ATENCAO,
    modo: MODO.POLLED,
    deteccao: { tipo: 'AGENDADA_VENCIDA', chaveDias: CHAVES.NOTIFICACAO_DIAS_AGENDADA_VENCIDA, diasPadrao: 1 },
    descricao: 'Auditoria agendada cuja data prevista passou sem a contagem começar.',
    destinatarios: [participantes('GESTOR')],
    titulo: (ctx) => `Auditoria ${rotulo(ctx)} está atrasada`,
    resumo: (ctx) =>
      `Prevista para ${dataBR(ctx.auditoria?.data_prevista)} e ainda não iniciou `
      + `(mais de ${ctx.dias} dia(s)).`,
    whatsapp: (ctx) =>
      `⚠️ Auditoria atrasada\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + `Prevista para ${dataBR(ctx.auditoria?.data_prevista)} e não iniciou.`,
    emailAssunto: (ctx) => assuntoAuditoria('Atenção: auditoria atrasada', ctx),
    emailBlocos: (ctx) => ({
      intro: `A auditoria da loja ${codLoja(ctx)} ultrapassou o prazo planejado e ainda não `
        + 'foi concluída.',
      campos: [
        ['Loja', ctx.loja?.nome],
        ['Tipo', tipoAuditoriaBR(ctx.auditoria?.tipo)],
        ['Responsável', ctx.auditoria?.responsavel],
        ['Data planejada', dataBR(ctx.auditoria?.data_prevista)],
        ['Status atual', statusAuditoriaBR(ctx.auditoria?.status)],
        ['Dias em atraso', diasDeAtraso(ctx.auditoria?.data_prevista)],
      ],
      proximosPassos: 'Identifique as pendências e acompanhe a regularização.',
      acao: { texto: 'Ver auditoria', url: linkAuditoria(ctx) },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx),
  },
  {
    codigo: 'AUDITORIA_CONTAGEM_PARADA',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.PRAZOS,
    nome: 'Contagem parada',
    subgrupo: 'Prazos e atrasos',
    descricaoDisparo: 'Disparado quando uma auditoria fica em contagem por dias sem ser '
      + 'encerrada.',
    prioridadePadrao: PRIORIDADE.ATENCAO,
    modo: MODO.POLLED,
    deteccao: {
      tipo: 'PARADA_EM_STATUS', status: 'EM_CONTAGEM',
      chaveDias: CHAVES.NOTIFICACAO_DIAS_CONTAGEM_PARADA, diasPadrao: 3,
    },
    descricao: 'Auditoria em contagem há dias sem ser encerrada.',
    destinatarios: [participantes('GESTOR')],
    titulo: (ctx) => `Contagem parada — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) => `Em contagem há mais de ${ctx.dias} dia(s) sem encerrar.`,
    whatsapp: (ctx) =>
      `⚠️ Contagem parada\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + `Sem avanço há mais de ${ctx.dias} dia(s).`,
    emailAssunto: (ctx) => `Contagem parada — ${ctx.loja?.nome}`,
    emailBlocos: (ctx) => ({
      intro: `A contagem está aberta há mais de ${ctx.dias} dia(s) sem ser encerrada.`,
      campos: camposAuditoria(ctx),
      acao: { texto: 'Acompanhar contagem', url: linkAuditoria(ctx, '/contagem') },
      proximosPassos: 'Verifique se a equipe está bipando normalmente ou se a contagem ficou pausada.',
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/contagem'),
  },
  {
    codigo: 'AUDITORIA_APROVACAO_PENDENTE',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.PRAZOS,
    nome: 'Aprovação pendente há dias',
    descricaoDisparo: 'Disparado quando uma auditoria fica aguardando decisão de aprovação '
      + 'por dias.',
    prioridadePadrao: PRIORIDADE.IMPORTANTE,
    modo: MODO.POLLED,
    deteccao: {
      tipo: 'PARADA_EM_STATUS', status: 'AGUARDANDO_APROVACAO',
      chaveDias: CHAVES.NOTIFICACAO_DIAS_APROVACAO_PENDENTE, diasPadrao: 2,
    },
    descricao: 'Auditoria aguardando decisão de aprovação há dias.',
    destinatarios: [participantes('GESTOR')],
    titulo: (ctx) => `Aprovação parada — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) => `Aguardando decisão há mais de ${ctx.dias} dia(s).`,
    whatsapp: (ctx) =>
      `⏳ Aprovação pendente\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + `Sem decisão há mais de ${ctx.dias} dia(s).`,
    emailAssunto: (ctx) => assuntoAuditoria('Atenção: aprovação pendente além do prazo', ctx),
    emailBlocos: (ctx) => ({
      intro: `A auditoria da loja ${codLoja(ctx)} está há mais de ${ctx.dias} dia(s) aguardando `
        + 'decisão de aprovação.',
      campos: [
        ['Loja', ctx.loja?.nome],
        ['Responsável', ctx.auditoria?.responsavel],
        ['Status atual', statusAuditoriaBR(ctx.auditoria?.status)],
        ['Prazo de aprovação', `${ctx.dias} dia(s)`],
      ],
      proximosPassos: 'Acesse a tela de encerramento para aprovar, devolver ou reprovar.',
      acao: { texto: 'Analisar encerramento', url: linkAuditoria(ctx, '/encerramento') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/encerramento'),
  },
  {
    codigo: 'AUDITORIA_JUSTIFICATIVA_PENDENTE',
    categoria: CATEGORIA.AUDITORIA,
    grupo: GRUPO.PRAZOS,
    nome: 'Justificativa pendente há dias',
    descricaoDisparo: 'Disparado quando uma auditoria fica aguardando justificativa de '
      + 'divergência por dias.',
    prioridadePadrao: PRIORIDADE.ATENCAO,
    modo: MODO.POLLED,
    deteccao: {
      tipo: 'PARADA_EM_STATUS', status: 'AGUARDANDO_JUSTIFICATIVA',
      chaveDias: CHAVES.NOTIFICACAO_DIAS_JUSTIFICATIVA_PENDENTE, diasPadrao: 2,
    },
    descricao: 'Auditoria aguardando justificativa de divergência há dias.',
    destinatarios: [participantes('GESTOR'), gestoresDaLoja()],
    titulo: (ctx) => `Justificativa parada — auditoria ${rotulo(ctx)}`,
    resumo: (ctx) => `Aguardando justificativa há mais de ${ctx.dias} dia(s).`,
    whatsapp: (ctx) =>
      `📝 Justificativa pendente\nAuditoria da loja ${codLoja(ctx)} (${ctx.loja?.nome})\n`
      + `Sem resposta há mais de ${ctx.dias} dia(s).`,
    emailAssunto: (ctx) => assuntoAuditoria('Atenção: justificativas pendentes além do prazo', ctx),
    emailBlocos: (ctx) => ({
      intro: `A auditoria da loja ${codLoja(ctx)} está há mais de ${ctx.dias} dia(s) aguardando `
        + 'justificativa de divergência e permanece pendente.',
      campos: [
        ['Loja', ctx.loja?.nome],
        ['Responsável', ctx.auditoria?.responsavel],
        ['Status atual', statusAuditoriaBR(ctx.auditoria?.status)],
        ['Prazo de justificativa', `${ctx.dias} dia(s)`],
      ],
      proximosPassos: 'Acesse o sistema para registrar a justificativa de cada item pendente.',
      acao: { texto: 'Registrar justificativa', url: linkAuditoria(ctx, '/divergencias') },
    }),
    entidade: entidadeAuditoria,
    url: (ctx) => linkAuditoria(ctx, '/divergencias'),
  },
];
