/**
 * Regional: "região do país" vira a UF da regional, só estados do Nordeste.
 *
 * Pedido de 21/10/2026: o campo deve listar apenas as UFs do Nordeste (a rede
 * é nordestina), não as 5 regiões do país. A coluna `regiao_pais` não tinha
 * nenhum valor gravado quando esta migration foi escrita, então a troca é
 * direta: some a coluna antiga e nasce `uf`, opcional.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE regionais DROP CONSTRAINT IF EXISTS regionais_regiao_pais_valida;
    ALTER TABLE regionais DROP COLUMN IF EXISTS regiao_pais;
    ALTER TABLE regionais ADD COLUMN uf CHAR(2);
    ALTER TABLE regionais ADD CONSTRAINT regionais_uf_nordeste
      CHECK (uf IS NULL OR uf IN ('MA', 'PI', 'CE', 'RN', 'PB', 'PE', 'AL', 'SE', 'BA'));
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE regionais DROP CONSTRAINT IF EXISTS regionais_uf_nordeste;
    ALTER TABLE regionais DROP COLUMN IF EXISTS uf;
    ALTER TABLE regionais ADD COLUMN regiao_pais VARCHAR(12);
    ALTER TABLE regionais ADD CONSTRAINT regionais_regiao_pais_valida
      CHECK (regiao_pais IS NULL OR regiao_pais IN
        ('NORTE', 'NORDESTE', 'CENTRO_OESTE', 'SUDESTE', 'SUL'));
  `);
}
