import { query } from '../config/database.js';
import cacheService from '../services/cache/cacheService.js';
import { Filtros, decodificarCursor, montarPagina } from './base/paginacao.js';

/** Auditorias, áreas, equipe e histórico de status. */

const COLUNAS = `
  a.id, a.numero, a.loja_id, a.tipo, a.categorias, a.status, a.descricao, a.data_prevista,
  a.hora_inicio_prevista, a.hora_fim_prevista,
  a.usa_areas, a.setores_atribuidos, a.setores_livres, a.snapshot_id, a.iniciada_em, a.contagem_finalizada_em,
  a.analise_iniciada_em, a.finalizada_em, a.cancelada_em,
  a.motivo_cancelamento, a.observacoes, a.justificativa_encerramento,
  a.created_at, a.updated_at, a.created_by`;

const DADOS_LOJA = `
  l.codigo_loja, l.nome_loja, l.canal AS loja_canal, l.estado AS loja_estado, l.cidade AS loja_cidade,
  l.regional_id, r.nome AS regional_nome, l.marca_id, m.nome AS marca_nome`;

const JOIN_LOJA = `
  JOIN lojas l ON l.id = a.loja_id
  LEFT JOIN regionais r ON r.id = l.regional_id
  LEFT JOIN marcas    m ON m.id = l.marca_id`;

/**
 * Auditorias na janela em que movimentação faz sentido (RN-15) — usada só
 * pelo poller de ERP (`jobs/erpPoller.js`) para saber quais auditorias
 * varrer a cada ciclo. Sem paginação de propósito: o volume é "auditorias em
 * andamento agora", não o histórico inteiro.
 */
export async function listarElegiveisErp(statusList) {
  const { rows } = await query(
    `SELECT id, loja_id, status FROM auditorias WHERE status = ANY($1::text[])`,
    [statusList],
  );
  return rows;
}

export async function proximoNumero({ client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT 'AUD-' || to_char(now(), 'YYYY') || '-' ||
            lpad(nextval('auditoria_numero_seq')::text, 6, '0') AS numero`,
  );
  return rows[0].numero;
}

export async function listar(filtros, { montarFiltroEscopo } = {}) {
  const f = new Filtros();

  if (filtros.q) {
    const termo = `%${filtros.q}%`;
    f.sempre('(a.numero ILIKE ? OR l.nome_loja ILIKE ? OR l.codigo_loja ILIKE ?)', termo, termo, termo);
  }
  f.seDefinido(filtros.loja_id, 'a.loja_id = ?');
  f.seDefinido(filtros.codigo_loja, 'l.codigo_loja = ?');
  f.seDefinido(filtros.regional_id, 'l.regional_id = ?');
  f.seDefinido(filtros.marca_id, 'l.marca_id = ?');
  f.seDefinido(filtros.uf, 'l.estado = ?', (v) => String(v).toUpperCase());
  f.seDefinido(filtros.cidade, 'l.cidade ILIKE ?', (v) => `%${v}%`);
  f.seDefinido(filtros.tipo, 'a.tipo = ?');
  f.seDefinido(filtros.data_inicio, 'a.data_prevista >= ?');
  f.seDefinido(filtros.data_fim, 'a.data_prevista <= ?');

  if (filtros.status?.length) {
    f.sempre('a.status = ANY(?::text[])', filtros.status);
  }

  if (filtros.auditor_id) {
    f.sempre(
      `EXISTS (SELECT 1 FROM auditoria_participantes ap
                WHERE ap.auditoria_id = a.id AND ap.usuario_id = ? AND ap.ativo)`,
      filtros.auditor_id,
    );
  }

  // Auditoria "crítica" = a que TEM ao menos uma divergência daquela
  // criticidade ainda sem tratativa aprovada. É a leitura de risco que a
  // Central usa nos cartões; expor o mesmo filtro aqui é o que faz o link
  // "3 auditorias críticas" abrir a lista com exatamente aquelas três, em
  // vez de mandar o gestor filtrar de novo na mão.
  if (filtros.criticidade) {
    f.sempre(
      `EXISTS (SELECT 1 FROM auditoria_itens_resultado r
                WHERE r.auditoria_id = a.id
                  AND r.criticidade_codigo = ?
                  AND r.classificacao NOT IN ('CONFORME', 'CONFORME_APOS_RECONTAGEM')
                  AND r.status_tratativa <> 'APROVADA')`,
      filtros.criticidade,
    );
  }

  if (montarFiltroEscopo) {
    const escopo = montarFiltroEscopo(f.proximoIndice());
    f.condicoes.push(escopo.sql);
    f.parametros.push(...escopo.parametros);
  }

  const cursor = decodificarCursor(filtros.cursor);
  if (cursor) f.sempre('a.id < ?', cursor);

  const indiceLimite = f.adicionarParametro(filtros.limite + 1);

  // `acuracidade_sku` e o auditor responsável entram aqui (e não numa consulta
  // por linha da tela que os pede) porque toda listagem de auditoria quer as
  // duas colunas: a Central mostra as cinco mais recentes com conformidade e
  // responsável, e a própria página de Auditorias passa a poder mostrá-las.
  //
  // `auditoria_indicadores` tem `auditoria_id` como PK — 1:1 com a auditoria,
  // então o LEFT JOIN direto não multiplica linha. Já
  // `auditoria_participantes` é 1:N, e é o `LIMIT 1` dentro do LATERAL que
  // impede a auditoria com dois auditores de aparecer duas vezes na lista.
  // `ORDER BY ap.id` torna a escolha determinística — sem ele, a mesma
  // auditoria poderia mostrar auditores diferentes entre duas cargas da tela.
  //
  // O papel é o MESMO critério de `centralRepo.operacao` (`ativo AND
  // papel = 'AUDITOR'`): duas noções de "o auditor da auditoria" fariam o nome
  // aqui contradizer o ranking de desempenho. Auditoria com mais de um auditor
  // mostra o primeiro; `total_participantes` já sinaliza que há mais, e a tela
  // de detalhe traz a equipe inteira.
  const { rows } = await query(
    `SELECT ${COLUNAS}, ${DADOS_LOJA},
            (SELECT count(*)::int FROM auditoria_participantes ap
              WHERE ap.auditoria_id = a.id AND ap.ativo) AS total_participantes,
            (SELECT count(*)::int FROM auditoria_reaberturas rb
              WHERE rb.auditoria_id = a.id) AS total_reaberturas,
            s.total_skus, s.total_valor_custo,
            ind.acuracidade_sku,
            aud.usuario_id AS auditor_id, aud.usuario_nome AS auditor_nome,
            cr.id AS criador_id, cr.nome AS criador_nome
       FROM auditorias a
       ${JOIN_LOJA}
       LEFT JOIN usuarios cr ON cr.id = a.created_by
       LEFT JOIN auditoria_snapshots s ON s.id = a.snapshot_id
       LEFT JOIN auditoria_indicadores ind ON ind.auditoria_id = a.id
       LEFT JOIN LATERAL (
         SELECT ap.usuario_id, u.nome AS usuario_nome
           FROM auditoria_participantes ap
           JOIN usuarios u ON u.id = ap.usuario_id
          WHERE ap.auditoria_id = a.id AND ap.ativo AND ap.papel = 'AUDITOR'
          ORDER BY ap.id
          LIMIT 1
       ) aud ON TRUE
       ${f.where}
      ORDER BY a.id DESC
      LIMIT $${indiceLimite}`,
    f.parametros,
  );

  return montarPagina(rows, filtros.limite);
}

export async function buscarPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS}, a.parametros_congelados, ${DADOS_LOJA},
            s.versao AS snapshot_versao, s.total_skus, s.total_quantidade,
            s.total_valor_custo, s.total_valor_venda, s.congelado_em AS snapshot_congelado_em,
            s.gerado_em AS snapshot_gerado_em, s.hash_conteudo AS snapshot_hash,
            -- RN-33: uma auditoria reaberta precisa ser sinalizável em todo
            -- relatório e dashboard. Uma contagem aqui é mais barato do que
            -- toda tela que exibe a auditoria ter de fazer o próprio JOIN.
            (SELECT count(*)::int FROM auditoria_reaberturas rb
              WHERE rb.auditoria_id = a.id) AS total_reaberturas
       FROM auditorias a
       ${JOIN_LOJA}
       LEFT JOIN auditoria_snapshots s ON s.id = a.snapshot_id
      WHERE a.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

