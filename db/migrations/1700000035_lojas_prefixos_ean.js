/**
 * Prefixos de código de barras por loja.
 *
 * Em muitos produtos o EAN-13 do fabricante carrega a SKU da loja no meio:
 *
 *     7891033 | 51146 | 4        (prefixo da empresa | referência do item = SKU | dígito)
 *
 * Com o prefixo cadastrado, o bip desse EAN resolve para a SKU 51146 mesmo
 * sem o EAN estar cadastrado produto a produto. O prefixo é a TRAVA da regra:
 * sem ele, os dígitos de EAN de qualquer outro fabricante seriam tratados como
 * SKU e, como a maior parte dos números de 5 dígitos é SKU de verdade, a
 * leitura cairia, em silêncio, no produto errado.
 *
 * Fica na loja (e não num parâmetro global) porque é atributo do catálogo da
 * loja, não regra de auditoria: não é congelado por auditoria (RN-06).
 * Lista vazia = regra desligada (comportamento de sempre).
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE lojas ADD COLUMN prefixos_ean TEXT[] NOT NULL DEFAULT '{}';
    -- Cada prefixo: só dígitos, de 4 a 10. (CHECK não aceita subconsulta; o
    -- array vira texto e a expressão valida a lista inteira de uma vez.)
    ALTER TABLE lojas ADD CONSTRAINT lojas_prefixos_ean_validos
      CHECK (array_to_string(prefixos_ean, ',') ~ '^([0-9]{4,10}(,[0-9]{4,10})*)?$');
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE lojas DROP CONSTRAINT IF EXISTS lojas_prefixos_ean_validos;
    ALTER TABLE lojas DROP COLUMN IF EXISTS prefixos_ean;
  `);
}
