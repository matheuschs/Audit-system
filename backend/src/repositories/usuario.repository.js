import { query } from '../config/database.js';
import sessaoCache from '../services/auth/sessaoCache.js';
import { Filtros, decodificarCursor, montarPagina } from './base/paginacao.js';

/**
 * Acesso a dados de usuários, perfis e permissões.
 * Sem regra de negócio aqui — apenas SQL.
 */

const COLUNAS_PUBLICAS = [
  'id',
  'nome',
  'email',
  'matricula',
  'telefone',
  'ativo',
  'deve_trocar_senha',
  'perfil_solicitado',
  'ultimo_login_em',
  'created_at',
  'updated_at',
];

/** Projeção pública com prefixo de alias (para queries com JOIN). */
const CAMPOS_PUBLICOS = COLUNAS_PUBLICAS.map((c) => `u.${c}`).join(', ');
/** Projeção pública sem alias (para RETURNING). */
const CAMPOS_RETORNO = COLUNAS_PUBLICAS.join(', ');

export async function buscarPorEmail(email) {
  const { rows } = await query(
    `SELECT u.id, u.nome, u.email, u.senha_hash, u.ativo, u.deve_trocar_senha,
            u.perfil_solicitado, u.tentativas_login, u.bloqueado_ate
       FROM usuarios u
      WHERE u.email = $1 AND u.deleted_at IS NULL`,
    [email],
  );
  return rows[0] ?? null;
}

export async function buscarPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${CAMPOS_PUBLICOS} FROM usuarios u
      WHERE u.id = $1 AND u.deleted_at IS NULL`,
    [id],
  );
  return rows[0] ?? null;
}

/**
 * Estado que o `authenticate` revalida: usuário ativo/não excluído e, quando o token traz a
 * família da sessão, se ela ainda tem refresh token vivo; e se a senha ainda é a provisória.
 * Traz também permissões e vínculos atuais (mesmos filtros de `listarPermissoes`/`listarVinculos`),
 * para a revalidação custar UMA consulta.
 */
export async function buscarEstadoDaSessao(usuarioId, familiaId) {
  const { rows } = await query(
    `SELECT u.ativo, u.deleted_at AS removido_em, u.deve_trocar_senha,
            ($2::uuid IS NULL OR EXISTS (
               SELECT 1 FROM refresh_tokens rt
                WHERE rt.familia_id = $2::uuid AND rt.usuario_id = u.id
                  AND rt.revogado_em IS NULL AND rt.expira_em > now()
            )) AS sessao_ativa,
            COALESCE((SELECT json_agg(x.codigo ORDER BY x.codigo) FROM (
               SELECT DISTINCT pm.codigo
                 FROM usuarios_perfis up
                 JOIN perfis p             ON p.id = up.perfil_id AND p.ativo
                 JOIN perfis_permissoes pp ON pp.perfil_id = p.id
                 JOIN permissoes pm        ON pm.id = pp.permissao_id
                WHERE up.usuario_id = u.id) x), '[]'::json) AS permissoes,
            COALESCE((SELECT json_agg(json_build_object(
                        'perfil', p.codigo, 'escopo_tipo', up.escopo_tipo, 'escopo_id', up.escopo_id))
                 FROM usuarios_perfis up
                 JOIN perfis p ON p.id = up.perfil_id AND p.ativo
                WHERE up.usuario_id = u.id), '[]'::json) AS vinculos
       FROM usuarios u
      WHERE u.id = $1`,
    [usuarioId, familiaId],
  );
  return rows[0] ?? null;
}

export async function buscarSenhaHash(id) {
  const { rows } = await query(
    `SELECT senha_hash FROM usuarios WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  return rows[0]?.senha_hash ?? null;
}

/**
 * Vínculos perfil × escopo do usuário.
 * É a base de tudo em autorização: o token carrega esta lista.
 */
export async function listarVinculos(usuarioId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT up.id, p.codigo AS perfil, up.escopo_tipo, up.escopo_id
       FROM usuarios_perfis up
       JOIN perfis p ON p.id = up.perfil_id AND p.ativo
      WHERE up.usuario_id = $1
      ORDER BY p.ordem, up.escopo_tipo`,
    [usuarioId],
  );
  return rows;
}

/** Códigos de permissão distintos, agregados de todos os perfis do usuário. */
export async function listarPermissoes(usuarioId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT DISTINCT pm.codigo
       FROM usuarios_perfis up
       JOIN perfis p             ON p.id = up.perfil_id AND p.ativo
       JOIN perfis_permissoes pp ON pp.perfil_id = p.id
       JOIN permissoes pm        ON pm.id = pp.permissao_id
      WHERE up.usuario_id = $1
      ORDER BY pm.codigo`,
    [usuarioId],
  );
  return rows.map((r) => r.codigo);
}