/**
 * Trava a linha antes de avaliar guarda e transicionar.
 * Sem isso, dois gestores clicando "Iniciar" ao mesmo tempo passariam ambos
 * pela verificação de status antes de qualquer um gravar.
 */
export async function travarParaAtualizacao(id, client) {
  const { rows } = await client.query(
    `SELECT ${COLUNAS}, a.parametros_congelados, l.regional_id
       FROM auditorias a
       JOIN lojas l ON l.id = a.loja_id
      WHERE a.id = $1
      FOR UPDATE OF a`,
    [id],
  );
  return rows[0] ?? null;
}

export async function criar(dados, { client }) {
  const numero = await proximoNumero({ client });
  const { rows } = await client.query(
    `INSERT INTO auditorias
       (numero, loja_id, tipo, categorias, descricao, data_prevista,
        hora_inicio_prevista, hora_fim_prevista, usa_areas, observacoes,
        created_by, updated_by)
     VALUES ($1,$2,COALESCE($3,'GERAL'),$4::text[],$5,$6,$7::time,$8::time,COALESCE($9,FALSE),$10,$11,$11)
     RETURNING id`,
    [
      numero, dados.loja_id, dados.tipo ?? null, dados.categorias ?? null, dados.descricao ?? null,
      dados.data_prevista, dados.hora_inicio_prevista ?? null, dados.hora_fim_prevista ?? null,
      dados.usa_areas ?? null, dados.observacoes ?? null,
      dados.autor_id ?? null,
    ],
  );
  return rows[0].id;
}

/**
 * `categorias` e o horário previsto saem da COALESCE de propósito: o service
 * (auditoriaService.atualizar) já resolveu o valor final (manter, trocar ou
 * limpar) antes de chamar este método. Para `categorias` isso é exigido pelo
 * CHECK ao sair de CICLICA; para o horário é o único jeito de um PUT
 * conseguir REMOVER um horário já salvo (voltar a NULL) — COALESCE nunca
 * limparia um campo, só preencheria os ausentes.
 */
export async function atualizarCabecalho(id, dados, { client }) {
  const { rowCount } = await client.query(
    `UPDATE auditorias SET
        tipo                  = COALESCE($2, tipo),
        categorias            = $8::text[],
        descricao             = COALESCE($3, descricao),
        data_prevista         = COALESCE($4, data_prevista),
        hora_inicio_prevista  = $9::time,
        hora_fim_prevista     = $10::time,
        usa_areas             = COALESCE($5, usa_areas),
        observacoes           = COALESCE($6, observacoes),
        updated_by            = $7
      WHERE id = $1`,
    [
      id, dados.tipo ?? null, dados.descricao ?? null, dados.data_prevista ?? null,
      dados.usa_areas ?? null, dados.observacoes ?? null, dados.autor_id ?? null,
      dados.categorias ?? null, dados.hora_inicio_prevista ?? null, dados.hora_fim_prevista ?? null,
    ],
  );
  return rowCount > 0;
}

