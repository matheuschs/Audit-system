import { query } from '../config/database.js';
import { Filtros } from './base/paginacao.js';
import { STATUS_EM_ANDAMENTO } from '../services/calculo/agenda.js';

/**
 * Leitura da Agenda de Auditorias (RN-42). Só SELECT — a Agenda não cria
 * status nem grava nada; ver `services/auditoria/statusMachine.js` para a
 * regra inviolável de quem pode alterar `auditorias.status`.
 */

// Lista de literais fixa (nunca input do usuário) — usada dentro do CASE em
// SQL puro, não como parâmetro, porque não existe `= ANY($n)` dentro de um
// CASE de comparação por igualdade de string simples sem custo extra.
const LISTA_EM_ANDAMENTO = STATUS_EM_ANDAMENTO.map((s) => `'${s}'`).join(',');

/**
 * A MESMA regra de `calculo/agenda.js:situacaoDaAgenda`, em SQL — para que o
 * filtro `?situacao=` e os KPIs (que precisam rodar no banco) nunca divirjam
 * da leitura que o serializer devolve. Um teste de integração compara as
 * duas.
 */
const SITUACAO_SQL = `
  CASE
    WHEN a.status = 'CANCELADA'  THEN 'CANCELADA'
    WHEN a.status = 'FINALIZADA' THEN 'CONCLUIDA'
    WHEN a.status IN (${LISTA_EM_ANDAMENTO}) THEN 'EM_ANDAMENTO'
    WHEN a.data_prevista < CURRENT_DATE THEN 'ATRASADA'
    ELSE 'AGENDADA'
  END`;

const JOIN_BASE = `
  JOIN lojas l ON l.id = a.loja_id
  LEFT JOIN regionais r ON r.id = l.regional_id`;

const JOIN_EVENTO = `${JOIN_BASE}
  LEFT JOIN auditoria_snapshots s ON s.id = a.snapshot_id
  LEFT JOIN LATERAL (
    SELECT
      COALESCE(
        json_agg(json_build_object('id', u.id::text, 'nome', u.nome) ORDER BY u.nome)
          FILTER (WHERE ap.papel = 'AUDITOR'),
        '[]'::json
      ) AS auditores,
      COALESCE(
        json_agg(json_build_object('id', u.id::text, 'nome', u.nome) ORDER BY u.nome)
          FILTER (WHERE ap.papel = 'GESTOR'),
        '[]'::json
      ) AS gestores
    FROM auditoria_participantes ap
    JOIN usuarios u ON u.id = ap.usuario_id
   WHERE ap.auditoria_id = a.id AND ap.ativo
  ) eq ON TRUE`;

const COLUNAS_EVENTO = `
  a.id, a.numero, a.descricao, a.tipo, a.status, a.data_prevista,
  a.hora_inicio_prevista, a.hora_fim_prevista, a.observacoes, a.created_at, a.iniciada_em,
  ${SITUACAO_SQL} AS situacao,
  (CURRENT_DATE - a.data_prevista) AS dias_de_atraso,
  l.id AS loja_id, l.codigo_loja, l.nome_loja, l.regional_id, r.nome AS regional_nome,
  s.total_skus, eq.auditores, eq.gestores`;

const ORDEM = `a.data_prevista ASC, a.hora_inicio_prevista ASC NULLS LAST, a.id ASC`;

// Defesa: 93 dias (janela máxima validada no schema) × toda a rede não chega
// perto disso; existe só para nunca devolver uma consulta sem limite nenhum.
const LIMITE_EVENTOS = 2000;

/** Filtros comuns às três consultas — nunca amplia, só restringe (RN-35). */
function aplicarFiltrosComuns(f, filtros) {
  f.seDefinido(filtros.loja_id, 'a.loja_id = ?');
  f.seDefinido(filtros.regional_id, 'l.regional_id = ?');
  f.seDefinido(filtros.tipo, 'a.tipo = ?');
  f.seDefinido(filtros.situacao, `${SITUACAO_SQL} = ?`);
  f.seDefinido(
    filtros.auditor_id,
    `EXISTS (SELECT 1 FROM auditoria_participantes ap
              WHERE ap.auditoria_id = a.id AND ap.usuario_id = ? AND ap.papel = 'AUDITOR' AND ap.ativo)`,
  );
  f.seDefinido(
    filtros.gestor_id,
    `EXISTS (SELECT 1 FROM auditoria_participantes ap
              WHERE ap.auditoria_id = a.id AND ap.usuario_id = ? AND ap.papel = 'GESTOR' AND ap.ativo)`,
  );
}

function aplicarEscopo(f, montarFiltroEscopo) {
  const escopo = montarFiltroEscopo(f.proximoIndice());
  f.condicoes.push(escopo.sql);
  f.parametros.push(...escopo.parametros);
}