/**
 * Usuários ativos que têm um perfil com escopo que ALCANÇA o evento.
 *
 * É a tradução de "quem precisa saber disto" para SQL, usando o mesmo modelo de
 * escopo do resto do sistema (`usuarios_perfis.escopo_tipo`): quem é GLOBAL
 * alcança tudo; quem é REGIONAL alcança a regional do evento; quem é LOJA
 * alcança só aquela loja.
 *
 * Sem `lojaId`/`regionalId` (eventos de usuário e de sistema, que não têm loja)
 * só o escopo GLOBAL alcança — um Gestor de Loja não deve ser avisado de uma
 * falha de integração da rede inteira, e um Diretor regional não é destinatário
 * de coisa que não é da região dele.
 *
 * Devolve telefone e e-mail porque são os endereços dos canais; quem decide se
 * vai usar cada um é o `preferenciaService`.
 */
export async function listarPorPerfilEscopo(
  { perfil, lojaId = null, regionalId = null },
  { client } = {},
) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT DISTINCT u.id, u.nome, u.email, u.telefone
       FROM usuarios u
       JOIN usuarios_perfis up ON up.usuario_id = u.id
       JOIN perfis p           ON p.id = up.perfil_id AND p.ativo
      WHERE p.codigo = $1
        AND u.ativo
        AND u.deleted_at IS NULL
        AND (
          up.escopo_tipo = 'GLOBAL'
          OR ($2::bigint IS NOT NULL AND up.escopo_tipo = 'LOJA'     AND up.escopo_id = $2)
          OR ($3::bigint IS NOT NULL AND up.escopo_tipo = 'REGIONAL' AND up.escopo_id = $3)
        )`,
    [perfil, lojaId, regionalId],
  );
  return rows;
}

/**
 * O escopo deste usuário alcança a loja/regional informada?
 *
 * Usado pela regra administrativa de destinatário do tipo `USUARIO` (um
 * usuário específico apontado na tela de Regras de envio): "link não é
 * autorização" (seção 48 do pedido) vale também aqui — apontar alguém como
 * destinatário de um evento de uma loja não pode furar o escopo RN-35 que já
 * rege o resto do sistema. Sem loja/regional no evento (eventos de usuário ou
 * de sistema), só GLOBAL alcança — mesmo critério de `listarPorPerfilEscopo`.
 */
export async function escopoAlcancaLoja(usuarioId, { lojaId = null, regionalId = null } = {}) {
  const { rows } = await query(
    `SELECT 1
       FROM usuarios_perfis up
      WHERE up.usuario_id = $1
        AND (
          up.escopo_tipo = 'GLOBAL'
          OR ($2::bigint IS NOT NULL AND up.escopo_tipo = 'LOJA'     AND up.escopo_id = $2)
          OR ($3::bigint IS NOT NULL AND up.escopo_tipo = 'REGIONAL' AND up.escopo_id = $3)
        )
      LIMIT 1`,
    [usuarioId, lojaId, regionalId],
  );
  return rows.length > 0;
}

/**
 * Dados de contato de usuários específicos, para os canais de notificação.
 *
 * `perfis` vem agregado num array — o motor de notificações usa isso só para
 * decidir, na contagem cega (`contextoSeguro.podeVerDivergencia`), se este
 * destinatário pode ver resultado/divergência; não é uma segunda fonte de
 * autorização, é leitura do mesmo vínculo que já rege o resto do sistema.
 */
export async function listarContatos(ids, { client } = {}) {
  if (!ids?.length) return [];
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT u.id, u.nome, u.email, u.telefone,
            COALESCE(array_agg(p.codigo) FILTER (WHERE p.codigo IS NOT NULL), '{}') AS perfis
       FROM usuarios u
       LEFT JOIN usuarios_perfis up ON up.usuario_id = u.id
       LEFT JOIN perfis p ON p.id = up.perfil_id AND p.ativo
      WHERE u.id = ANY($1::bigint[]) AND u.ativo AND u.deleted_at IS NULL
      GROUP BY u.id`,
    [ids],
  );
  return rows;
}

/**
 * Usuários ativos, só id/nome/e-mail — para selects de vínculo (responsável,
 * gestor). `perfil` restringe a quem tem esse perfil em qualquer escopo.
 */
export async function listarAtivosResumo({ perfil } = {}) {
  const { rows } = await query(
    `SELECT u.id, u.nome, u.email FROM usuarios u
      WHERE u.ativo AND u.deleted_at IS NULL
        AND ($1::text IS NULL OR EXISTS (
          SELECT 1 FROM usuarios_perfis up JOIN perfis p ON p.id = up.perfil_id
           WHERE up.usuario_id = u.id AND p.codigo = $1))
      ORDER BY u.nome`,
    [perfil ?? null],
  );
  return rows;
}