export async function definirSnapshot(id, snapshotId, { client }) {
  await client.query('UPDATE auditorias SET snapshot_id = $2 WHERE id = $1', [id, snapshotId]);
}

export async function congelarParametros(id, parametros, { client }) {
  await client.query(
    'UPDATE auditorias SET parametros_congelados = $2::jsonb WHERE id = $1',
    [id, JSON.stringify(parametros)],
  );
}

// --- áreas -----------------------------------------------------------------

export async function listarAreas(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT id, auditoria_id, codigo, nome, linha, rack, tipo, ordem, status, padrao,
            iniciada_em, concluida_em, concluida_por
       FROM auditoria_areas WHERE auditoria_id = $1 ORDER BY ordem, id`,
    [auditoriaId],
  );
  return rows;
}

export async function criarArea(dados, { client }) {
  const { rows } = await client.query(
    `INSERT INTO auditoria_areas (auditoria_id, codigo, nome, linha, rack, tipo, ordem, padrao, created_by)
     VALUES ($1,$2,$3,$4,$8,COALESCE($9,'SETOR'),COALESCE($5,0),COALESCE($6,FALSE),$7)
     RETURNING id, auditoria_id, codigo, nome, linha, rack, tipo, ordem, status, padrao`,
    [
      dados.auditoria_id, dados.codigo, dados.nome, dados.linha ?? null, dados.ordem ?? null,
      dados.padrao ?? null, dados.autor_id ?? null, dados.rack ?? null, dados.tipo ?? null,
    ],
  );
  return rows[0];
}

/**
 * Setores livres: corrige coluna (nome), linha e rack de um setor. `linha` e
 * `rack` só mudam quando vêm no pedido — `undefined` mantém o atual, `null` apaga.
 */
export async function editarSetor(areaId, auditoriaId, { nome, linha, rack }, { client }) {
  const { rows } = await client.query(
    `UPDATE auditoria_areas
        SET nome = COALESCE($3, nome),
            linha = CASE WHEN $4::boolean THEN $5 ELSE linha END,
            rack = CASE WHEN $6::boolean THEN $7::integer ELSE rack END
      WHERE id = $1 AND auditoria_id = $2 AND NOT padrao
      RETURNING id, auditoria_id, codigo, nome, linha, rack, tipo, ordem, status, padrao`,
    [areaId, auditoriaId, nome ?? null, linha !== undefined, linha ?? null, rack !== undefined, rack ?? null],
  );
  return rows[0] ?? null;
}

/** Quantas leituras (de qualquer contagem) apontam para o setor. */
export async function leiturasDoSetor(areaId, { client }) {
  const { rows } = await client.query(
    'SELECT count(*)::int AS total FROM auditoria_scans WHERE area_id = $1',
    [areaId],
  );
  return rows[0].total;
}

/**
 * Remove um setor sem leitura nenhuma. O agregado zerado que algum pré-semeio
 * tenha deixado vai junto; as partes caem pelo CASCADE da migration 041.
 */
export async function removerSetor(areaId, auditoriaId, { client }) {
  await client.query(
    `DELETE FROM auditoria_contagem_itens
      WHERE area_id = $1 AND total_scans = 0 AND quantidade = 0`,
    [areaId],
  );
  const { rows } = await client.query(
    `DELETE FROM auditoria_areas WHERE id = $1 AND auditoria_id = $2 AND NOT padrao
     RETURNING id, codigo, nome, linha`,
    [areaId, auditoriaId],
  );
  return rows[0] ?? null;
}

/**
 * Apaga o setor E tudo que foi bipado nele (RN-64): leituras, os fotos/evidências delas, as análises
 * de IA, o agregado por produto e as recontagens por edição que passavam por ele. A liberação do
 * trigger de imutabilidade vale só nesta transação (`set_config(..., true)`).
 * Devolve o que saiu, para a trilha.
 */
export async function apagarSetorComLeituras(areaId, auditoriaId, { client }) {
  await client.query("SELECT set_config('sl.apagando_setor', 'on', true)");

  const { rows: [leituras] } = await client.query(
    `SELECT count(*)::int AS total,
            count(DISTINCT produto_id)::int AS produtos,
            COALESCE(sum(quantidade_aplicada) FILTER (WHERE status = 'APLICADO'), 0)::text AS unidades
       FROM auditoria_scans WHERE area_id = $1 AND auditoria_id = $2`,
    [areaId, auditoriaId],
  );

  // Evidência de leitura exige scan_id (CHECK): sai junto, não dá para só desvincular.
  await client.query(
    `DELETE FROM auditoria_evidencias
      WHERE scan_id IN (SELECT id FROM auditoria_scans WHERE area_id = $1 AND auditoria_id = $2)`,
    [areaId, auditoriaId],
  );
  await client.query('DELETE FROM auditoria_contagem_ia_analises WHERE area_id = $1', [areaId]);
  // Recontagem por edição que somava este setor perde o sentido: o produto volta a valer o que foi bipado.
  await client.query(
    `DELETE FROM auditoria_ajustes_quantidade
      WHERE id IN (SELECT ajuste_id FROM auditoria_ajuste_setores WHERE area_id = $1)`,
    [areaId],
  );
  // Todas as leituras (e os estornos delas, que são do mesmo setor) num comando só: a FK de estorno
  // é conferida no fim dele.
  await client.query('DELETE FROM auditoria_scans WHERE area_id = $1 AND auditoria_id = $2', [areaId, auditoriaId]);
  await client.query('DELETE FROM auditoria_contagem_itens WHERE area_id = $1', [areaId]);

  const { rows } = await client.query(
    `DELETE FROM auditoria_areas WHERE id = $1 AND auditoria_id = $2 AND NOT padrao
     RETURNING id, codigo, nome, linha, tipo`,
    [areaId, auditoriaId],
  );
  return { area: rows[0] ?? null, leituras };
}

/**
 * Renomeia uma área ("setor" na UI do Auditor). Só o nome muda — `codigo` é
 * a chave estável usada em `scans`/`contagem_itens`/relatórios, renomeá-lo
 * teria efeito bem mais amplo do que "corrigir o texto exibido".
 */
export async function renomearArea(areaId, auditoriaId, nome, { client }) {
  const { rows } = await client.query(
    `UPDATE auditoria_areas SET nome = $3
      WHERE id = $1 AND auditoria_id = $2
      RETURNING id, auditoria_id, codigo, nome, ordem, status, padrao`,
    [areaId, auditoriaId, nome],
  );
  return rows[0] ?? null;
}

/**
 * Reordena as áreas em lote — um `UPDATE ... FROM UNNEST` só, não N updates:
 * mesma técnica de `preSemearItens` acima. Um único statement evita a janela
 * em que uma reordenação fica "meio aplicada" se o processo cair no meio de
 * um laço de updates.
 */
export async function reordenarAreas(auditoriaId, areaIds, ordens, { client }) {
  if (!areaIds.length) return [];

  await client.query(
    `UPDATE auditoria_areas ar
        SET ordem = t.ordem
       FROM UNNEST($2::bigint[], $3::int[]) AS t(area_id, ordem)
      WHERE ar.id = t.area_id AND ar.auditoria_id = $1`,
    [auditoriaId, areaIds, ordens],
  );

  return listarAreas(auditoriaId, { client });
}

/**
 * Devolve as áreas para PENDENTE ao abrir uma recontagem.
 *
 * Sem isto, as áreas concluídas na primeira contagem continuariam concluídas e
 * a guarda de encerramento (RN-14) liberaria a recontagem sem ninguém ter
 * percorrido área nenhuma.
 */
export async function reabrirAreas(auditoriaId, { client }) {
  const { rowCount } = await client.query(
    `UPDATE auditoria_areas
        SET status = 'PENDENTE', concluida_em = NULL, concluida_por = NULL
      WHERE auditoria_id = $1 AND status <> 'PENDENTE'`,
    [auditoriaId],
  );
  return rowCount;
}

// `auditoriaId` no WHERE: sem ele dava para concluir/iniciar a área de OUTRA
// auditoria só trocando o id na URL (a rota confere o acesso à auditoria da
// URL, não a dona da área).
export async function concluirArea(areaId, autorId, { client, auditoriaId }) {
  const { rows } = await client.query(
    `UPDATE auditoria_areas
        SET status = 'CONCLUIDA', concluida_em = now(), concluida_por = $2
      WHERE id = $1 AND auditoria_id = $3 AND status <> 'CONCLUIDA'
      RETURNING id, auditoria_id, codigo, nome, status`,
    [areaId, autorId, auditoriaId],
  );
  return rows[0] ?? null;
}

/**
 * Inicia a contagem de uma área ("setor" na UI do Auditor, S03) —
 * PENDENTE → EM_CONTAGEM. `WHERE status = 'PENDENTE'` (não `<> 'EM_CONTAGEM'`
 * como `concluirArea` faz para CONCLUIDA) de propósito: iniciar uma área já
 * concluída não faz sentido nenhum, diferente de concluir de novo uma que já
 * está concluída (idempotente). Devolve `null` tanto para área inexistente
 * quanto para área que já saiu de PENDENTE — quem chama decide a mensagem.
 */
export async function iniciarArea(areaId, { client, auditoriaId }) {
  const { rows } = await client.query(
    `UPDATE auditoria_areas
        SET status = 'EM_CONTAGEM', iniciada_em = COALESCE(iniciada_em, now())
      WHERE id = $1 AND auditoria_id = $2 AND status = 'PENDENTE'
      RETURNING id, auditoria_id, codigo, nome, ordem, status`,
    [areaId, auditoriaId],
  );
  return rows[0] ?? null;
}

/**
 * "Minhas auditorias" (tela inicial do Auditor): as auditorias ABERTAS em que
 * ele conta, cada uma com os setores dele e a situação da parte de cada um.
 *
 * Entra a auditoria em que o usuário é AUDITOR ativo, mesmo sem setor ainda:
 * os setores são livres e podem ser criados por ele no dia (03/11/2026).
 * Finalizada, cancelada e a que já saiu da contagem
 * não aparecem — para o auditor não há mais o que fazer nelas.
 *
 * Nada de custo, saldo ou divergência: mesma disciplina de
 * `proximasDoAuditor` (contagem cega, RN-07).
 */
export async function minhasDoAuditor(usuarioId) {
  const { rows } = await query(
    `SELECT a.id, a.numero, a.tipo, a.status, a.data_prevista,
            a.hora_inicio_prevista, a.hora_fim_prevista,
            a.setores_atribuidos, a.setores_livres, a.usa_areas, l.nome_loja,
            CASE
              WHEN a.data_prevista < CURRENT_DATE
               AND a.status IN ('EM_CONTAGEM','EM_RECONTAGEM') THEN 'ATRASADA'
              WHEN a.data_prevista = CURRENT_DATE               THEN 'HOJE'
              WHEN a.status IN ('EM_CONTAGEM','EM_RECONTAGEM')  THEN 'HOJE'
              -- Setores livres: contagem encerrada, recontagem por edição aberta.
              WHEN a.status IN ('CONTAGEM_FINALIZADA','EM_ANALISE') THEN 'HOJE'
              ELSE 'PROXIMA'
            END AS grupo,
            -- Setores livres (03/11/2026): TODOS os setores da auditoria, com a
            -- parte de quem pergunta quando ele já bipou em algum.
            COALESCE(
              json_agg(json_build_object(
                'id', ar.id, 'nome', ar.nome, 'linha', ar.linha, 'rack', ar.rack, 'tipo', ar.tipo, 'ordem', ar.ordem,
                'minha_parte', aa.status, 'setor_status', ar.status
              ) ORDER BY ar.ordem, ar.id)
                -- Livre: todos os setores; atribuído (antigo): só os da pessoa.
                FILTER (WHERE ar.id IS NOT NULL AND (a.setores_livres OR aa.id IS NOT NULL)),
              '[]'::json
            ) AS meus_setores
       FROM auditorias a
       JOIN lojas l ON l.id = a.loja_id
       JOIN auditoria_participantes ap
         ON ap.auditoria_id = a.id AND ap.usuario_id = $1
        AND ap.papel = 'AUDITOR' AND ap.ativo
       LEFT JOIN auditoria_areas ar
         ON ar.auditoria_id = a.id AND a.setores_atribuidos AND NOT ar.padrao
       LEFT JOIN auditoria_area_auditores aa
         ON aa.area_id = ar.id AND aa.usuario_id = $1 AND aa.ativo
      WHERE (a.status IN ('AGENDADA','PREPARANDO','EM_CONTAGEM','EM_RECONTAGEM')
             -- Setores livres (03/11/2026): depois da contagem o auditor ainda
             -- tem o que fazer — corrigir quantidades na tela de divergências.
             OR (a.setores_livres AND a.status IN ('CONTAGEM_FINALIZADA','EM_ANALISE')))
      GROUP BY a.id, l.nome_loja
     -- No modelo ATRIBUIDO a auditoria so aparece para quem recebeu algum
     -- setor; no LIVRE a parte so nasce no primeiro bip, entao exigir uma
     -- aqui faria a auditoria sumir justamente de quem ainda nao comecou --
     -- quem mais precisa acha-la. Nele basta ser AUDITOR da equipe, que o
     -- JOIN em auditoria_participantes acima ja garante.
     HAVING NOT a.setores_atribuidos OR a.setores_livres OR count(aa.id) > 0
      ORDER BY (a.status IN ('EM_CONTAGEM','EM_RECONTAGEM')) DESC, a.data_prevista, a.hora_inicio_prevista NULLS LAST, a.id`,
    [usuarioId],
  );
  return rows;
}

// --- setores atribuídos (auditoria_area_auditores, migration 041) ----------
//
// A "parte" de cada auditor em cada setor. Só existe em auditorias com
// `setores_atribuidos`; o setor fecha quando todas as partes ATIVAS fecham.

/**
 * Liga o modelo de setores da auditoria — as DUAS bandeiras, e o nome diz
 * isso: `setores_atribuidos` dá a estrutura (partes, fechamento, roteamento
 * da recontagem) e `setores_livres` (RN-47) o afrouxamento (criar setor na
 * contagem, bipar em qualquer um). Elas andam juntas em toda auditoria nova;
 * separá-las criaria uma quarta combinação que ninguém projetou.
 */
export async function marcarModeloDeSetores(auditoriaId, { client }) {
  // Os dois juntos: `setores_atribuidos` dá o modelo (partes, fechamento,
  // roteamento da recontagem) e `setores_livres` (migration 043) libera criar
  // setor durante a contagem e bipar em qualquer um. Auditoria nova nasce
  // sempre assim; as antigas continuam com `setores_livres = FALSE`.
  await client.query(
    'UPDATE auditorias SET setores_atribuidos = TRUE, setores_livres = TRUE WHERE id = $1',
    [auditoriaId],
  );
}

/** Partes ativas da auditoria (ou de um setor), com o nome de cada auditor. */
export async function listarAtribuicoes(auditoriaId, { areaId = null, client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT aa.id, aa.area_id, aa.usuario_id, aa.status, aa.iniciada_em, aa.concluida_em,
            u.nome AS usuario_nome
       FROM auditoria_area_auditores aa
       JOIN usuarios u ON u.id = aa.usuario_id
      WHERE aa.auditoria_id = $1 AND aa.ativo
        AND ($2::bigint IS NULL OR aa.area_id = $2)
      ORDER BY aa.area_id, u.nome`,
    [auditoriaId, areaId],
  );
  return rows;
}