/** Eventos da janela visível — o único lugar que busca `de`/`ate`. */
export async function listarEventos(filtros, { montarFiltroEscopo }) {
  const f = new Filtros();
  f.sempre('a.data_prevista BETWEEN ?::date AND ?::date', filtros.de, filtros.ate);
  aplicarFiltrosComuns(f, filtros);
  aplicarEscopo(f, montarFiltroEscopo);

  const { rows } = await query(
    `SELECT ${COLUNAS_EVENTO}
       FROM auditorias a
       ${JOIN_EVENTO}
       ${f.where}
      ORDER BY ${ORDEM}
      LIMIT ${LIMITE_EVENTOS}`,
    f.parametros,
  );
  return rows;
}

/**
 * KPIs do topo. Deliberadamente SEM período (RN-38: "hoje", "em andamento" e
 * "atrasadas" são a verdade de AGORA, não do recorte de tela) — só loja,
 * regional, auditor, gestor e tipo restringem; `situacao` é ignorado aqui
 * porque os 4 números já SÃO a contagem por situação.
 */
export async function contadores(filtros, { montarFiltroEscopo }) {
  const f = new Filtros();
  aplicarFiltrosComuns(f, { ...filtros, situacao: undefined });
  aplicarEscopo(f, montarFiltroEscopo);

  const { rows } = await query(
    `SELECT
        CURRENT_DATE::text AS hoje,
        count(*) FILTER (WHERE a.data_prevista = CURRENT_DATE AND a.status <> 'CANCELADA') AS hoje_total,
        count(*) FILTER (WHERE ${SITUACAO_SQL} = 'AGENDADA' AND a.data_prevista > CURRENT_DATE) AS proximas,
        count(*) FILTER (WHERE ${SITUACAO_SQL} = 'EM_ANDAMENTO') AS em_andamento,
        count(*) FILTER (WHERE ${SITUACAO_SQL} = 'ATRASADA') AS atrasadas
       FROM auditorias a
       ${JOIN_BASE}
       ${f.where}`,
    f.parametros,
  );
  return rows[0];
}

/**
 * Próximas auditorias (situação AGENDADA, ordem crescente).
 *
 * `data_prevista > CURRENT_DATE`, estritamente futuro — a de HOJE já é
 * contada em `kpis.hoje` (`contadores`); listá-la aqui de novo faria a mesma
 * auditoria aparecer nos dois lugares no mesmo instante.
 */
export async function proximas(filtros, { montarFiltroEscopo, limite = 8 }) {
  const f = new Filtros();
  f.sempre(`${SITUACAO_SQL} = 'AGENDADA'`);
  f.sempre('a.data_prevista > CURRENT_DATE');
  aplicarFiltrosComuns(f, { ...filtros, situacao: undefined });
  aplicarEscopo(f, montarFiltroEscopo);

  const { rows } = await query(
    `SELECT ${COLUNAS_EVENTO}
       FROM auditorias a
       ${JOIN_EVENTO}
       ${f.where}
      ORDER BY ${ORDEM}
      LIMIT ${Number(limite)}`,
    f.parametros,
  );
  return rows;
}

/**
 * Opções de filtro — sempre DERIVADAS do escopo (lojas/pessoas que de fato
 * aparecem em auditorias que o principal pode ver), nunca o catálogo inteiro
 * de lojas/usuários: é o que impede a barra de filtros da Agenda de sugerir
 * uma loja ou pessoa fora do alcance de quem está olhando (RN-35).
 */
export async function opcoes({ montarFiltroEscopo }) {
  const fLojas = new Filtros();
  aplicarEscopo(fLojas, montarFiltroEscopo);
  const lojasPromise = query(
    `SELECT DISTINCT l.id, l.codigo_loja, l.nome_loja, l.regional_id, r.nome AS regional_nome
       FROM auditorias a
       ${JOIN_BASE}
       ${fLojas.where}
      ORDER BY l.nome_loja`,
    fLojas.parametros,
  );

  const fPessoas = new Filtros();
  fPessoas.sempre(`ap.ativo AND ap.papel IN ('AUDITOR', 'GESTOR')`);
  aplicarEscopo(fPessoas, montarFiltroEscopo);
  const pessoasPromise = query(
    `SELECT DISTINCT ap.papel, u.id, u.nome
       FROM auditoria_participantes ap
       JOIN usuarios u ON u.id = ap.usuario_id
       JOIN auditorias a ON a.id = ap.auditoria_id
       ${JOIN_BASE}
       ${fPessoas.where}
      ORDER BY u.nome`,
    fPessoas.parametros,
  );

  const [{ rows: lojas }, { rows: pessoas }] = await Promise.all([lojasPromise, pessoasPromise]);

  const regionais = new Map();
  for (const l of lojas) {
    if (l.regional_id && !regionais.has(l.regional_id)) {
      regionais.set(l.regional_id, { id: l.regional_id, nome: l.regional_nome });
    }
  }

  return {
    lojas,
    regionais: [...regionais.values()],
    auditores: pessoas.filter((p) => p.papel === 'AUDITOR'),
    gestores: pessoas.filter((p) => p.papel === 'GESTOR'),
  };
}

export default { listarEventos, contadores, proximas, opcoes };