/** Filtros de busca comuns às duas listagens (completa e de candidatos a equipe). */
function filtrosDeBusca({ q, ativo, perfil, cursor }) {
  const filtros = new Filtros();
  filtros.sempre('u.deleted_at IS NULL');
  if (q) {
    const termo = `%${q}%`;
    filtros.sempre('(u.nome ILIKE ? OR u.email ILIKE ? OR u.matricula ILIKE ?)', termo, termo, termo);
  }
  filtros.seDefinido(ativo, 'u.ativo = ?', (v) => v === true || v === 'true');
  filtros.seDefinido(
    perfil,
    `EXISTS (SELECT 1 FROM usuarios_perfis up
              JOIN perfis p ON p.id = up.perfil_id
             WHERE up.usuario_id = u.id AND p.codigo = ?)`,
  );

  const idCursor = decodificarCursor(cursor);
  if (idCursor) filtros.sempre('u.id > ?', idCursor);
  return filtros;
}

/**
 * Candidatos a equipe de auditoria: ativos, com algum perfil e sem ADMIN/Diretoria (quem conduz e
 * conta não é essa gente). É o diretório de quem tem `usuario.listar` mas não administra usuários.
 * Só o que o seletor de equipe usa: nome, e-mail, matrícula e os CÓDIGOS dos perfis (o assistente
 * tira o Gestor de Loja da lista de auditores); nada de telefone, acesso ou escopo.
 */
const SO_CANDIDATOS_A_EQUIPE = `u.ativo
  AND EXISTS (SELECT 1 FROM usuarios_perfis up WHERE up.usuario_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM usuarios_perfis up JOIN perfis p ON p.id = up.perfil_id
                   WHERE up.usuario_id = u.id AND p.codigo IN ('ADMIN', 'DIRETORIA'))`;

const PROJECAO_CANDIDATO = `u.id, u.nome, u.email, u.matricula,
  COALESCE((SELECT json_agg(json_build_object('perfil', p.codigo) ORDER BY p.ordem)
              FROM usuarios_perfis up JOIN perfis p ON p.id = up.perfil_id
             WHERE up.usuario_id = u.id), '[]'::json) AS vinculos`;

export async function listarCandidatosEquipe({ q, perfil, cursor, limite }) {
  const filtros = filtrosDeBusca({ q, perfil, cursor });
  filtros.sempre(SO_CANDIDATOS_A_EQUIPE);
  const indiceLimite = filtros.adicionarParametro(limite + 1);

  const { rows } = await query(
    `SELECT ${PROJECAO_CANDIDATO} FROM usuarios u ${filtros.where} ORDER BY u.id LIMIT $${indiceLimite}`,
    filtros.parametros,
  );
  return montarPagina(rows, limite);
}

export async function buscarCandidatoEquipe(id) {
  const { rows } = await query(
    `SELECT ${PROJECAO_CANDIDATO} FROM usuarios u
      WHERE u.id = $1 AND u.deleted_at IS NULL AND ${SO_CANDIDATOS_A_EQUIPE}`,
    [id],
  );
  return rows[0] ?? null;
}

export async function listar({ q, ativo, perfil, cursor, limite }) {
  const filtros = filtrosDeBusca({ q, ativo, perfil, cursor });
  const indiceLimite = filtros.adicionarParametro(limite + 1);

  const { rows } = await query(
    `SELECT ${CAMPOS_PUBLICOS},
            COALESCE(
              (SELECT json_agg(json_build_object(
                        'perfil', p.codigo,
                        'escopo_tipo', up.escopo_tipo,
                        'escopo_id', up.escopo_id) ORDER BY p.ordem)
                 FROM usuarios_perfis up
                 JOIN perfis p ON p.id = up.perfil_id
                WHERE up.usuario_id = u.id),
              '[]'::json) AS vinculos
       FROM usuarios u
       ${filtros.where}
      ORDER BY u.id
      LIMIT $${indiceLimite}`,
    filtros.parametros,
  );

  return montarPagina(rows, limite);
}

export async function criar(dados, { client }) {
  const { rows } = await client.query(
    `INSERT INTO usuarios (nome, email, senha_hash, matricula, telefone,
                           ativo, deve_trocar_senha, created_by, updated_by, perfil_solicitado)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9)
     RETURNING ${CAMPOS_RETORNO}`,
    [
      dados.nome,
      dados.email,
      dados.senha_hash,
      dados.matricula ?? null,
      dados.telefone ?? null,
      dados.ativo ?? true,
      dados.deve_trocar_senha ?? true,
      dados.autor_id ?? null,
      dados.perfil_solicitado ?? null,
    ],
  );
  return rows[0];
}