/** A parte ativa deste usuário neste setor, travada para atualização. */
export async function atribuicaoDoUsuario(auditoriaId, areaId, usuarioId, { client, travar = false }) {
  const { rows } = await client.query(
    `SELECT id, area_id, usuario_id, status FROM auditoria_area_auditores
      WHERE auditoria_id = $1 AND area_id = $2 AND usuario_id = $3 AND ativo
      ${travar ? 'FOR UPDATE' : ''}`,
    [auditoriaId, areaId, usuarioId],
  );
  return rows[0] ?? null;
}

/**
 * Substitui o conjunto de auditores de um setor (antes do início): quem saiu
 * da lista é desativado, quem entrou ganha parte nova, quem ficou não muda.
 */
export async function definirAuditoresDoSetor(auditoriaId, areaId, usuarioIds, autorId, { client }) {
  await client.query(
    `UPDATE auditoria_area_auditores SET ativo = FALSE
      WHERE auditoria_id = $1 AND area_id = $2 AND ativo
        AND NOT (usuario_id = ANY($3::bigint[]))`,
    [auditoriaId, areaId, usuarioIds],
  );
  await client.query(
    `INSERT INTO auditoria_area_auditores (auditoria_id, area_id, usuario_id, created_by)
     SELECT $1, $2, u, $4 FROM UNNEST($3::bigint[]) AS u
     ON CONFLICT (area_id, usuario_id) WHERE ativo DO NOTHING`,
    [auditoriaId, areaId, usuarioIds, autorId],
  );
}

