import { query } from '../config/database.js';
import { ACOES_ALTERACAO, ACAO_LOG } from '../config/constants.js';
import { Filtros, decodificarCursor, montarPagina } from './base/paginacao.js';

/**
 * Trilha de auditoria. Só insere e lê — a tabela rejeita UPDATE e DELETE
 * por trigger, então não existe método de alteração aqui por construção.
 */

/**
 * Chaves que nunca podem entrar na trilha (seção 17 do briefing).
 *
 * Rede de segurança, não a defesa principal: nenhum service de hoje passa
 * senha para cá (conferido um a um). O ponto é que a trilha é gravada por
 * ~40 chamadas espalhadas em 18 services, e a próxima delas não deveria
 * depender de alguém lembrar disto. Fica no repositório porque é o único
 * ponto por onde todas passam.
 */
const CHAVE_SENSIVEL = /senha|password|secret|credencial|authorization|api[_-]?key/i;
/**
 * `token` só como palavra inteira. `hash` sozinho NÃO entra: a trilha grava
 * o SHA-256 de arquivo importado e de evidência anexada (`importacaoService`,
 * `evidenciaService`) — é prova de integridade, exatamente o tipo de dado
 * que uma auditoria existe para guardar. Quem é segredo é `senha_hash`, e
 * esse já casa pelo `senha` da regex acima.
 */
const CHAVE_TOKEN = /(^|_)(token|jwt)(_|$)/i;
const OCULTO = '••••••••';

function ehSensivel(chave) {
  return CHAVE_SENSIVEL.test(chave) || CHAVE_TOKEN.test(chave);
}

/**
 * Recursivo, com profundidade limitada: `valores_novos` pode ser um objeto
 * aninhado (perfis de um usuário, mapeamento de importação) e a chave
 * perigosa não está necessariamente na raiz. O limite existe para que um
 * payload malformado não vire recursão infinita dentro de um INSERT.
 */
export function sanitizar(valor, profundidade = 0) {
  if (valor === null || valor === undefined || profundidade > 6) return valor;
  if (Array.isArray(valor)) return valor.map((v) => sanitizar(v, profundidade + 1));
  if (typeof valor !== 'object') return valor;

  const saida = {};
  for (const [chave, conteudo] of Object.entries(valor)) {
    saida[chave] = ehSensivel(chave) ? OCULTO : sanitizar(conteudo, profundidade + 1);
  }
  return saida;
}

function json(valor) {
  return valor ? JSON.stringify(sanitizar(valor)) : null;
}

export async function registrar(entrada, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `INSERT INTO audit_logs
       (usuario_id, usuario_nome, acao, entidade, entidade_id, auditoria_id,
        valores_anteriores, valores_novos, contexto, ip, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id, created_at`,
    [
      entrada.usuarioId ?? null,
      entrada.usuarioNome ?? null,
      entrada.acao,
      entrada.entidade,
      entrada.entidadeId ?? null,
      entrada.auditoriaId ?? null,
      json(entrada.valoresAnteriores),
      json(entrada.valoresNovos),
      json(entrada.contexto),
      entrada.ip ?? null,
      entrada.userAgent ?? null,
    ],
  );
  return rows[0];
}

// ---------------------------------------------------------------------------
// Consulta (tela "Auditoria do Sistema")
// ---------------------------------------------------------------------------

/**
 * O rótulo humano do registro afetado.
 *
 * `audit_logs` guarda `entidade_id`, não o nome — de propósito: uma FK por
 * tabela alvo seria impossível (a coluna aponta para 20 tabelas diferentes)
 * e desnormalizar o nome no INSERT deixaria a trilha mostrando o nome ANTIGO
 * para sempre. Resolver na leitura mostra o registro como ele está hoje, que
 * é o que quem investiga precisa para localizá-lo.
 *
 * São LEFT JOINs por chave primária sobre no máximo `limite` linhas já
 * recortadas pelo índice — não é isto que decide o custo da consulta.
 */
const JOINS = `
       LEFT JOIN usuarios u    ON u.id = l.usuario_id
       LEFT JOIN usuarios eu   ON l.entidade = 'usuarios'   AND eu.id = l.entidade_id
       LEFT JOIN lojas el      ON l.entidade = 'lojas'      AND el.id = l.entidade_id
       LEFT JOIN produtos ep   ON l.entidade = 'produtos'   AND ep.id = l.entidade_id
       LEFT JOIN auditorias ea ON l.entidade = 'auditorias' AND ea.id = l.entidade_id
       LEFT JOIN auditorias au ON au.id = l.auditoria_id
       -- Concessão/remoção de perfil: \`entidade_id\` é o id do VÍNCULO, que não
       -- diz nada a quem lê ("Registro: #2020"). Quem importa é o usuário que
       -- ganhou ou perdeu a permissão, e ele está no payload. O CASE garante a
       -- ordem de avaliação: sem ele o cast rodaria em linha de outra entidade.
       LEFT JOIN usuarios ev ON l.entidade = 'usuarios_perfis'
         AND ev.id = CASE
           WHEN COALESCE(l.valores_novos ->> 'usuario_id',
                         l.valores_anteriores ->> 'usuario_id') ~ '^\\d+$'
           THEN COALESCE(l.valores_novos ->> 'usuario_id',
                         l.valores_anteriores ->> 'usuario_id')::bigint
         END`;

const ROTULO = `
       COALESCE(
         eu.nome,
         ev.nome,
         el.codigo_loja || ' — ' || el.nome_loja,
         ep.codigo_produto || ' — ' || ep.descricao,
         ea.numero
       ) AS registro_rotulo,
       COALESCE(au.numero, ea.numero) AS auditoria_numero`;

