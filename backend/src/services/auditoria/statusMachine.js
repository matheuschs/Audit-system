import { ACAO_LOG, PERM } from '../../config/constants.js';
import { TransicaoInvalidaError } from '../../errors/AppError.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import cacheService from '../cache/cacheService.js';
import eventoService from '../notificacao/eventoService.js';
import { contextoDaAuditoria } from '../notificacao/contextoAuditoria.js';

/**
 * Máquina de estados da auditoria.
 *
 * REGRA INVIOLÁVEL DO PROJETO: nenhum outro módulo escreve
 * `UPDATE auditorias SET status = ...`. Toda mudança passa por
 * `transicionar()`, dentro de uma transação, gravando o histórico na mesma
 * transação — status e histórico nunca divergem.
 *
 * Verificado pelo teste `statusMachine — nenhum outro módulo altera status`.
 */

export const STATUS = Object.freeze({
  RASCUNHO: 'RASCUNHO',
  AGENDADA: 'AGENDADA',
  PREPARANDO: 'PREPARANDO',
  EM_CONTAGEM: 'EM_CONTAGEM',
  CONTAGEM_FINALIZADA: 'CONTAGEM_FINALIZADA',
  EM_RECONTAGEM: 'EM_RECONTAGEM',
  EM_ANALISE: 'EM_ANALISE',
  AGUARDANDO_JUSTIFICATIVA: 'AGUARDANDO_JUSTIFICATIVA',
  AGUARDANDO_APROVACAO: 'AGUARDANDO_APROVACAO',
  FINALIZADA: 'FINALIZADA',
  CANCELADA: 'CANCELADA',
});

/**
 * Status em que a tratativa de uma divergência faz sentido: registrar
 * justificativa, anexar evidência a um item, decidir uma etapa de aprovação.
 *
 * Começa em `CONTAGEM_FINALIZADA`, não em `EM_ANALISE`: o resultado já existe
 * assim que a primeira contagem fecha (RN-31 acontece no mesmo COMMIT que
 * apura o cálculo), e um gestor pode querer anexar a foto de uma prateleira
 * quebrada no instante em que vê a divergência — não só depois de clicar
 * formalmente em "avançar para análise". Termina antes de `FINALIZADA`: a
 * partir daí só a reabertura (RN-33) devolve o acesso.
 */
export const STATUS_TRATATIVA = Object.freeze([
  STATUS.CONTAGEM_FINALIZADA,
  STATUS.EM_RECONTAGEM,
  STATUS.EM_ANALISE,
  STATUS.AGUARDANDO_JUSTIFICATIVA,
  STATUS.AGUARDANDO_APROVACAO,
]);

/** Status a partir dos quais a auditoria ainda pode ser cancelada. */
const CANCELAVEIS = [
  STATUS.RASCUNHO,
  STATUS.AGENDADA,
  STATUS.PREPARANDO,
  STATUS.EM_CONTAGEM,
  STATUS.CONTAGEM_FINALIZADA,
  STATUS.EM_RECONTAGEM,
  STATUS.EM_ANALISE,
  STATUS.AGUARDANDO_JUSTIFICATIVA,
  STATUS.AGUARDANDO_APROVACAO,
];

/**
 * Transições permitidas.
 * Cada destino declara a permissão exigida — a autorização de negócio fica
 * junto da regra de negócio, não espalhada pelas rotas.
 */
