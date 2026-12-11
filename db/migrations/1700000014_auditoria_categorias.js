/**
 * Auditoria cíclica/rotativa por categoria (Fase 8+, Q2 de docs/08-parametrizacoes.md).
 *
 * `auditorias.tipo` já aceitava 'CICLICA' desde a Fase 2, mas nada consumia o
 * valor — nenhum service, nenhum filtro. Esta migration dá a ele o dado que
 * faltava: quais categorias de `produtos.categoria` compõem o recorte.
 *
 * O CHECK amarra tipo e categorias nos dois sentidos — não só "cíclica exige
 * categorias", mas também "categorias só existem em cíclica" — para que o
 * dado nunca fique ambíguo (uma GERAL com categorias preenchidas por engano
 * pareceria filtrada sem estar).
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE auditorias ADD COLUMN categorias TEXT[];

    ALTER TABLE auditorias ADD CONSTRAINT auditorias_categorias_ciclica CHECK (
      (tipo = 'CICLICA' AND categorias IS NOT NULL AND array_length(categorias, 1) > 0)
      OR (tipo <> 'CICLICA' AND categorias IS NULL)
    );
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE auditorias DROP CONSTRAINT IF EXISTS auditorias_categorias_ciclica;
    ALTER TABLE auditorias DROP COLUMN IF EXISTS categorias;
  `);
}
