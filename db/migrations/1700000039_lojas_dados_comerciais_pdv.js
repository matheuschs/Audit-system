/**
 * Dados comerciais da loja (planilha de lojas) e dados do PDV (planilha
 * dim_pdv), importáveis pela importação em massa de lojas.
 *
 * `IF NOT EXISTS` porque o banco de desenvolvimento já tem parte destas colunas,
 * criadas em 19/10/2026 por uma migration que nunca entrou no repositório (ver
 * 1700000034_lojas_formato_csv.js). Onde existem, ficam como estão; em
 * produção, nascem aqui.
 *
 * Campos que as duas planilhas trazem com valores diferentes para a mesma loja
 * ficam em colunas separadas (sufixo `_pdv`), decisão de 21/10/2026: nenhuma
 * das duas fontes sobrescreve a outra. Os booleanos do PDV aceitam NULL, que
 * significa "a loja não veio na planilha de PDVs".
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE lojas
      ADD COLUMN IF NOT EXISTS cod_cp                      VARCHAR(20),
      ADD COLUMN IF NOT EXISTS canal                       VARCHAR(30),
      ADD COLUMN IF NOT EXISTS classificacao               VARCHAR(30),
      ADD COLUMN IF NOT EXISTS supervisor                         VARCHAR(150),
      ADD COLUMN IF NOT EXISTS lider_responsavel           VARCHAR(150),
      ADD COLUMN IF NOT EXISTS telefone                    VARCHAR(30),
      ADD COLUMN IF NOT EXISTS email                       VARCHAR(150),
      ADD COLUMN IF NOT EXISTS novo_email                  VARCHAR(150),
      ADD COLUMN IF NOT EXISTS gerente                     BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS gerente_hub                 BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS eh_multicanal               BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS gerente_hibrido             VARCHAR(150),
      ADD COLUMN IF NOT EXISTS novos_calculos_gerente_hub  BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS multiplicadora              VARCHAR(150),
      ADD COLUMN IF NOT EXISTS e_multi_lider               BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS e_multi_servicos            BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS gerente_nome                VARCHAR(150),
      ADD COLUMN IF NOT EXISTS lider_pab                   VARCHAR(150),
      ADD COLUMN IF NOT EXISTS latitude                    NUMERIC(9,6),
      ADD COLUMN IF NOT EXISTS longitude                   NUMERIC(9,6),
      ADD COLUMN IF NOT EXISTS supervisor_multicanal              BOOLEAN,
      ADD COLUMN IF NOT EXISTS gerente_multicanal          BOOLEAN,
      ADD COLUMN IF NOT EXISTS grupo_pdv                   VARCHAR(30),
      ADD COLUMN IF NOT EXISTS e_multi_lider_pdv           BOOLEAN,
      ADD COLUMN IF NOT EXISTS e_multi_servicos_pdv        BOOLEAN,
      ADD COLUMN IF NOT EXISTS ativo_pdv                   BOOLEAN;

    ALTER TABLE loja_importacoes ADD COLUMN IF NOT EXISTS atualizados INTEGER NOT NULL DEFAULT 0;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE loja_importacoes DROP COLUMN IF EXISTS atualizados;
    ALTER TABLE lojas
      DROP COLUMN IF EXISTS ativo_pdv,
      DROP COLUMN IF EXISTS e_multi_servicos_pdv,
      DROP COLUMN IF EXISTS e_multi_lider_pdv,
      DROP COLUMN IF EXISTS grupo_pdv,
      DROP COLUMN IF EXISTS gerente_multicanal,
      DROP COLUMN IF EXISTS supervisor_multicanal,
      DROP COLUMN IF EXISTS longitude,
      DROP COLUMN IF EXISTS latitude,
      DROP COLUMN IF EXISTS lider_pab,
      DROP COLUMN IF EXISTS gerente_nome,
      DROP COLUMN IF EXISTS e_multi_servicos,
      DROP COLUMN IF EXISTS e_multi_lider,
      DROP COLUMN IF EXISTS multiplicadora,
      DROP COLUMN IF EXISTS novos_calculos_gerente_hub,
      DROP COLUMN IF EXISTS gerente_hibrido,
      DROP COLUMN IF EXISTS eh_multicanal,
      DROP COLUMN IF EXISTS gerente_hub,
      DROP COLUMN IF EXISTS gerente,
      DROP COLUMN IF EXISTS novo_email,
      DROP COLUMN IF EXISTS email,
      DROP COLUMN IF EXISTS telefone,
      DROP COLUMN IF EXISTS lider_responsavel,
      DROP COLUMN IF EXISTS supervisor,
      DROP COLUMN IF EXISTS classificacao,
      DROP COLUMN IF EXISTS canal,
      DROP COLUMN IF EXISTS cod_cp;
  `);
}
