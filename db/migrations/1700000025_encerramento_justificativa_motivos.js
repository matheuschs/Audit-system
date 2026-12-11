/**
 * Encerramento — justificativa livre e motivos de devolução/reprovação de etapa.
 *
 * Dois acréscimos ao ciclo de aprovação (T30-T32 do redesenho de
 * encerramento), nenhum deles muda a máquina de estados nem a cadeia:
 *
 * · `auditorias.justificativa_encerramento` — texto opcional que quem
 *   encaminha para aprovação pode registrar junto (`POST
 *   .../encaminhar-aprovacao`, que hoje não aceita corpo nenhum). Igual a
 *   `motivo_cancelamento`, mas SEM exigência de tamanho mínimo — cancelar é
 *   irreversível o bastante para justificar 20 caracteres obrigatórios;
 *   encaminhar não é (a cadeia ainda pode devolver/reprovar).
 *
 * · `motivos_devolucao` — motivo de por que uma etapa foi devolvida ou
 *   reprovada. É um domínio DIFERENTE de `motivos_divergencia` (que explica
 *   uma divergência de ITEM, não uma decisão de ETAPA): reaproveitar aquela
 *   tabela misturaria "por que faltou estoque" com "por que a evidência não
 *   convenceu quem aprova".
 *
 *   Não ganha FK em `auditoria_aprovacoes`: devolver/reprovar NUNCA insere
 *   linha ali — `aprovacaoService.decidir` só faz isso no ramo APROVADA
 *   (`aprovacaoRepo.registrar`); o ramo DEVOLVIDA/REPROVADA só chama
 *   `aprovacaoRepo.reiniciar` (DELETE) e transiciona o status. Uma FK numa
 *   tabela que a própria decisão nunca escreve ficaria sempre NULL — o
 *   motivo é gravado onde a decisão de fato existe:
 *   `auditoria_status_historico.metadados` (o mesmo padrão já usado para a
 *   `justificativa_encerramento`), via `statusMachine.transicionar`.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE auditorias
      ADD COLUMN justificativa_encerramento TEXT;

    -- ------------------------------------------------------------------
    -- motivos_devolucao
    -- ------------------------------------------------------------------
    CREATE TABLE motivos_devolucao (
      id          BIGSERIAL PRIMARY KEY,
      codigo      VARCHAR(40)  NOT NULL UNIQUE,
      nome        VARCHAR(120) NOT NULL,
      descricao   TEXT,
      aplicavel_a VARCHAR(10)  NOT NULL DEFAULT 'AMBOS',
      ordem       SMALLINT NOT NULL DEFAULT 0,
      ativo       BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      updated_by BIGINT REFERENCES usuarios(id),
      CONSTRAINT motivo_devolucao_aplicavel_valido
        CHECK (aplicavel_a IN ('DEVOLVIDA','REPROVADA','AMBOS'))
    );

    CREATE INDEX motivos_devolucao_ativos_idx ON motivos_devolucao (ordem) WHERE ativo;

    CREATE TRIGGER motivos_devolucao_set_updated_at BEFORE UPDATE ON motivos_devolucao
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS motivos_devolucao;
    ALTER TABLE auditorias DROP COLUMN IF EXISTS justificativa_encerramento;
  `);
}
