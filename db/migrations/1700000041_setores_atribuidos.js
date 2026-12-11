/**
 * Setores atribuídos: o Gestor define, no planejamento, quais auditores
 * contam cada setor (decisões do usuário em 29/10/2026).
 *
 * - `auditorias.setores_atribuidos`: liga as regras novas SÓ nas auditorias
 *   criadas pelo cadastro novo. As que já existiam terminam no modelo antigo
 *   (área "Loja (geral)" contável, sequência de setores), sem risco de mudar
 *   a regra no meio de uma contagem.
 * - `auditoria_area_auditores`: a "parte" de cada auditor em cada setor.
 *   Vários auditores por setor e vários setores por auditor — o
 *   `auditoria_participantes.area_id` (um setor por pessoa) não comporta
 *   isso. O setor só fecha quando TODAS as partes ativas fecham. A troca de
 *   auditor (falta no dia) desativa a parte de quem sai, com motivo, e cria
 *   a de quem entra — a linha antiga fica como prova.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE auditorias
      ADD COLUMN IF NOT EXISTS setores_atribuidos BOOLEAN NOT NULL DEFAULT FALSE;

    CREATE TABLE auditoria_area_auditores (
      id            BIGSERIAL PRIMARY KEY,
      auditoria_id  BIGINT      NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      area_id       BIGINT      NOT NULL REFERENCES auditoria_areas(id) ON DELETE CASCADE,
      usuario_id    BIGINT      NOT NULL REFERENCES usuarios(id),
      status        VARCHAR(15) NOT NULL DEFAULT 'PENDENTE',
      ativo         BOOLEAN     NOT NULL DEFAULT TRUE,
      concluida_em  TIMESTAMPTZ,
      substituida_em  TIMESTAMPTZ,
      substituida_por BIGINT REFERENCES usuarios(id),
      motivo_substituicao TEXT,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by    BIGINT REFERENCES usuarios(id),
      CONSTRAINT area_auditores_status_valido
        CHECK (status IN ('PENDENTE','EM_CONTAGEM','CONCLUIDA')),
      CONSTRAINT area_auditores_motivo_na_troca
        CHECK (substituida_em IS NULL OR length(trim(coalesce(motivo_substituicao, ''))) >= 10)
    );

    -- Uma parte ATIVA por pessoa em cada setor; as substituídas ficam de prova.
    CREATE UNIQUE INDEX area_auditores_ativo_uk
      ON auditoria_area_auditores (area_id, usuario_id) WHERE ativo;
    CREATE INDEX area_auditores_usuario_idx
      ON auditoria_area_auditores (auditoria_id, usuario_id) WHERE ativo;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS auditoria_area_auditores;
    ALTER TABLE auditorias DROP COLUMN IF EXISTS setores_atribuidos;
  `);
}
