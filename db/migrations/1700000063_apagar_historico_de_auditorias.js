/**
 * Apagar TODO o histórico de auditorias (30/11/2026, RN-68) — só o Administrador, pela tela.
 *
 * As tabelas de uma auditoria são imutáveis de propósito (leitura, resultado, indicadores, snapshot,
 * justificativa, evidência, histórico de status): nenhum DELETE avulso passa. Para "apagar tudo", a
 * exclusão ganha uma única porta, a mesma ideia da RN-64: a transação liga
 * `sl.apagando_auditorias` (set_config local, que some no COMMIT/ROLLBACK) e só então o DELETE
 * passa. Fora dela nada muda.
 *
 * `audit_logs` NÃO perde linha nenhuma (a trilha segue imutável). Só deixa de ter a chave
 * estrangeira para `auditorias`: a coluna `auditoria_id` continua guardando o número, como lembrança
 * de uma auditoria que não existe mais.
 */

const FUNCOES = [
  'impedir_alteracao_pos_encerramento',
  'impedir_alteracao_justificativa_pos_encerramento',
  'impedir_alteracao_snapshot_congelado',
  'impedir_alteracao',
];

export async function up(pgm) {
  pgm.sql('ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_auditoria_fk;');

  // Cada função ganha, logo depois do primeiro BEGIN, a porta de exclusão.
  pgm.sql(`
    DO $migracao$
    DECLARE
      nome TEXT;
      definicao TEXT;
      porta CONSTANT TEXT := $porta$
      IF TG_OP = 'DELETE' AND current_setting('sl.apagando_auditorias', true) = 'on' THEN
        RETURN OLD;
      END IF;
$porta$;
    BEGIN
      FOREACH nome IN ARRAY ARRAY[${FUNCOES.map((f) => `'${f}'`).join(', ')}] LOOP
        SELECT pg_get_functiondef(p.oid) INTO definicao
          FROM pg_proc p WHERE p.proname = nome AND p.pronamespace = 'public'::regnamespace;
        IF definicao IS NULL THEN CONTINUE; END IF;
        IF position('sl.apagando_auditorias' IN definicao) > 0 THEN CONTINUE; END IF;
        definicao := regexp_replace(definicao, 'BEGIN', 'BEGIN' || porta);
        EXECUTE definicao;
      END LOOP;
    END
    $migracao$;
  `);

  // As funções de leitura e de análise de IA (migration 061) já têm a porta própria
  // (`sl.apagando_setor`); a transação liga as duas.
}

// Sem volta: recolocar a chave estrangeira reprovaria a trilha de auditorias já apagadas, e voltar as
// funções antigas só trancaria de novo a porta (que só abre dentro da transação de exclusão).
export async function down() {}