/**
 * A parte deste auditor neste setor, criada no primeiro contato se ainda não
 * existir — o coração do modelo de setores livres.
 *
 * No modelo atribuído a parte nasce no planejamento, quando o Gestor distribui
 * a equipe. No livre ela nasce aqui: na primeira leitura ou no "Começar". É o
 * que registra QUEM contou cada setor sem obrigar ninguém a distribuir a
 * equipe antes da contagem, e é também o que mantém de pé, sem alteração, o
 * fechamento por partes, a troca de auditor e o roteamento da recontagem —
 * os três continuam lendo esta mesma tabela.
 */
export async function garantirParte(auditoriaId, areaId, usuarioId, autorId, { client }) {
  await client.query(
    `INSERT INTO auditoria_area_auditores (auditoria_id, area_id, usuario_id, created_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (area_id, usuario_id) WHERE ativo DO NOTHING`,
    [auditoriaId, areaId, usuarioId, autorId],
  );
  return atribuicaoDoUsuario(auditoriaId, areaId, usuarioId, { client, travar: true });
}

/**
 * Um setor com esta coluna (nome) e linha já existe nesta auditoria?
 *
 * Compara sem acento e sem caixa (`unaccent` + `lower`), porque o auditor
 * digita no corredor, no celular: "Perfumaria", "perfumaria" e "Perfumária"
 * são o MESMO setor, e deixá-los virar três atrapalha justamente a busca do
 * SKU depois — que é a razão de o setor existir. Desde 04/11/2026 o setor é
 * rack + coluna + linha: "3" linha 1 e "3" linha 2 são setores diferentes, e o mesmo vale
 * para o rack (só na VD).
 *
 * A checagem é no serviço, não um índice único: `unaccent()` não é IMMUTABLE,
 * então não entra em índice sem um wrapper próprio. A corrida entre dois
 * auditores criando o mesmo nome no mesmo instante é improvável e inofensiva
 * (dois setores, nenhum dado perdido).
 */
