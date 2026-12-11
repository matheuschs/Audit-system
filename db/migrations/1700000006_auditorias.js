/**
 * Auditorias: cabeçalho, áreas, equipe e histórico de status.
 *
 * Dois pontos estruturais desta migration:
 *
 * · Índice único parcial impedindo duas auditorias abertas na mesma loja.
 *   Sem ele, dois gestores criam auditorias concorrentes e as contagens se
 *   misturam sem que nada acuse o problema.
 *
 * · `parametros_congelados` (JSONB). Auditoria finalizada é fotografia: mudar
 *   a faixa de criticidade hoje não pode alterar o resultado de agosto (RN-06).
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE SEQUENCE auditoria_numero_seq;

    CREATE TABLE auditorias (
      id            BIGSERIAL PRIMARY KEY,
      numero        VARCHAR(20)  NOT NULL UNIQUE,
      loja_id       BIGINT       NOT NULL REFERENCES lojas(id),
      tipo          VARCHAR(20)  NOT NULL DEFAULT 'GERAL',
      status        VARCHAR(30)  NOT NULL DEFAULT 'RASCUNHO',
      descricao     VARCHAR(200),
      data_prevista DATE         NOT NULL,
      usa_areas     BOOLEAN      NOT NULL DEFAULT FALSE,
      snapshot_id   BIGINT,          -- FK adicionada na migration de snapshot
      parametros_congelados JSONB,

      iniciada_em             TIMESTAMPTZ,
      contagem_finalizada_em  TIMESTAMPTZ,
      analise_iniciada_em     TIMESTAMPTZ,
      finalizada_em           TIMESTAMPTZ,
      cancelada_em            TIMESTAMPTZ,
      motivo_cancelamento     TEXT,
      observacoes             TEXT,

      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      updated_by BIGINT REFERENCES usuarios(id),

      CONSTRAINT auditorias_tipo_valido
        CHECK (tipo IN ('GERAL','PARCIAL','CICLICA','DIRIGIDA')),
      CONSTRAINT auditorias_status_valido CHECK (status IN (
        'RASCUNHO','AGENDADA','PREPARANDO','EM_CONTAGEM','CONTAGEM_FINALIZADA',
        'EM_RECONTAGEM','EM_ANALISE','AGUARDANDO_JUSTIFICATIVA',
        'AGUARDANDO_APROVACAO','FINALIZADA','CANCELADA'
      )),
      CONSTRAINT auditorias_cancelamento_com_motivo
        CHECK (status <> 'CANCELADA' OR length(btrim(coalesce(motivo_cancelamento,''))) >= 20)
    );

    -- Uma única auditoria em andamento por loja.
    CREATE UNIQUE INDEX auditorias_uma_aberta_por_loja
      ON auditorias (loja_id) WHERE status NOT IN ('FINALIZADA','CANCELADA');

    CREATE INDEX auditorias_loja_data_idx ON auditorias (loja_id, data_prevista DESC);
    CREATE INDEX auditorias_status_idx    ON auditorias (status);
    CREATE INDEX auditorias_data_idx      ON auditorias (data_prevista DESC);
    CREATE INDEX auditorias_finalizadas_idx
      ON auditorias (finalizada_em DESC) WHERE status = 'FINALIZADA';

    CREATE TRIGGER auditorias_set_updated_at BEFORE UPDATE ON auditorias
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- Fecha o vínculo deixado em aberto na migration de audit_logs.
    ALTER TABLE audit_logs
      ADD CONSTRAINT audit_logs_auditoria_fk
      FOREIGN KEY (auditoria_id) REFERENCES auditorias(id);

    -- ------------------------------------------------------------------
    -- auditoria_areas
    -- ------------------------------------------------------------------
    -- Toda auditoria recebe automaticamente a área GERAL. Isso permite
    -- area_id NOT NULL em todas as tabelas de contagem e elimina o caminho
    -- de código alternativo para auditoria sem divisão por área.
    CREATE TABLE auditoria_areas (
      id           BIGSERIAL PRIMARY KEY,
      auditoria_id BIGINT      NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      codigo       VARCHAR(20) NOT NULL,
      nome         VARCHAR(80) NOT NULL,
      ordem        SMALLINT    NOT NULL DEFAULT 0,
      status       VARCHAR(15) NOT NULL DEFAULT 'PENDENTE',
      padrao       BOOLEAN     NOT NULL DEFAULT FALSE,
      concluida_em TIMESTAMPTZ,
      concluida_por BIGINT REFERENCES usuarios(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      CONSTRAINT areas_status_valido
        CHECK (status IN ('PENDENTE','EM_CONTAGEM','CONCLUIDA')),
      UNIQUE (auditoria_id, codigo)
    );

    CREATE UNIQUE INDEX areas_padrao_uk
      ON auditoria_areas (auditoria_id) WHERE padrao;
    CREATE INDEX areas_auditoria_idx ON auditoria_areas (auditoria_id);

    -- ------------------------------------------------------------------
    -- auditoria_participantes
    -- ------------------------------------------------------------------
    CREATE TABLE auditoria_participantes (
      id           BIGSERIAL PRIMARY KEY,
      auditoria_id BIGINT NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      usuario_id   BIGINT NOT NULL REFERENCES usuarios(id),
      papel        VARCHAR(25) NOT NULL,
      area_id      BIGINT REFERENCES auditoria_areas(id) ON DELETE SET NULL,
      ativo        BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      CONSTRAINT participantes_papel_valido
        CHECK (papel IN ('GESTOR','AUDITOR','OBSERVADOR','RESPONSAVEL_LOJA')),
      UNIQUE (auditoria_id, usuario_id, papel)
    );

    CREATE INDEX participantes_auditoria_idx ON auditoria_participantes (auditoria_id);
    CREATE INDEX participantes_usuario_idx   ON auditoria_participantes (usuario_id);

    -- ------------------------------------------------------------------
    -- auditoria_status_historico
    -- ------------------------------------------------------------------
    CREATE TABLE auditoria_status_historico (
      id              BIGSERIAL PRIMARY KEY,
      auditoria_id    BIGINT NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      status_anterior VARCHAR(30),
      status_novo     VARCHAR(30) NOT NULL,
      usuario_id      BIGINT REFERENCES usuarios(id),
      motivo          TEXT,
      metadados       JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE INDEX status_historico_auditoria_idx
      ON auditoria_status_historico (auditoria_id, created_at);

    -- O histórico de status é prova. Vale a mesma regra do audit_logs.
    CREATE TRIGGER status_historico_imutavel
      BEFORE UPDATE OR DELETE ON auditoria_status_historico
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao();
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_auditoria_fk;
    DROP TABLE IF EXISTS auditoria_status_historico;
    DROP TABLE IF EXISTS auditoria_participantes;
    DROP TABLE IF EXISTS auditoria_areas;
    DROP TABLE IF EXISTS auditorias;
    DROP SEQUENCE IF EXISTS auditoria_numero_seq;
  `);
}