export const TRANSICOES = Object.freeze({
  [STATUS.RASCUNHO]: {
    [STATUS.AGENDADA]: { permissao: PERM.AUDITORIA_EDITAR },
    // Importar o saldo é preparação do estoque e não depende de quem vai
    // contar: pode acontecer antes de a equipe existir. Quem exige auditor
    // de verdade é o início da contagem (`guards.podeIniciar`).
    [STATUS.PREPARANDO]: { permissao: PERM.AUDITORIA_IMPORTAR },
    [STATUS.CANCELADA]: { permissao: PERM.AUDITORIA_CANCELAR, exigeMotivo: true },
  },
  [STATUS.AGENDADA]: {
    // Só se inicia depois de importar o saldo: AGENDADA → PREPARANDO → EM_CONTAGEM.
    [STATUS.PREPARANDO]: { permissao: PERM.AUDITORIA_IMPORTAR },
    [STATUS.RASCUNHO]: { permissao: PERM.AUDITORIA_EDITAR },
    [STATUS.CANCELADA]: { permissao: PERM.AUDITORIA_CANCELAR, exigeMotivo: true },
  },
  [STATUS.PREPARANDO]: {
    // Reimportar mantém o status e gera nova versão de snapshot.
    [STATUS.PREPARANDO]: { permissao: PERM.AUDITORIA_IMPORTAR },
    [STATUS.EM_CONTAGEM]: { permissao: PERM.AUDITORIA_INICIAR },
    [STATUS.CANCELADA]: { permissao: PERM.AUDITORIA_CANCELAR, exigeMotivo: true },
  },
  [STATUS.EM_CONTAGEM]: {
    [STATUS.CONTAGEM_FINALIZADA]: { permissao: PERM.AUDITORIA_FINALIZAR_CONTAGEM },
    [STATUS.CANCELADA]: { permissao: PERM.AUDITORIA_CANCELAR, exigeMotivo: true },
  },
  [STATUS.CONTAGEM_FINALIZADA]: {
    [STATUS.EM_RECONTAGEM]: { permissao: PERM.AUDITORIA_RECONTAGEM },
    [STATUS.EM_ANALISE]: { permissao: PERM.AUDITORIA_ANALISAR },
    // 18/11/2026: sem justificativa nem aprovação, a auditoria fecha direto do
    // fim da contagem/recontagem (setores livres param aqui).
    [STATUS.FINALIZADA]: { permissao: PERM.AUDITORIA_FINALIZAR },
    // Reabrir a contagem exige a mesma permissão de finalizá-la e fica no log.
    // Reabrir a contagem não exige mais motivo (30/11/2026); cancelar e reabrir a finalizada, sim.
    [STATUS.EM_CONTAGEM]: { permissao: PERM.AUDITORIA_FINALIZAR_CONTAGEM },
    [STATUS.CANCELADA]: { permissao: PERM.AUDITORIA_CANCELAR, exigeMotivo: true },
  },
  [STATUS.EM_RECONTAGEM]: {
    [STATUS.EM_RECONTAGEM]: { permissao: PERM.AUDITORIA_RECONTAGEM },
    [STATUS.EM_ANALISE]: { permissao: PERM.AUDITORIA_FINALIZAR_CONTAGEM },
    [STATUS.CANCELADA]: { permissao: PERM.AUDITORIA_CANCELAR, exigeMotivo: true },
  },
  [STATUS.EM_ANALISE]: {
    // 18/11/2026: justificativa e aprovação saíram do fluxo. AGUARDANDO_* ficam na
    // máquina só para auditorias antigas (a migration 058 trouxe as abertas para cá).
    [STATUS.FINALIZADA]: { permissao: PERM.AUDITORIA_FINALIZAR },
    [STATUS.EM_RECONTAGEM]: { permissao: PERM.AUDITORIA_RECONTAGEM },
    [STATUS.CANCELADA]: { permissao: PERM.AUDITORIA_CANCELAR, exigeMotivo: true },
  },
  [STATUS.AGUARDANDO_JUSTIFICATIVA]: {
    [STATUS.AGUARDANDO_APROVACAO]: { permissao: PERM.AUDITORIA_ANALISAR },
    [STATUS.EM_ANALISE]: { permissao: PERM.AUDITORIA_ANALISAR },
    [STATUS.CANCELADA]: { permissao: PERM.AUDITORIA_CANCELAR, exigeMotivo: true },
  },
  [STATUS.AGUARDANDO_APROVACAO]: {
    [STATUS.FINALIZADA]: { permissao: PERM.AUDITORIA_APROVAR },
    // Devolução para correção: sem parecer obrigatório desde 30/11/2026.
    [STATUS.AGUARDANDO_JUSTIFICATIVA]: { permissao: PERM.AUDITORIA_APROVAR },
    [STATUS.EM_ANALISE]: { permissao: PERM.AUDITORIA_APROVAR },
    [STATUS.CANCELADA]: { permissao: PERM.AUDITORIA_CANCELAR, exigeMotivo: true },
  },
  [STATUS.FINALIZADA]: {
    // Único caminho de volta, e exige permissão que nem o gestor tem por padrão.
    [STATUS.EM_ANALISE]: { permissao: PERM.AUDITORIA_REABRIR, exigeMotivo: true },
  },
  [STATUS.CANCELADA]: {},
});

