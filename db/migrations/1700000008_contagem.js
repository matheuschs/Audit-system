/**
 * Contagem física: contagens, agregado por produto/área e o fato bruto das leituras.
 *
 * Três decisões estruturais desta migration:
 *
 * · `auditoria_scans` é o fato bruto e não admite DELETE. O trigger também
 *   recusa qualquer alteração das colunas factuais (código lido, quantidade,
 *   quem bipou, quando). Só o desfecho da leitura muda: uma pendência é
 *   resolvida, uma leitura é estornada. Corrigir bipagem errada gera um novo
 *   scan negativo — nunca apaga o erro (RN-13). É isso que torna a contagem
 *   auditável: o histórico de quem errou e quem corrigiu permanece.
 *
 * · `UNIQUE (contagem_id, client_uuid)` é a garantia anti-duplicidade da
 *   RN-09. O UUID nasce no dispositivo, antes de qualquer rede: reenviar o
 *   mesmo lote dez vezes produz exatamente o resultado de enviá-lo uma vez.
 *   Sem isso, o modo avião viraria estoque inflado.
 *
 * · O agregado (`auditoria_contagem_itens`) é derivado dos scans, mas é
 *   materializado. Recalcular a soma de milhões de leituras a cada consulta de
 *   progresso não sobrevive a uma auditoria real (risco R-09).
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    -- ------------------------------------------------------------------
    -- auditoria_contagens
    -- ------------------------------------------------------------------
    -- Recontagem não tem tabela própria: é uma contagem com numero = 2 e
    -- escopo PARCIAL. A 3ª contagem sai de graça do mesmo modelo.
    CREATE TABLE auditoria_contagens (
      id             BIGSERIAL PRIMARY KEY,
      auditoria_id   BIGINT   NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      numero         SMALLINT NOT NULL,
      escopo         VARCHAR(10) NOT NULL DEFAULT 'TOTAL',
      motivo_geracao VARCHAR(40),
      status         VARCHAR(15) NOT NULL DEFAULT 'ABERTA',
      total_itens_previstos INTEGER NOT NULL DEFAULT 0,
      iniciada_em    TIMESTAMPTZ NOT NULL DEFAULT now(),
      iniciada_por   BIGINT REFERENCES usuarios(id),
      finalizada_em  TIMESTAMPTZ,
      finalizada_por BIGINT REFERENCES usuarios(id),
      observacao     TEXT,
      CONSTRAINT contagem_numero_valido CHECK (numero >= 1),
      CONSTRAINT contagem_escopo_valido CHECK (escopo IN ('TOTAL','PARCIAL')),
      CONSTRAINT contagem_status_valido
        CHECK (status IN ('ABERTA','PAUSADA','FINALIZADA','CANCELADA')),
      CONSTRAINT contagem_motivo_valido CHECK (
        motivo_geracao IS NULL OR motivo_geracao IN
          ('DIVERGENCIA','CRITICIDADE','SOLICITACAO_GESTOR','DESEMPATE')
      ),
      CONSTRAINT contagem_finalizacao_coerente
        CHECK ((status = 'FINALIZADA') = (finalizada_em IS NOT NULL)),
      UNIQUE (auditoria_id, numero)
    );

    -- Uma única contagem ativa por auditoria. Duas contagens abertas ao mesmo
    -- tempo significariam auditores bipando para agregados diferentes sem que
    -- nada acusasse o problema.
    CREATE UNIQUE INDEX contagens_uma_ativa_por_auditoria
      ON auditoria_contagens (auditoria_id) WHERE status IN ('ABERTA','PAUSADA');

    CREATE INDEX contagens_auditoria_idx ON auditoria_contagens (auditoria_id, numero);

    -- ------------------------------------------------------------------
    -- auditoria_contagem_itens — agregado por produto e área
    -- ------------------------------------------------------------------
    CREATE TABLE auditoria_contagem_itens (
      id           BIGSERIAL PRIMARY KEY,
      contagem_id  BIGINT NOT NULL REFERENCES auditoria_contagens(id) ON DELETE CASCADE,
      produto_id   BIGINT NOT NULL REFERENCES produtos(id),
      area_id      BIGINT NOT NULL REFERENCES auditoria_areas(id),
      quantidade   NUMERIC(18,4) NOT NULL DEFAULT 0,
      total_scans  INTEGER NOT NULL DEFAULT 0,
      -- FALSE = produto bipado que não existe no snapshot (RN-11).
      -- Não é erro: é achado de auditoria, e precisa ser distinguível.
      esperado_nesta_contagem BOOLEAN NOT NULL DEFAULT TRUE,
      primeira_leitura_em TIMESTAMPTZ,
      ultima_leitura_em   TIMESTAMPTZ,
      ultimo_usuario_id   BIGINT REFERENCES usuarios(id),
      observacao   TEXT,
      -- Estornar além do que foi contado não deixa o agregado negativo: a
      -- tentativa falha na transação e o auditor recebe erro (RN-13).
      CONSTRAINT contagem_item_qtd_valida CHECK (quantidade >= 0),
      UNIQUE (contagem_id, produto_id, area_id)
    );

    CREATE INDEX contagem_itens_contagem_idx
      ON auditoria_contagem_itens (contagem_id) INCLUDE (produto_id, quantidade);
    CREATE INDEX contagem_itens_produto_idx ON auditoria_contagem_itens (produto_id);

    -- ------------------------------------------------------------------
    -- auditoria_scans — IMUTÁVEL (fato bruto)
    -- ------------------------------------------------------------------
    CREATE TABLE auditoria_scans (
      id            BIGSERIAL PRIMARY KEY,
      client_uuid   UUID   NOT NULL,
      auditoria_id  BIGINT NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      contagem_id   BIGINT NOT NULL REFERENCES auditoria_contagens(id) ON DELETE CASCADE,
      area_id       BIGINT NOT NULL REFERENCES auditoria_areas(id),
      produto_id    BIGINT REFERENCES produtos(id),   -- NULL: código não reconhecido
      codigo_lido   VARCHAR(60) NOT NULL,
      tipo_entrada  VARCHAR(12) NOT NULL DEFAULT 'SCANNER',
      quantidade    NUMERIC(18,4) NOT NULL DEFAULT 1,
      -- Fator do código de barras no momento da leitura. Bipar a caixa
      -- fechada (DUN-14, fator 12) soma 12 unidades. Guardado na linha porque
      -- alterar o cadastro amanhã não pode reescrever o que foi contado hoje.
      fator_conversao NUMERIC(12,4) NOT NULL DEFAULT 1,
      quantidade_aplicada NUMERIC(18,4)
        GENERATED ALWAYS AS (quantidade * fator_conversao) STORED,
      usuario_id    BIGINT NOT NULL REFERENCES usuarios(id),
      dispositivo_id   VARCHAR(64),
      dispositivo_info JSONB,
      -- Dois relógios de propósito: o do aparelho pode estar errado ou
      -- adiantado, o do servidor é o que vale para ordenar os fatos.
      lido_em       TIMESTAMPTZ NOT NULL,
      registrado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
      status        VARCHAR(25) NOT NULL DEFAULT 'APLICADO',
      estorna_scan_id BIGINT REFERENCES auditoria_scans(id),
      resolvido_em  TIMESTAMPTZ,
      resolvido_por BIGINT REFERENCES usuarios(id),
      resolucao_motivo TEXT,
      ip            INET,

      CONSTRAINT scan_status_valido CHECK (
        status IN ('APLICADO','PRODUTO_NAO_ENCONTRADO','ESTORNADO','DESCARTADO')
      ),
      CONSTRAINT scan_tipo_valido CHECK (
        tipo_entrada IN ('SCANNER','MANUAL','CAMERA','AJUSTE')
      ),
      CONSTRAINT scan_quantidade_nao_nula CHECK (quantidade <> 0),
      -- Quantidade negativa existe apenas como estorno (RN-13).
      CONSTRAINT scan_negativa_so_em_ajuste
        CHECK (quantidade > 0 OR tipo_entrada = 'AJUSTE'),
      CONSTRAINT scan_estorno_e_ajuste
        CHECK (estorna_scan_id IS NULL OR tipo_entrada = 'AJUSTE'),
      CONSTRAINT scan_fator_positivo CHECK (fator_conversao > 0),
      -- Pendência é, por definição, leitura sem produto resolvido.
      CONSTRAINT scan_pendencia_sem_produto
        CHECK (status <> 'PRODUTO_NAO_ENCONTRADO' OR produto_id IS NULL),
      CONSTRAINT scan_aplicado_com_produto
        CHECK (status NOT IN ('APLICADO','ESTORNADO') OR produto_id IS NOT NULL),

      UNIQUE (contagem_id, client_uuid)      -- ← a garantia anti-duplicidade
    );

    -- Um scan só pode ser estornado uma vez. Sem esta restrição, dois cliques
    -- em "estornar" descontariam o dobro do que foi contado.
    CREATE UNIQUE INDEX scans_um_estorno_por_leitura
      ON auditoria_scans (estorna_scan_id) WHERE estorna_scan_id IS NOT NULL;

    CREATE INDEX scans_auditoria_idx ON auditoria_scans (auditoria_id, registrado_em);
    CREATE INDEX scans_contagem_produto_idx ON auditoria_scans (contagem_id, produto_id);
    CREATE INDEX scans_usuario_idx ON auditoria_scans (usuario_id, registrado_em);
    CREATE INDEX scans_pendentes_idx
      ON auditoria_scans (contagem_id) WHERE status = 'PRODUTO_NAO_ENCONTRADO';

    -- ------------------------------------------------------------------
    -- Imutabilidade do fato bruto
    -- ------------------------------------------------------------------
    -- "Imutável" aqui é preciso: o QUE foi lido nunca muda; o DESFECHO da
    -- leitura muda uma única vez (pendência resolvida, leitura estornada ou
    -- descartada). Distinguir os dois é o que permite ter fila de pendências
    -- sem abrir mão da prova.
    CREATE OR REPLACE FUNCTION impedir_alteracao_scan()
    RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN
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

      -- Produto só pode ser atribuído a quem não tinha nenhum: resolver
      -- pendência é permitido, trocar o produto de uma leitura aplicada não.
      IF OLD.produto_id IS NOT NULL AND NEW.produto_id IS DISTINCT FROM OLD.produto_id THEN
        RAISE EXCEPTION
          'SCAN_IMUTAVEL: o produto da leitura % ja foi definido', OLD.id
          USING ERRCODE = '23514';
      END IF;

      RETURN NEW;
    END;
    $$;

    CREATE TRIGGER scans_imutaveis
      BEFORE UPDATE OR DELETE ON auditoria_scans
      FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_scan();

    -- ------------------------------------------------------------------
    -- Contagem encerrada não recebe leitura
    -- ------------------------------------------------------------------
    -- O service já valida isso com a linha da contagem travada. O trigger
    -- existe porque um lote atrasado chegando um segundo depois do
    -- encerramento é cenário realista, não hipótese: sem ele, a decisão fica
    -- refém de não haver bug em nenhum caminho da aplicação.
    CREATE OR REPLACE FUNCTION impedir_scan_em_contagem_fechada()
    RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      situacao VARCHAR(15);
    BEGIN
      SELECT c.status INTO situacao
        FROM auditoria_contagens c WHERE c.id = NEW.contagem_id;

      IF situacao IS DISTINCT FROM 'ABERTA' THEN
        RAISE EXCEPTION
          'CONTAGEM_FECHADA: a contagem % esta em % e nao aceita leituras',
          NEW.contagem_id, COALESCE(situacao, 'INEXISTENTE')
          USING ERRCODE = '23514';
      END IF;

      RETURN NEW;
    END;
    $$;

    CREATE TRIGGER scans_apenas_em_contagem_aberta
      BEFORE INSERT ON auditoria_scans
      FOR EACH ROW EXECUTE FUNCTION impedir_scan_em_contagem_fechada();
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TRIGGER IF EXISTS scans_apenas_em_contagem_aberta ON auditoria_scans;
    DROP TRIGGER IF EXISTS scans_imutaveis ON auditoria_scans;
    DROP FUNCTION IF EXISTS impedir_scan_em_contagem_fechada();
    DROP FUNCTION IF EXISTS impedir_alteracao_scan();
    DROP TABLE IF EXISTS auditoria_scans;
    DROP TABLE IF EXISTS auditoria_contagem_itens;
    DROP TABLE IF EXISTS auditoria_contagens;
  `);
}