export async function areaComMesmoNome(auditoriaId, nome, {
  linha = null, rack = null, tipo = 'SETOR', excetoId = null, client,
} = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT id, codigo, nome, linha, rack, tipo FROM auditoria_areas
      WHERE auditoria_id = $1 AND NOT padrao
        AND lower(unaccent(btrim(nome))) = lower(unaccent(btrim($2)))
        AND lower(btrim(COALESCE(linha, ''))) = lower(btrim(COALESCE($3, '')))
        AND rack IS NOT DISTINCT FROM $5::integer
        AND tipo = $6
        AND ($4::bigint IS NULL OR id <> $4)
      LIMIT 1`,
    [auditoriaId, nome, linha, excetoId, rack, tipo],
  );
  return rows[0] ?? null;
}

/**
 * Os nomes de setor já usados nas auditorias anteriores desta loja.
 *
 * É o "catálogo de setores da loja" sem tabela de catálogo: o próprio
 * histórico é a fonte, então ele nunca fica desatualizado e ninguém precisa
 * mantê-lo. Na primeira auditoria da loja a lista vem vazia e o auditor
 * digita; da segunda em diante ele quase sempre só toca num nome, que é o
 * que mantém a grafia estável entre auditorias.
 */
export async function nomesDeSetorDaLoja(lojaId, { excetoAuditoriaId = null, limite = 30, client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ar.nome, count(*)::int AS vezes
       FROM auditoria_areas ar
       JOIN auditorias a ON a.id = ar.auditoria_id
      WHERE a.loja_id = $1 AND NOT ar.padrao AND ar.tipo = 'SETOR'
        AND ($2::bigint IS NULL OR a.id <> $2)
      GROUP BY ar.nome
      ORDER BY count(*) DESC, max(a.data_prevista) DESC NULLS LAST, ar.nome
      LIMIT $3`,
    [lojaId, excetoAuditoriaId, limite],
  );
  return rows;
}

/** "Revisar" um setor terminado: volta a EM_CONTAGEM (o início real fica). */
export async function reabrirSetor(areaId, auditoriaId, { client }) {
  await client.query(
    `UPDATE auditoria_areas SET status = 'EM_CONTAGEM', concluida_em = NULL, concluida_por = NULL
      WHERE id = $1 AND auditoria_id = $2 AND status = 'CONCLUIDA' AND NOT padrao`,
    [areaId, auditoriaId],
  );
}

/** Quem já tinha terminado a parte e voltou a bipar num setor ainda aberto. */
export async function reabrirParte(atribuicaoId, { client }) {
  await client.query(
    `UPDATE auditoria_area_auditores
        SET status = 'EM_CONTAGEM', concluida_em = NULL, iniciada_em = COALESCE(iniciada_em, now())
      WHERE id = $1 AND status = 'CONCLUIDA'`,
    [atribuicaoId],
  );
}

/** Primeira leitura (ou "Começar") da parte: PENDENTE → EM_CONTAGEM. */
export async function iniciarParte(atribuicaoId, { client }) {
  await client.query(
    `UPDATE auditoria_area_auditores
        SET status = 'EM_CONTAGEM', iniciada_em = COALESCE(iniciada_em, now())
      WHERE id = $1 AND status = 'PENDENTE'`,
    [atribuicaoId],
  );
}

export async function concluirParte(atribuicaoId, { client }) {
  const { rows } = await client.query(
    `UPDATE auditoria_area_auditores SET status = 'CONCLUIDA', concluida_em = now()
      WHERE id = $1 AND status <> 'CONCLUIDA'
      RETURNING id, area_id, usuario_id, status`,
    [atribuicaoId],
  );
  return rows[0] ?? null;
}