export const TAMANHO_MINIMO_MOTIVO = 20;

/**
 * Qual evento de notificação cada transição gera.
 *
 * A chave é `DE->PARA`, não só o destino, porque o mesmo destino significa
 * coisas diferentes conforme de onde se veio: chegar em `EM_ANALISE` vindo de
 * `CONTAGEM_FINALIZADA` é o fluxo normal seguindo adiante, vindo de
 * `AGUARDANDO_APROVACAO` é uma devolução com parecer, e vindo de `FINALIZADA` é
 * uma reabertura — três avisos com urgências e destinatários diferentes.
 *
 * Transição sem entrada aqui não notifica ninguém, e isso é uma decisão de
 * produto, não um esquecimento: voltar de `AGENDADA` para `RASCUNHO` ou
 * reimportar o saldo (`PREPARANDO -> PREPARANDO`) é ajuste administrativo de
 * quem já está com a tela aberta. Avisar sobre cada um seria o "spam" que o
 * sistema precisa evitar para os avisos que importam continuarem sendo lidos.
 */
const EVENTO_POR_TRANSICAO = Object.freeze({
  [`${STATUS.RASCUNHO}->${STATUS.AGENDADA}`]: 'AUDITORIA_AGENDADA',
  [`${STATUS.PREPARANDO}->${STATUS.EM_CONTAGEM}`]: 'AUDITORIA_INICIADA',
  [`${STATUS.EM_CONTAGEM}->${STATUS.CONTAGEM_FINALIZADA}`]: 'AUDITORIA_CONTAGEM_FINALIZADA',
  [`${STATUS.CONTAGEM_FINALIZADA}->${STATUS.EM_CONTAGEM}`]: 'AUDITORIA_CONTAGEM_REABERTA',
  [`${STATUS.CONTAGEM_FINALIZADA}->${STATUS.EM_RECONTAGEM}`]: 'AUDITORIA_RECONTAGEM_GERADA',
  [`${STATUS.EM_RECONTAGEM}->${STATUS.EM_RECONTAGEM}`]: 'AUDITORIA_RECONTAGEM_GERADA',
  [`${STATUS.EM_ANALISE}->${STATUS.EM_RECONTAGEM}`]: 'AUDITORIA_RECONTAGEM_GERADA',
  [`${STATUS.CONTAGEM_FINALIZADA}->${STATUS.EM_ANALISE}`]: 'AUDITORIA_EM_ANALISE',
  [`${STATUS.EM_RECONTAGEM}->${STATUS.EM_ANALISE}`]: 'AUDITORIA_EM_ANALISE',
  [`${STATUS.EM_ANALISE}->${STATUS.AGUARDANDO_JUSTIFICATIVA}`]: 'AUDITORIA_JUSTIFICATIVA_SOLICITADA',
  [`${STATUS.EM_ANALISE}->${STATUS.AGUARDANDO_APROVACAO}`]: 'AUDITORIA_APROVACAO_SOLICITADA',
  [`${STATUS.AGUARDANDO_JUSTIFICATIVA}->${STATUS.AGUARDANDO_APROVACAO}`]: 'AUDITORIA_APROVACAO_SOLICITADA',
  [`${STATUS.AGUARDANDO_APROVACAO}->${STATUS.FINALIZADA}`]: 'AUDITORIA_FINALIZADA',
  [`${STATUS.EM_ANALISE}->${STATUS.FINALIZADA}`]: 'AUDITORIA_FINALIZADA',
  [`${STATUS.CONTAGEM_FINALIZADA}->${STATUS.FINALIZADA}`]: 'AUDITORIA_FINALIZADA',
  [`${STATUS.AGUARDANDO_APROVACAO}->${STATUS.AGUARDANDO_JUSTIFICATIVA}`]: 'AUDITORIA_DEVOLVIDA',
  // EM_ANALISE por esta rota é sempre REPROVAÇÃO — devolução (correção
  // pontual) vai para AGUARDANDO_JUSTIFICATIVA, na entrada acima. Reprovação
  // é mais grave: manda a auditoria inteira de volta para o começo da análise.
  [`${STATUS.AGUARDANDO_APROVACAO}->${STATUS.EM_ANALISE}`]: 'AUDITORIA_REPROVADA',
  [`${STATUS.FINALIZADA}->${STATUS.EM_ANALISE}`]: 'AUDITORIA_REABERTA',
  // Cancelamento vem de vários status e significa o mesmo em todos.
  [`${STATUS.RASCUNHO}->${STATUS.CANCELADA}`]: 'AUDITORIA_CANCELADA',
  [`${STATUS.AGENDADA}->${STATUS.CANCELADA}`]: 'AUDITORIA_CANCELADA',
  [`${STATUS.PREPARANDO}->${STATUS.CANCELADA}`]: 'AUDITORIA_CANCELADA',
  [`${STATUS.EM_CONTAGEM}->${STATUS.CANCELADA}`]: 'AUDITORIA_CANCELADA',
  [`${STATUS.CONTAGEM_FINALIZADA}->${STATUS.CANCELADA}`]: 'AUDITORIA_CANCELADA',
  [`${STATUS.EM_RECONTAGEM}->${STATUS.CANCELADA}`]: 'AUDITORIA_CANCELADA',
  [`${STATUS.EM_ANALISE}->${STATUS.CANCELADA}`]: 'AUDITORIA_CANCELADA',
  [`${STATUS.AGUARDANDO_JUSTIFICATIVA}->${STATUS.CANCELADA}`]: 'AUDITORIA_CANCELADA',
  [`${STATUS.AGUARDANDO_APROVACAO}->${STATUS.CANCELADA}`]: 'AUDITORIA_CANCELADA',
});

