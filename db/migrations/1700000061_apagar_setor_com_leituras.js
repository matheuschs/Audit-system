/**
 * Apagar setor ou caixa com tudo que foi bipado nele (24/11/2026, RN-64).
 *
 * Leitura e análise de IA são imutáveis de propósito: nenhuma rotina comum as apaga. Para "apagar
 * o setor e as bipagens dele" a exclusão ganha uma única porta: a transação liga
 * `sl.apagando_setor` (set_config local, que some no COMMIT/ROLLBACK) e só então o DELETE passa.
 * Fora disso nada muda: UPDATE continua bloqueado e DELETE avulso também. Quem apaga fica na
 * trilha (audit_logs), com a contagem do que saiu.
 */
export async function up(pgm) {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION impedir_alteracao_scan() RETURNS trigger AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN
        IF current_setting('sl.apagando_setor', true) = 'on' THEN
          RETURN OLD;
        END IF;
        RAISE EXCEPTION 'SCAN_IMUTAVEL: a leitura % nao pode ser apagada', OLD.id
          USING ERRCODE = '23514';
      END IF;

      IF NEW.client_uuid     IS DISTINCT FROM OLD.client_uuid
         OR NEW.auditoria_id IS DISTINCT FROM OLD.auditoria_id
         OR NEW.contagem_id  IS DISTINCT FROM OLD.contagem_id
         OR NEW.area_id      IS DISTINCT FROM OLD.area_id
         OR NEW.codigo_lido  IS DISTINCT FROM OLD.codigo_lido
         OR NEW.quantidade   IS DISTINCT FROM OLD.quantidade
         OR NEW.fator_conversao IS DISTINCT FROM OLD.fator_conversao
         OR NEW.tipo_entrada IS DISTINCT FROM OLD.tipo_entrada
         OR NEW.usuario_id   IS DISTINCT FROM OLD.usuario_id
         OR NEW.lido_em      IS DISTINCT FROM OLD.lido_em
         OR NEW.registrado_em IS DISTINCT FROM OLD.registrado_em
         OR NEW.estorna_scan_id IS DISTINCT FROM OLD.estorna_scan_id
      THEN
        RAISE EXCEPTION
          'SCAN_IMUTAVEL: o fato bruto da leitura % nao pode ser alterado', OLD.id
          USING ERRCODE = '23514';
      END IF;

      IF OLD.produto_id IS NOT NULL AND NEW.produto_id IS DISTINCT FROM OLD.produto_id THEN
        RAISE EXCEPTION
          'SCAN_IMUTAVEL: o produto da leitura % ja foi definido', OLD.id
          USING ERRCODE = '23514';
      END IF;

      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
  `);

  pgm.sql(`
    CREATE OR REPLACE FUNCTION impedir_alteracao_ia_analise() RETURNS trigger AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN
        IF current_setting('sl.apagando_setor', true) = 'on' THEN
          RETURN OLD;
        END IF;
        RAISE EXCEPTION 'IA_ANALISE_IMUTAVEL: análises de contagem por IA não podem ser apagadas'
          USING ERRCODE = '23514';
      END IF;

      IF NEW.ai_detected_quantity IS DISTINCT FROM OLD.ai_detected_quantity
        OR NEW.ai_quality IS DISTINCT FROM OLD.ai_quality
        OR NEW.ai_confidence IS DISTINCT FROM OLD.ai_confidence
        OR NEW.ai_estimated IS DISTINCT FROM OLD.ai_estimated
        OR NEW.retry_recommended IS DISTINCT FROM OLD.retry_recommended
        OR NEW.retry_reason IS DISTINCT FROM OLD.retry_reason
        OR NEW.modelo IS DISTINCT FROM OLD.modelo
        OR NEW.tentativa IS DISTINCT FROM OLD.tentativa
        OR NEW.capture_uuid IS DISTINCT FROM OLD.capture_uuid
        OR NEW.auditoria_id IS DISTINCT FROM OLD.auditoria_id
        OR NEW.produto_id IS DISTINCT FROM OLD.produto_id
        OR NEW.contagem_id IS DISTINCT FROM OLD.contagem_id
        OR NEW.area_id IS DISTINCT FROM OLD.area_id
        OR NEW.usuario_id IS DISTINCT FROM OLD.usuario_id
        OR NEW.analisada_em IS DISTINCT FROM OLD.analisada_em
        OR NEW.ip IS DISTINCT FROM OLD.ip
      THEN
        RAISE EXCEPTION 'IA_ANALISE_IMUTAVEL: o resultado bruto da análise não pode ser alterado'
          USING ERRCODE = '23514';
      END IF;

      IF OLD.confirmed_quantity IS NOT NULL
        AND (NEW.confirmed_quantity IS DISTINCT FROM OLD.confirmed_quantity
          OR NEW.confirmada_em IS DISTINCT FROM OLD.confirmada_em
          OR NEW.status IS DISTINCT FROM OLD.status)
      THEN
        RAISE EXCEPTION 'IA_ANALISE_IMUTAVEL: a confirmação já registrada não pode ser alterada'
          USING ERRCODE = '23514';
      END IF;

      IF OLD.scan_id IS NOT NULL
        AND (NEW.scan_id IS DISTINCT FROM OLD.scan_id
          OR NEW.evidencia_id IS DISTINCT FROM OLD.evidencia_id)
      THEN
        RAISE EXCEPTION 'IA_ANALISE_IMUTAVEL: o vínculo com o scan já não pode ser alterado'
          USING ERRCODE = '23514';
      END IF;

      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
  `);
}

// Sem volta: voltar a função antiga só trancaria de novo a porta, e não há dado a desfazer.
export async function down() {}