/** Quantas partes ativas do setor ainda não fecharam. */
export async function partesAbertasDoSetor(areaId, { client }) {
  const { rows } = await client.query(
    `SELECT count(*)::int AS abertas FROM auditoria_area_auditores
      WHERE area_id = $1 AND ativo AND status <> 'CONCLUIDA'`,
    [areaId],
  );
  return rows[0].abertas;
}

/**
 * Troca de auditor de um setor (ausência no dia): a parte de quem sai é
 * desativada com motivo; quem entra começa do zero (PENDENTE). O que já foi
 * contado continua valendo — as leituras apontam para quem as fez.
 */
export async function substituirAuditor(auditoriaId, areaId, { saiId, entraId, motivo, autorId }, { client }) {
  const { rows } = await client.query(
    `UPDATE auditoria_area_auditores
        SET ativo = FALSE, substituida_em = now(), substituida_por = $4, motivo_substituicao = $5
      WHERE auditoria_id = $1 AND area_id = $2 AND usuario_id = $3 AND ativo
      RETURNING id, status`,
    [auditoriaId, areaId, saiId, entraId, motivo],
  );
  if (!rows[0]) return null;
  await client.query(
    `INSERT INTO auditoria_area_auditores (auditoria_id, area_id, usuario_id, created_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (area_id, usuario_id) WHERE ativo DO NOTHING`,
    [auditoriaId, areaId, entraId, autorId],
  );
  return rows[0];
}

/** Recontagem: só os setores que receberam itens voltam a abrir (área e partes). */
export async function reabrirSetores(auditoriaId, areaIds, { client }) {
  if (!areaIds.length) return 0;
  await client.query(
    `UPDATE auditoria_area_auditores SET status = 'PENDENTE', concluida_em = NULL
      WHERE auditoria_id = $1 AND area_id = ANY($2::bigint[]) AND ativo`,
    [auditoriaId, areaIds],
  );
  const { rowCount } = await client.query(
    `UPDATE auditoria_areas SET status = 'PENDENTE', concluida_em = NULL, concluida_por = NULL
      WHERE auditoria_id = $1 AND id = ANY($2::bigint[]) AND status <> 'PENDENTE'`,
    [auditoriaId, areaIds],
  );
  return rowCount;
}

/**
 * Gestor finalizou com setor aberto (com confirmação): os setores e partes
 * abertos fecham como estão. Devolve os setores que estavam abertos.
 */
export async function fecharSetoresAbertos(auditoriaId, autorId, { client }) {
  await client.query(
    `UPDATE auditoria_area_auditores SET status = 'CONCLUIDA', concluida_em = now()
      WHERE auditoria_id = $1 AND ativo AND status <> 'CONCLUIDA'`,
    [auditoriaId],
  );
  const { rows } = await client.query(
    `UPDATE auditoria_areas SET status = 'CONCLUIDA', concluida_em = now(), concluida_por = $2
      WHERE auditoria_id = $1 AND NOT padrao AND status <> 'CONCLUIDA'
      RETURNING id, codigo, nome`,
    [auditoriaId, autorId],
  );
  return rows;
}

/**
 * Onde cada produto apareceu nas contagens anteriores (fora da área padrão):
 * a recontagem vai para os setores em que ele foi bipado.
 */
/**
 * Em QUAIS SETORES cada SKU foi efetivamente bipado nesta auditoria.
 *
 * Uma função para dois usos que precisam concordar: o roteamento da
 * recontagem (para onde cada SKU volta) e o aviso ao Gestor na análise da
 * divergência ("procure em Perfumaria e Estoque"). Se fossem duas queries, um
 * dia a tela mandaria procurar num setor para onde a recontagem não foi.
 *
 * `total_scans > 0 OR quantidade <> 0` exclui a linha semeada pelo esperado
 * da contagem que ninguém chegou a bipar: o setor onde o produto era esperado
 * e não apareceu não é um setor onde ele "foi bipado". A área padrão fica de
 * fora porque ela não recebe leitura.
 */
export async function setoresPorProduto(auditoriaId, produtoIds, { client } = {}) {
  if (!produtoIds.length) return [];
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT DISTINCT ci.produto_id, ar.id AS area_id, ar.codigo, ar.nome, ar.ordem
       FROM auditoria_contagem_itens ci
       JOIN auditoria_contagens c ON c.id = ci.contagem_id
       JOIN auditoria_areas ar ON ar.id = ci.area_id
      WHERE c.auditoria_id = $1 AND NOT ar.padrao
        AND ci.produto_id = ANY($2::bigint[])
        AND (ci.total_scans > 0 OR ci.quantidade <> 0)
      ORDER BY ar.ordem, ar.id`,
    [auditoriaId, produtoIds],
  );
  return rows;
}

/** Só os pares (produto, setor) — o que o roteamento da recontagem consome. */
export async function setoresOndeApareceu(auditoriaId, produtoIds, { client }) {
  const linhas = await setoresPorProduto(auditoriaId, produtoIds, { client });
  return linhas.map((l) => ({ produto_id: l.produto_id, area_id: l.area_id }));
}

// --- participantes ---------------------------------------------------------

export async function listarParticipantes(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ap.id, ap.usuario_id, ap.papel, ap.area_id, ap.ativo,
            u.nome AS usuario_nome, u.email AS usuario_email,
            ar.codigo AS area_codigo, ar.nome AS area_nome
       FROM auditoria_participantes ap
       JOIN usuarios u ON u.id = ap.usuario_id
       LEFT JOIN auditoria_areas ar ON ar.id = ap.area_id
      WHERE ap.auditoria_id = $1
      ORDER BY CASE ap.papel
                 WHEN 'GESTOR' THEN 0 WHEN 'RESPONSAVEL_LOJA' THEN 1
                 WHEN 'AUDITOR' THEN 2 WHEN 'OBSERVADOR' THEN 3 ELSE 9
               END, u.nome`,
    [auditoriaId],
  );
  return rows;
}

