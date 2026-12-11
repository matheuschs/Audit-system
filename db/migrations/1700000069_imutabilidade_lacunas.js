/**
 * Fecha as lacunas de imutabilidade que sobravam por SQL direto (RN-32, R-06).
 *
 * Princípio: bloquear só o que NENHUM fluxo legítimo faz; para o que um fluxo faz, exigir a condição
 * de negócio (status da auditoria), e não só uma chave de sessão.
 *
 * (a) `auditorias` em FINALIZADA: nada muda (só `updated_at`/`updated_by`); a única saída é a reabertura
 *     (status -> EM_ANALISE) com a linha de `auditoria_reaberturas` gravada na MESMA transação
 *     (é o que o `reaberturaService` já faz antes de chamar a máquina de estados), e ela não toca em
 *     loja, snapshot nem parâmetros congelados.
 * (b) Cabeçalho do snapshot congelado (hash e totais) e itens de snapshot já substituído por uma
 *     versão mais nova (a v1 preservada numa reimportação).
 * (c) `auditoria_ajustes_quantidade` é só-anexar (sem UPDATE; DELETE só pela exclusão do setor em
 *     fase aberta, RN-64, ou pela exclusão geral, RN-68); `auditoria_movimentacoes` só muda
 *     `considerada`, e não em FINALIZADA; `auditoria_contagem_itens` não muda em FINALIZADA.
 * (d) A porta `sl.apagando_setor` deixa de bastar para apagar leituras de auditoria FINALIZADA:
 *     exige também a porta da exclusão geral (RN-68), que apaga auditorias finalizadas por desenho.
 *
 * Nenhum dado é reescrito. Erro sempre 23514, como nos triggers anteriores.
 */

const SCAN_ANTERIOR = `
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
`;