/**
 * Monta o WHERE compartilhado pela listagem, pelo resumo e pela exportação —
 * os três precisam responder sobre exatamente o mesmo conjunto, senão o
 * indicador no topo da tela contradiz a tabela logo abaixo dele.
 */
function filtrosDaConsulta({
  entidade, entidades, excetoEntidades, entidadeId, usuarioId,
  auditoriaId, acao, acoes, q, de, ate,
}) {
  const filtros = new Filtros();

  filtros.seDefinido(entidade, 'l.entidade = ?');
  filtros.seDefinido(entidadeId, 'l.entidade_id = ?');
  filtros.seDefinido(usuarioId, 'l.usuario_id = ?');
  filtros.seDefinido(auditoriaId, 'l.auditoria_id = ?');
  filtros.seDefinido(acao, 'l.acao = ?');

  if (acoes?.length) filtros.sempre('l.acao = ANY(?)', acoes);
  if (entidades?.length) filtros.sempre('l.entidade = ANY(?)', entidades);
  // Módulo "Outros": não é uma lista de entidades, é o complemento de todas
  // as mapeadas — e precisa continuar certo quando uma fase futura criar uma
  // tabela nova sem passar por `MODULO_POR_ENTIDADE`.
  if (excetoEntidades?.length) filtros.sempre('NOT (l.entidade = ANY(?))', excetoEntidades);

  filtros.seDefinido(de, 'l.created_at >= ?');
  filtros.seDefinido(ate, 'l.created_at <= ?');

  // Busca pela coluna GERADA `busca` (índice GIN trigram, migration
  // 1700000018). Casar também contra os rótulos resolvidos nos JOINs acima
  // seria mais completo, mas obrigaria a materializar os joins da tabela
  // inteira antes de filtrar — exatamente o que a paginação por cursor evita.
  filtros.seDefinido(q, 'l.busca LIKE ?', (valor) => `%${String(valor).toLowerCase()}%`);

  return filtros;
}

export async function listar({ cursor, limite = 50, ...criterios }) {
  const filtros = filtrosDaConsulta(criterios);

  const idCursor = decodificarCursor(cursor);
  if (idCursor) filtros.sempre('l.id < ?', idCursor);

  const indiceLimite = filtros.adicionarParametro(limite + 1);

  const { rows } = await query(
    `SELECT l.id, l.acao, l.entidade, l.entidade_id, l.auditoria_id,
            l.valores_anteriores, l.valores_novos, l.contexto,
            l.ip, l.user_agent, l.created_at,
            l.usuario_id,
            COALESCE(u.nome, l.usuario_nome) AS usuario_nome,
            ${ROTULO}
       FROM audit_logs l
       ${JOINS}
       ${filtros.where}
      ORDER BY l.id DESC
      LIMIT $${indiceLimite}`,
    filtros.parametros,
  );

  return montarPagina(rows, limite);
}

export async function buscarPorId(id) {
  const { rows } = await query(
    `SELECT l.id, l.acao, l.entidade, l.entidade_id, l.auditoria_id,
            l.valores_anteriores, l.valores_novos, l.contexto,
            l.ip, l.user_agent, l.created_at,
            l.usuario_id,
            COALESCE(u.nome, l.usuario_nome) AS usuario_nome,
            u.email AS usuario_email,
            ${ROTULO}
       FROM audit_logs l
       ${JOINS}
      WHERE l.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

/**
 * Indicadores do topo da tela. Uma varredura só, com `FILTER` — quatro
 * consultas separadas leriam o mesmo recorte quatro vezes.
 */
export async function resumo(criterios) {
  const filtros = filtrosDaConsulta(criterios);
  const iAlteracao = filtros.adicionarParametro(ACOES_ALTERACAO);
  const iExcluir = filtros.adicionarParametro(ACAO_LOG.EXCLUIR);
  const iNegado = filtros.adicionarParametro(ACAO_LOG.ACESSO_NEGADO);
  const iFalha = filtros.adicionarParametro(ACAO_LOG.LOGIN_FALHA);

  const { rows } = await query(
    `SELECT count(*)::int                                             AS eventos,
            count(DISTINCT l.usuario_id)::int                         AS usuarios,
            count(*) FILTER (WHERE l.acao = ANY($${iAlteracao}))::int AS alteracoes,
            count(*) FILTER (WHERE l.acao = $${iExcluir})::int        AS exclusoes,
            count(*) FILTER (WHERE l.acao = $${iNegado})::int         AS acessos_negados,
            count(*) FILTER (WHERE l.acao = $${iFalha})::int          AS falhas_login
       FROM audit_logs l
       ${filtros.where}`,
    filtros.parametros,
  );
  return rows[0];
}

/** Como `listar`, sem cursor: a exportação leva o recorte inteiro até o teto. */
export async function exportar({ limite, ...criterios }) {
  const filtros = filtrosDaConsulta(criterios);
  const indiceLimite = filtros.adicionarParametro(limite);

  const { rows } = await query(
    `SELECT l.id, l.acao, l.entidade, l.entidade_id, l.auditoria_id,
            l.valores_anteriores, l.valores_novos, l.contexto,
            l.ip, l.user_agent, l.created_at,
            l.usuario_id,
            COALESCE(u.nome, l.usuario_nome) AS usuario_nome,
            ${ROTULO}
       FROM audit_logs l
       ${JOINS}
       ${filtros.where}
      ORDER BY l.id DESC
      LIMIT $${indiceLimite}`,
    filtros.parametros,
  );
  return rows;
}

export default { registrar, listar, buscarPorId, resumo, exportar, sanitizar };