/** Coluna de data preenchida ao entrar em cada status. */
const MARCOS_POR_STATUS = Object.freeze({
  [STATUS.EM_CONTAGEM]: 'iniciada_em',
  [STATUS.CONTAGEM_FINALIZADA]: 'contagem_finalizada_em',
  [STATUS.EM_ANALISE]: 'analise_iniciada_em',
  [STATUS.FINALIZADA]: 'finalizada_em',
  [STATUS.CANCELADA]: 'cancelada_em',
});

export function transicaoPermitida(de, para) {
  return Boolean(TRANSICOES[de]?.[para]);
}

export function destinosPossiveis(de) {
  return Object.keys(TRANSICOES[de] ?? {});
}

export function podeCancelar(status) {
  return CANCELAVEIS.includes(status);
}

export function ehTerminal(status) {
  return status === STATUS.FINALIZADA || status === STATUS.CANCELADA;
}

/**
 * Executa a transição.
 *
 * Exige um `client` de transação: a mudança de status e o registro do
 * histórico precisam ser atômicos. Chamar fora de transação é erro de uso.
 *
 * @param {import('pg').PoolClient} client
 * @param {object} opcoes
 * @param {object} opcoes.auditoria  linha já travada com SELECT ... FOR UPDATE
 * @param {string} opcoes.statusNovo
 * @param {object} opcoes.autor      { id, nome, ip, userAgent }
 * @param {string} [opcoes.motivo]
 * @param {object} [opcoes.metadados]
 * @param {object} [opcoes.camposExtras] colunas de data a preencher junto
 * @param {object} [opcoes.contextoNotificacao] dados extras para os templates do
 *   aviso (apuração, recontagem gerada…). Quem chama tem esses números em mãos;
 *   a máquina de estados não os buscaria sem uma consulta a mais por transição.
 */
