/**
 * Região do país e gestor da regional; responsável da loja.
 *
 * `regionais.regiao_pais` (Norte, Nordeste, Centro-Oeste, Sudeste, Sul) e
 * `regionais.gestor_usuario_id` (quem gerencia a regional) são opcionais: as
 * regionais já cadastradas continuam válidas até alguém preencher.
 *
 * `lojas.responsavel_usuario_id` é obrigatório para quem cria ou edita uma loja
 * (regra na API e na importação), mas a coluna aceita NULL: as lojas que já
 * existiam não têm responsável e não podem ser apagadas nem bloqueadas por isso.
 *
 * As duas FKs usam ON DELETE SET NULL: o vínculo é informação de contato, e
 * remover um usuário não pode ser barrado por ele nem apagar a loja/regional.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE regionais
      ADD COLUMN regiao_pais VARCHAR(12),
      ADD COLUMN gestor_usuario_id BIGINT REFERENCES usuarios(id) ON DELETE SET NULL;
    ALTER TABLE regionais ADD CONSTRAINT regionais_regiao_pais_valida
      CHECK (regiao_pais IS NULL OR regiao_pais IN
        ('NORTE', 'NORDESTE', 'CENTRO_OESTE', 'SUDESTE', 'SUL'));
    CREATE INDEX regionais_gestor_idx ON regionais (gestor_usuario_id)
      WHERE gestor_usuario_id IS NOT NULL;

    ALTER TABLE lojas
      ADD COLUMN responsavel_usuario_id BIGINT REFERENCES usuarios(id) ON DELETE SET NULL;
    CREATE INDEX lojas_responsavel_idx ON lojas (responsavel_usuario_id)
      WHERE responsavel_usuario_id IS NOT NULL AND deleted_at IS NULL;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP INDEX IF EXISTS lojas_responsavel_idx;
    ALTER TABLE lojas DROP COLUMN IF EXISTS responsavel_usuario_id;
    DROP INDEX IF EXISTS regionais_gestor_idx;
    ALTER TABLE regionais DROP CONSTRAINT IF EXISTS regionais_regiao_pais_valida;
    ALTER TABLE regionais DROP COLUMN IF EXISTS gestor_usuario_id;
    ALTER TABLE regionais DROP COLUMN IF EXISTS regiao_pais;
  `);
}