export async function adicionarParticipante(dados, { client }) {
  const { rows } = await client.query(
    `INSERT INTO auditoria_participantes (auditoria_id, usuario_id, papel, area_id, created_by)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (auditoria_id, usuario_id, papel)
     DO UPDATE SET ativo = TRUE, area_id = EXCLUDED.area_id
     RETURNING id, usuario_id, papel, area_id, ativo`,
    [
      dados.auditoria_id, dados.usuario_id, dados.papel,
      dados.area_id ?? null, dados.autor_id ?? null,
    ],
  );
  // A Central filtra por participante: quem entra na equipe muda o recorte de quem a consulta.
  await cacheService.invalidarDerivadosDeAuditoria(client);
  return rows[0];
}

export async function removerParticipante(participanteId, auditoriaId, { client }) {
  // Desativa em vez de apagar: as bipagens já registradas apontam para o
  // usuário, e a equipe da auditoria é parte da prova.
  const { rows } = await client.query(
    `UPDATE auditoria_participantes SET ativo = FALSE
      WHERE id = $1 AND auditoria_id = $2 AND ativo
      RETURNING id, usuario_id, papel`,
    [participanteId, auditoriaId],
  );
  if (rows[0]) await cacheService.invalidarDerivadosDeAuditoria(client);
  return rows[0] ?? null;
}

/** O usuário está escalado (ativo) em alguma auditoria desta loja? */
export async function ehParticipanteDaLoja(lojaId, usuarioId) {
  const { rows } = await query(
    `SELECT 1
       FROM auditoria_participantes p
       JOIN auditorias a ON a.id = p.auditoria_id
      WHERE a.loja_id = $1 AND p.usuario_id = $2 AND p.ativo
      LIMIT 1`,
    [lojaId, usuarioId],
  );
  return rows.length > 0;
}

/**
 * Auditorias da loja que dependem do catálogo agora: da primeira importação de
 * saldo (PREPARANDO) até antes do encerramento. RASCUNHO e AGENDADA ainda não
 * têm saldo nem contagem ligados a produto nenhum.
 */
export async function listarNumerosComCatalogoEmUso({ client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT numero
       FROM auditorias
      WHERE status NOT IN ('RASCUNHO', 'AGENDADA', 'FINALIZADA', 'CANCELADA')
      ORDER BY id`,
  );
  return rows.map((r) => r.numero);
}

export async function ehParticipante(auditoriaId, usuarioId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT papel FROM auditoria_participantes
      WHERE auditoria_id = $1 AND usuario_id = $2 AND ativo`,
    [auditoriaId, usuarioId],
  );
  return rows.map((r) => r.papel);
}

/**
 * As próximas auditorias do auditor — widget "Próximas auditorias" da home do
 * perfil AUDITOR (`/meu-desempenho`). Deliberadamente NÃO reaproveita `listar`
 * acima: aquela função seleciona colunas sensíveis à contagem cega
 * (`total_valor_custo`, `acuracidade_sku`) que este widget não deve expor —
 * ele só mostra data/hora/loja/tipo, nunca quantidade/custo/divergência.
 */
export async function proximasDoAuditor(usuarioId, { limite = 4 } = {}) {
  const { rows } = await query(
    `SELECT a.id, a.numero, a.tipo, a.status, a.data_prevista,
            a.hora_inicio_prevista, l.nome_loja
       FROM auditorias a
       JOIN lojas l ON l.id = a.loja_id
       JOIN auditoria_participantes ap ON ap.auditoria_id = a.id
      WHERE ap.usuario_id = $1
        AND ap.ativo
        AND a.status NOT IN ('FINALIZADA', 'CANCELADA')
        AND a.data_prevista >= CURRENT_DATE
      ORDER BY a.data_prevista ASC, a.hora_inicio_prevista ASC NULLS LAST
      LIMIT $2`,
    [usuarioId, limite],
  );
  return rows;
}

// --- histórico -------------------------------------------------------------

export async function historicoStatus(auditoriaId) {
  const { rows } = await query(
    `SELECT h.id, h.status_anterior, h.status_novo, h.motivo, h.metadados, h.created_at,
            h.usuario_id, u.nome AS usuario_nome
       FROM auditoria_status_historico h
       LEFT JOIN usuarios u ON u.id = h.usuario_id
      WHERE h.auditoria_id = $1
      ORDER BY h.id`,
    [auditoriaId],
  );
  return rows;
}

export default {
  proximoNumero,
  listarElegiveisErp,
  listar,
  proximasDoAuditor,
  minhasDoAuditor,
  buscarPorId,
  travarParaAtualizacao,
  criar,
  atualizarCabecalho,
  definirSnapshot,
  congelarParametros,
  listarAreas,
  criarArea,
  renomearArea,
  editarSetor,
  leiturasDoSetor,
  removerSetor,
  apagarSetorComLeituras,
  reordenarAreas,
  reabrirAreas,
  concluirArea,
  iniciarArea,
  marcarModeloDeSetores,
  listarAtribuicoes,
  atribuicaoDoUsuario,
  definirAuditoresDoSetor,
  garantirParte,
  areaComMesmoNome,
  nomesDeSetorDaLoja,
  reabrirSetor,
  reabrirParte,
  iniciarParte,
  concluirParte,
  partesAbertasDoSetor,
  substituirAuditor,
  reabrirSetores,
  fecharSetoresAbertos,
  setoresOndeApareceu,
  setoresPorProduto,
  listarParticipantes,
  adicionarParticipante,
  removerParticipante,
  ehParticipante,
  ehParticipanteDaLoja,
  listarNumerosComCatalogoEmUso,
  historicoStatus,
};