export async function transicionar(
  client,
  {
    auditoria, statusNovo, autor, motivo, metadados, camposExtras = {},
    contextoNotificacao = {}, silencioso = false,
  },
) {
  if (!client) {
    throw new Error('transicionar() exige um client de transação.');
  }

  const statusAtual = auditoria.status;
  const regra = TRANSICOES[statusAtual]?.[statusNovo];

  if (!regra) {
    throw new TransicaoInvalidaError(statusAtual, statusNovo);
  }

  if (regra.exigeMotivo) {
    const texto = String(motivo ?? '').trim();
    if (texto.length < TAMANHO_MINIMO_MOTIVO) {
      throw new TransicaoInvalidaError(statusAtual, statusNovo);
    }
  }

  const atribuicoes = ['status = $2', 'updated_by = $3'];
  const parametros = [auditoria.id, statusNovo, autor.id ?? null];

  // Marco temporal derivado do destino — a decisão fica num lugar só.
  // COALESCE preserva a primeira ocorrência: reabrir e finalizar de novo não
  // pode apagar a data do encerramento original.
  const marco = MARCOS_POR_STATUS[statusNovo];
  if (marco) atribuicoes.push(`${marco} = COALESCE(${marco}, now())`);

  for (const [coluna, valor] of Object.entries(camposExtras)) {
    parametros.push(valor);
    atribuicoes.push(`${coluna} = $${parametros.length}`);
  }

  await client.query(
    `UPDATE auditorias SET ${atribuicoes.join(', ')} WHERE id = $1`,
    parametros,
  );

  const { rows: [historico] } = await client.query(
    `INSERT INTO auditoria_status_historico
       (auditoria_id, status_anterior, status_novo, usuario_id, motivo, metadados)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     RETURNING id`,
    [
      auditoria.id,
      statusAtual,
      statusNovo,
      autor.id ?? null,
      motivo ?? null,
      metadados ? JSON.stringify(metadados) : null,
    ],
  );

  await auditLogRepo.registrar(
    {
      usuarioId: autor.id,
      usuarioNome: autor.nome,
      acao: ACAO_LOG.MUDAR_STATUS,
      entidade: 'auditorias',
      entidadeId: auditoria.id,
      auditoriaId: auditoria.id,
      valoresAnteriores: { status: statusAtual },
      valoresNovos: { status: statusNovo },
      contexto: { motivo, ...metadados },
      ip: autor.ip,
      userAgent: autor.userAgent,
    },
    { client },
  );

  // Status mudou: Central, dashboards e rankings que contam por status ficam velhos até o TTL.
  await cacheService.invalidarDerivadosDeAuditoria(client);

  // `silencioso`: a transição ainda não tem o que contar (contagem encerrada sem saldo,
  // que só será apurada quando o saldo chegar) — o aviso sai quando houver resultado.
  if (!silencioso) {
    await notificar({
      client, auditoria, statusAtual, statusNovo, autor, motivo, historico, contextoNotificacao,
    });
  }

  return { statusAnterior: statusAtual, statusNovo };
}

/**
 * Avisa quem precisa saber que a auditoria mudou de estado.
 *
 * Fica aqui, e não em cada service que chama `transicionar()`, porque este é o
 * único caminho por onde uma mudança de status pode passar — regra do projeto,
 * garantida por teste. Qualquer outro lugar seria um gancho que alguém
 * esqueceria de replicar no próximo fluxo novo.
 *
 * A ocorrência da chave de idempotência é o id da linha de histórico que
 * ACABOU de ser criada: é a prova de que esta transição específica aconteceu
 * uma vez. Duas transições iguais em momentos diferentes (finalizar, reabrir,
 * finalizar de novo) geram ids diferentes e avisam de novo, como devem;
 * reexecutar o mesmo código com o mesmo id não duplica nada.
 *
 * `emitir()` já se protege com SAVEPOINT — falha de notificação não derruba a
 * transição.
 */
async function notificar({
  client, auditoria, statusAtual, statusNovo, autor, motivo, historico, contextoNotificacao,
}) {
  const tipoCodigo = EVENTO_POR_TRANSICAO[`${statusAtual}->${statusNovo}`];
  if (!tipoCodigo) return;

  const contexto = await contextoDaAuditoria(
    { ...auditoria, status: statusNovo },
    { autor: { id: autor.id, nome: autor.nome }, motivo, ...contextoNotificacao },
    { client },
  );

  await eventoService.emitir(client, {
    tipoCodigo,
    contexto,
    ocorrencia: `hist${historico.id}`,
  });
}

export default {
  STATUS,
  STATUS_TRATATIVA,
  TRANSICOES,
  transicionar,
  transicaoPermitida,
  destinosPossiveis,
  podeCancelar,
  ehTerminal,
};