export async function up(pgm) {
  // (a) auditorias ---------------------------------------------------------
  pgm.sql(`
    CREATE OR REPLACE FUNCTION impedir_alteracao_auditoria_finalizada()
    RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.status <> 'FINALIZADA' THEN
        RETURN NEW;
      END IF;

      IF NEW.status = 'FINALIZADA' THEN
        IF (to_jsonb(NEW) - 'updated_at' - 'updated_by')
           IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at' - 'updated_by') THEN
          RAISE EXCEPTION
            'AUDITORIA_FINALIZADA: a auditoria % esta finalizada e nao admite UPDATE', OLD.id
            USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END IF;

      -- Saída: só a reabertura (RN-33), registrada nesta mesma transação, e sem mexer no resto.
      IF NEW.status <> 'EM_ANALISE'
         OR NOT EXISTS (SELECT 1 FROM auditoria_reaberturas r
                         WHERE r.auditoria_id = OLD.id AND r.created_at = now())
         OR (to_jsonb(NEW) - 'status' - 'updated_at' - 'updated_by' - 'analise_iniciada_em')
            IS DISTINCT FROM
            (to_jsonb(OLD) - 'status' - 'updated_at' - 'updated_by' - 'analise_iniciada_em')
      THEN
        RAISE EXCEPTION
          'AUDITORIA_FINALIZADA: a auditoria % so sai de FINALIZADA pela reabertura (RN-33)', OLD.id
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $$;

    CREATE TRIGGER auditorias_finalizada_imutavel
      BEFORE UPDATE ON auditorias
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_auditoria_finalizada();
  `);

  // (b) snapshots ----------------------------------------------------------
  pgm.sql(`
    CREATE OR REPLACE FUNCTION impedir_alteracao_cabecalho_snapshot_congelado()
    RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.congelado_em IS NOT NULL
         AND (to_jsonb(NEW) - 'congelado_em') IS DISTINCT FROM (to_jsonb(OLD) - 'congelado_em') THEN
        RAISE EXCEPTION
          'SNAPSHOT_CONGELADO: o cabecalho do snapshot % (hash e totais) nao pode ser alterado', OLD.id
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $$;

    CREATE TRIGGER snapshots_cabecalho_congelado
      BEFORE UPDATE ON auditoria_snapshots
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_cabecalho_snapshot_congelado();

    -- Itens de uma versao que ja tem versao mais nova (v1 preservada na reimportacao).
    CREATE OR REPLACE FUNCTION impedir_alteracao_snapshot_substituido()
    RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      alvo BIGINT;
    BEGIN
      IF TG_OP = 'DELETE' AND current_setting('sl.apagando_auditorias', true) = 'on' THEN
        RETURN OLD;
      END IF;

      alvo := COALESCE(NEW.snapshot_id, OLD.snapshot_id);
      IF EXISTS (SELECT 1 FROM auditoria_snapshots s
                   JOIN auditoria_snapshots n ON n.auditoria_id = s.auditoria_id AND n.versao > s.versao
                  WHERE s.id = alvo) THEN
        RAISE EXCEPTION
          'SNAPSHOT_CONGELADO: o snapshot % foi substituido por uma versao mais nova e nao admite %',
          alvo, TG_OP
          USING ERRCODE = '23514';
      END IF;
      RETURN COALESCE(NEW, OLD);
    END;
    $$;

    CREATE TRIGGER snapshot_itens_versao_substituida
      BEFORE INSERT OR UPDATE OR DELETE ON auditoria_snapshot_itens
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_snapshot_substituido();
  `);

  // (c) ajustes de quantidade, movimentações, agregado da contagem ----------
  pgm.sql(`
    -- Só-anexar. DELETE: exclusão do setor (RN-64) em fase aberta, ou exclusão geral (RN-68), ou
    -- cascata da própria auditoria (a linha dela já não existe).
    CREATE OR REPLACE FUNCTION impedir_alteracao_ajuste_quantidade()
    RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      situacao VARCHAR(30);
    BEGIN
      IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION
          'REGISTRO_IMUTAVEL: o ajuste de quantidade % e so-anexar e nao admite UPDATE', OLD.id
          USING ERRCODE = '23514';
      END IF;

      IF current_setting('sl.apagando_auditorias', true) = 'on' THEN
        RETURN OLD;
      END IF;

      SELECT status INTO situacao FROM auditorias WHERE id = OLD.auditoria_id;
      IF situacao IS NULL
         OR (current_setting('sl.apagando_setor', true) = 'on' AND situacao <> 'FINALIZADA') THEN
        RETURN OLD;
      END IF;

      RAISE EXCEPTION
        'REGISTRO_IMUTAVEL: o ajuste de quantidade % so sai com a exclusao do setor em fase aberta', OLD.id
        USING ERRCODE = '23514';
    END;
    $$;

    CREATE TRIGGER ajustes_quantidade_so_anexar
      BEFORE UPDATE OR DELETE ON auditoria_ajustes_quantidade
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_ajuste_quantidade();

    -- Movimentação: só "considerada" muda, e não em FINALIZADA; ninguém apaga fora da exclusão geral.
    CREATE OR REPLACE FUNCTION impedir_alteracao_movimentacao()
    RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      situacao VARCHAR(30);
    BEGIN
      SELECT status INTO situacao FROM auditorias WHERE id = OLD.auditoria_id;

      IF TG_OP = 'DELETE' THEN
        IF situacao IS NULL OR current_setting('sl.apagando_auditorias', true) = 'on' THEN
          RETURN OLD;
        END IF;
        RAISE EXCEPTION 'REGISTRO_IMUTAVEL: a movimentacao % nao pode ser apagada', OLD.id
          USING ERRCODE = '23514';
      END IF;

      IF situacao = 'FINALIZADA' THEN
        RAISE EXCEPTION
          'AUDITORIA_FINALIZADA: a auditoria % esta finalizada e nao admite UPDATE', OLD.auditoria_id
          USING ERRCODE = '23514';
      END IF;
      IF (to_jsonb(NEW) - 'considerada') IS DISTINCT FROM (to_jsonb(OLD) - 'considerada') THEN
        RAISE EXCEPTION 'REGISTRO_IMUTAVEL: so "considerada" da movimentacao % pode mudar', OLD.id
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $$;

    CREATE TRIGGER movimentacoes_fato_imutavel
      BEFORE UPDATE OR DELETE ON auditoria_movimentacoes
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_movimentacao();

    -- Agregado da contagem: congelado com a auditoria (a contagem aberta/recontagem segue livre).
    CREATE OR REPLACE FUNCTION impedir_alteracao_contagem_item_pos_encerramento()
    RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      alvo BIGINT;
      situacao VARCHAR(30);
    BEGIN
      IF TG_OP = 'DELETE' AND current_setting('sl.apagando_auditorias', true) = 'on' THEN
        RETURN OLD;
      END IF;

      SELECT a.id, a.status INTO alvo, situacao
        FROM auditoria_contagens c JOIN auditorias a ON a.id = c.auditoria_id
       WHERE c.id = COALESCE(NEW.contagem_id, OLD.contagem_id);

      IF situacao = 'FINALIZADA' THEN
        RAISE EXCEPTION
          'AUDITORIA_FINALIZADA: a auditoria % esta finalizada e nao admite % no agregado da contagem',
          alvo, TG_OP
          USING ERRCODE = '23514';
      END IF;
      RETURN COALESCE(NEW, OLD);
    END;
    $$;

    CREATE TRIGGER contagem_itens_imutaveis_pos_encerramento
      BEFORE INSERT OR UPDATE OR DELETE ON auditoria_contagem_itens
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_contagem_item_pos_encerramento();
  `);

  // (d) leituras: a porta do setor não vale para auditoria FINALIZADA ------
  pgm.sql(`
    CREATE OR REPLACE FUNCTION impedir_alteracao_scan() RETURNS trigger AS $$
    DECLARE
      situacao VARCHAR(30);
    BEGIN
      IF TG_OP = 'DELETE' THEN
        IF current_setting('sl.apagando_setor', true) = 'on' THEN
          SELECT status INTO situacao FROM auditorias WHERE id = OLD.auditoria_id;
          IF situacao IS DISTINCT FROM 'FINALIZADA'
             OR current_setting('sl.apagando_auditorias', true) = 'on' THEN
            RETURN OLD;
          END IF;
        END IF;
        RAISE EXCEPTION 'SCAN_IMUTAVEL: a leitura % nao pode ser apagada', OLD.id
          USING ERRCODE = '23514';
      END IF;
${SCAN_ANTERIOR.slice(SCAN_ANTERIOR.indexOf('      IF NEW.client_uuid'))}
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TRIGGER IF EXISTS contagem_itens_imutaveis_pos_encerramento ON auditoria_contagem_itens;
    DROP FUNCTION IF EXISTS impedir_alteracao_contagem_item_pos_encerramento();
    DROP TRIGGER IF EXISTS movimentacoes_fato_imutavel ON auditoria_movimentacoes;
    DROP FUNCTION IF EXISTS impedir_alteracao_movimentacao();
    DROP TRIGGER IF EXISTS ajustes_quantidade_so_anexar ON auditoria_ajustes_quantidade;
    DROP FUNCTION IF EXISTS impedir_alteracao_ajuste_quantidade();
    DROP TRIGGER IF EXISTS snapshot_itens_versao_substituida ON auditoria_snapshot_itens;
    DROP FUNCTION IF EXISTS impedir_alteracao_snapshot_substituido();
    DROP TRIGGER IF EXISTS snapshots_cabecalho_congelado ON auditoria_snapshots;
    DROP FUNCTION IF EXISTS impedir_alteracao_cabecalho_snapshot_congelado();
    DROP TRIGGER IF EXISTS auditorias_finalizada_imutavel ON auditorias;
    DROP FUNCTION IF EXISTS impedir_alteracao_auditoria_finalizada();
  `);
  pgm.sql(SCAN_ANTERIOR);
}