export async function atualizar(id, dados, { client }) {
  const { rows } = await client.query(
    `UPDATE usuarios
        SET nome       = COALESCE($2, nome),
            email      = COALESCE($3, email),
            matricula  = COALESCE($4, matricula),
            telefone   = COALESCE($5, telefone),
            ativo      = COALESCE($6, ativo),
            updated_by = $7
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING ${CAMPOS_RETORNO}`,
    [
      id,
      dados.nome ?? null,
      dados.email ?? null,
      dados.matricula ?? null,
      dados.telefone ?? null,
      dados.ativo ?? null,
      dados.autor_id ?? null,
    ],
  );
  sessaoCache.invalidarUsuario(id, client);
  return rows[0] ?? null;
}

export async function definirSenha(id, senhaHash, { client, deveTrocar = false }) {
  const executor = client ?? { query };
  await executor.query(
    `UPDATE usuarios
        SET senha_hash = $2, deve_trocar_senha = $3,
            tentativas_login = 0, bloqueado_ate = NULL
      WHERE id = $1`,
    [id, senhaHash, deveTrocar],
  );
  sessaoCache.invalidarUsuario(id, client);
}

export async function desativar(id, autorId, { client }) {
  const { rowCount } = await client.query(
    `UPDATE usuarios
        SET deleted_at = now(), deleted_by = $2, ativo = FALSE, updated_by = $2
      WHERE id = $1 AND deleted_at IS NULL`,
    [id, autorId],
  );
  sessaoCache.invalidarUsuario(id, client);
  return rowCount > 0;
}

// --- controle de tentativas de login ---------------------------------------

export async function registrarLoginSucesso(id) {
  await query(
    `UPDATE usuarios
        SET ultimo_login_em = now(), tentativas_login = 0, bloqueado_ate = NULL
      WHERE id = $1`,
    [id],
  );
}

// --- vínculos de perfil ----------------------------------------------------

export async function vincularPerfil({ usuarioId, perfilId, escopoTipo, escopoId, autorId }, { client }) {
  const { rows } = await client.query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo, escopo_id, created_by)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, usuario_id, perfil_id, escopo_tipo, escopo_id`,
    [usuarioId, perfilId, escopoTipo, escopoId ?? null, autorId ?? null],
  );
  sessaoCache.invalidarUsuario(usuarioId, client);
  return rows[0];
}

export async function removerVinculo(vinculoId, usuarioId, { client }) {
  const { rows } = await client.query(
    `DELETE FROM usuarios_perfis
      WHERE id = $1 AND usuario_id = $2
      RETURNING id, perfil_id, escopo_tipo, escopo_id`,
    [vinculoId, usuarioId],
  );
  sessaoCache.invalidarUsuario(usuarioId, client);
  return rows[0] ?? null;
}

/**
 * Nomes legíveis dos vínculos GLOBAL/REGIONAL/LOJA informados — "Resumo do
 * meu acesso" da home do Auditor é a única tela que precisa traduzir
 * `escopo_tipo`/`escopo_id` em texto (o frontend só tem `vinculos` crus da
 * sessão, sem nome de loja/regional cacheado). Uma consulta por tipo, nunca
 * uma por vínculo — a lista de vínculos de um usuário é sempre pequena, mas
 * não há razão para N idas ao banco quando duas bastam.
 */
export async function nomesDosVinculos(vinculos, { client } = {}) {
  const executor = client ?? { query };
  if ((vinculos ?? []).some((v) => v.escopo_tipo === 'GLOBAL')) return ['Todas as lojas'];

  const regionalIds = vinculos.filter((v) => v.escopo_tipo === 'REGIONAL').map((v) => v.escopo_id);
  const lojaIds = vinculos.filter((v) => v.escopo_tipo === 'LOJA').map((v) => v.escopo_id);

  const [regionais, lojas] = await Promise.all([
    regionalIds.length
      ? executor.query('SELECT nome FROM regionais WHERE id = ANY($1::bigint[]) ORDER BY nome', [regionalIds])
      : { rows: [] },
    lojaIds.length
      ? executor.query(
        'SELECT nome_loja FROM lojas WHERE id = ANY($1::bigint[]) ORDER BY nome_loja',
        [lojaIds],
      )
      : { rows: [] },
  ]);

  return [
    ...regionais.rows.map((r) => `Regional ${r.nome}`),
    ...lojas.rows.map((l) => l.nome_loja),
  ];
}

export default {
  buscarEstadoDaSessao,
  listarCandidatosEquipe,
  buscarCandidatoEquipe,
  listarAtivosResumo,
  buscarPorEmail,
  buscarPorId,
  buscarSenhaHash,
  listarVinculos,
  listarPermissoes,
  listarPorPerfilEscopo,
  escopoAlcancaLoja,
  nomesDosVinculos,
  listarContatos,
  listar,
  criar,
  atualizar,
  definirSenha,
  desativar,
  registrarLoginSucesso,
  vincularPerfil,
  removerVinculo,
};
