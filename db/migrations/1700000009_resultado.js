/**
 * Resultado da auditoria: movimentações, item calculado e a view de divergências.
 *
 * `auditoria_itens_resultado` é a linha do relatório final — uma por produto
 * auditado. Ela guarda os três valores separados (snapshot, teórico ajustado e
 * contado) porque o relatório mostra os três: um número só, sem o caminho até
 * ele, não é auditoria, é opinião (RN-15).
 *
 * Duas escolhas se afastam do desenho original da seção 2.9, e por um motivo
 * só — a RN-06:
 *
 * · A criticidade é gravada **desnormalizada** (código, nome, cor), não como FK
 *   para `criticidade_faixas`. Uma FK deixaria alguém renomear a faixa "Alta"
 *   em janeiro e mudar o que o relatório de agosto diz. A faixa aplicada vem da
 *   cópia congelada na auditoria, e é ali que ela fica.
 *
 * · `exige_justificativa` é coluna da linha, não consulta à faixa (RN-27):
 *   mudar o parâmetro depois não pode alterar o que já foi exigido de alguém.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    -- ------------------------------------------------------------------
    -- auditoria_movimentacoes — entradas e saídas durante a contagem
    -- ------------------------------------------------------------------
    -- Sem isto, uma nota fiscal recebida no meio do inventário vira
    -- divergência: o estoque físico já mudou, o teórico ainda não.
    CREATE TABLE auditoria_movimentacoes (
      id           BIGSERIAL PRIMARY KEY,
      auditoria_id BIGINT NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      produto_id   BIGINT NOT NULL REFERENCES produtos(id),
      tipo         VARCHAR(10) NOT NULL,
      origem       VARCHAR(15) NOT NULL DEFAULT 'MANUAL',
      quantidade   NUMERIC(18,4) NOT NULL,
      documento    VARCHAR(60),
      ocorrido_em  TIMESTAMPTZ NOT NULL,
      -- Desmarcar em vez de apagar: a movimentação registrada e depois
      -- descartada é informação de auditoria, não lixo.
      considerada  BOOLEAN NOT NULL DEFAULT TRUE,
      observacao   TEXT,
      registrado_por BIGINT REFERENCES usuarios(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT movimentacao_tipo_valido CHECK (tipo IN ('ENTRADA','SAIDA')),
      CONSTRAINT movimentacao_origem_valida CHECK (origem IN ('MANUAL','ERP','NF')),
      CONSTRAINT movimentacao_quantidade_positiva CHECK (quantidade > 0)
    );

    CREATE INDEX movimentacoes_auditoria_idx
      ON auditoria_movimentacoes (auditoria_id, produto_id);
    CREATE INDEX movimentacoes_consideradas_idx
      ON auditoria_movimentacoes (auditoria_id) WHERE considerada;

    -- ------------------------------------------------------------------
    -- auditoria_itens_resultado
    -- ------------------------------------------------------------------
    CREATE TABLE auditoria_itens_resultado (
      id           BIGSERIAL PRIMARY KEY,
      auditoria_id BIGINT NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      produto_id   BIGINT NOT NULL REFERENCES produtos(id),

      -- teórico: os três valores, sempre (RN-15)
      quantidade_snapshot         NUMERIC(18,4) NOT NULL DEFAULT 0,
      quantidade_entradas         NUMERIC(18,4) NOT NULL DEFAULT 0,
      quantidade_saidas           NUMERIC(18,4) NOT NULL DEFAULT 0,
      quantidade_teorica_ajustada NUMERIC(18,4) NOT NULL DEFAULT 0,

      -- contagens: NULL = o produto não esteve no escopo daquela contagem
      quantidade_contagem_1 NUMERIC(18,4),
      quantidade_contagem_2 NUMERIC(18,4),
      quantidade_contagem_3 NUMERIC(18,4),
      contagens_extras      JSONB,
      quantidade_final      NUMERIC(18,4) NOT NULL DEFAULT 0,
      contagem_final_numero SMALLINT,
      consenso              VARCHAR(20),

      divergencia_quantidade NUMERIC(18,4)
        GENERATED ALWAYS AS (quantidade_final - quantidade_teorica_ajustada) STORED,
      divergencia_percentual NUMERIC(9,4),

      -- Custo e preço vêm do snapshot CONGELADO, nunca do cadastro atual (RN-21).
      custo_unitario NUMERIC(18,6) NOT NULL DEFAULT 0,
      preco_venda    NUMERIC(18,6) NOT NULL DEFAULT 0,
      -- Item inesperado sem custo no snapshot desta loja: o valor veio do
      -- último snapshot conhecido do produto, ou não veio de lugar nenhum.
      -- O relatório precisa dizer isso em vez de exibir um número inventado.
      custo_estimado BOOLEAN NOT NULL DEFAULT FALSE,
      valor_divergencia_custo NUMERIC(18,2) NOT NULL DEFAULT 0,
      valor_divergencia_venda NUMERIC(18,2) NOT NULL DEFAULT 0,

      classificacao VARCHAR(30) NOT NULL,
      criticidade_codigo  VARCHAR(20),
      criticidade_nome    VARCHAR(50),
      criticidade_cor_hex CHAR(7),
      criticidade_ordem   SMALLINT,

      exige_justificativa BOOLEAN NOT NULL DEFAULT FALSE,
      exige_evidencia     BOOLEAN NOT NULL DEFAULT FALSE,
      exige_recontagem    BOOLEAN NOT NULL DEFAULT FALSE,
      requer_validacao_manual BOOLEAN NOT NULL DEFAULT FALSE,
      status_tratativa    VARCHAR(20) NOT NULL DEFAULT 'NAO_APLICAVEL',

      calculado_em   TIMESTAMPTZ NOT NULL DEFAULT now(),
      versao_calculo SMALLINT NOT NULL DEFAULT 1,

      CONSTRAINT resultado_classificacao_valida CHECK (classificacao IN (
        'CONFORME','CONFORME_APOS_RECONTAGEM','FALTA','SOBRA',
        'NAO_LOCALIZADO','INESPERADO'
      )),
      CONSTRAINT resultado_consenso_valido CHECK (
        consenso IS NULL OR consenso IN ('UNANIME','MAIORIA','SEM_CONSENSO')
      ),
      CONSTRAINT resultado_tratativa_valida CHECK (status_tratativa IN (
        'NAO_APLICAVEL','PENDENTE','JUSTIFICADA','APROVADA','REPROVADA'
      )),
      UNIQUE (auditoria_id, produto_id)
    );

    CREATE INDEX resultado_classificacao_idx
      ON auditoria_itens_resultado (auditoria_id, classificacao);
    -- Ordenar por impacto financeiro é a primeira coisa que o gestor faz:
    -- ninguém trata 12 mil divergências em ordem alfabética.
    CREATE INDEX resultado_impacto_idx
      ON auditoria_itens_resultado (auditoria_id, valor_divergencia_custo);
    -- Reincidência (RN-26) olha o histórico do produto entre auditorias.
    CREATE INDEX resultado_produto_idx
      ON auditoria_itens_resultado (produto_id, auditoria_id);
    CREATE INDEX resultado_tratativa_idx
      ON auditoria_itens_resultado (auditoria_id) WHERE status_tratativa = 'PENDENTE';
    CREATE INDEX resultado_recontagem_idx
      ON auditoria_itens_resultado (auditoria_id) WHERE exige_recontagem;

    -- ------------------------------------------------------------------
    -- vw_auditoria_divergencias
    -- ------------------------------------------------------------------
    -- Atalho nomeado para "o que não fechou". Conforme após recontagem fica
    -- de fora: o item foi reconferido e bateu (RN-18).
    CREATE VIEW vw_auditoria_divergencias AS
      SELECT * FROM auditoria_itens_resultado
       WHERE classificacao NOT IN ('CONFORME','CONFORME_APOS_RECONTAGEM');
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP VIEW IF EXISTS vw_auditoria_divergencias;
    DROP TABLE IF EXISTS auditoria_itens_resultado;
    DROP TABLE IF EXISTS auditoria_movimentacoes;
  `);
}
