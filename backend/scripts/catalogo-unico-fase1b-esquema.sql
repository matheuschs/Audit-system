-- FASE 1b do catálogo único: ESQUEMA (rápido). Roda DEPOIS de catalogo-unico-fase1-unificar.sql.
-- Vira a migration 1700000052 junto do código novo (Fase 2); fica aqui como SQL para ser
-- testado antes. NÃO aplicar com o código antigo no ar: ele ainda usa produtos.loja_id.
--
-- Uso:  psql ... -f catalogo-unico-fase1b-esquema.sql   (com -v executar=1 para gravar)
\set ON_ERROR_STOP on
\if :{?executar} \else \set executar 0 \endif

BEGIN;
SET LOCAL lock_timeout = '60s';

DO $$
DECLARE c bigint;
BEGIN
  SELECT count(*) INTO c FROM (SELECT codigo_produto FROM produtos WHERE deleted_at IS NULL GROUP BY 1 HAVING count(*) > 1) x;
  IF c > 0 THEN
    RAISE EXCEPTION 'CATALOGO_UNICO: % códigos repetidos entre lojas. Rode catalogo-unico-fase1-unificar.sql antes.', c;
  END IF;
  SELECT count(*) INTO c FROM (SELECT codigo_barras FROM produtos_codigos_barras WHERE ativo GROUP BY 1 HAVING count(*) > 1) x;
  IF c > 0 THEN
    RAISE EXCEPTION 'CATALOGO_UNICO: % códigos de barras repetidos. Rode catalogo-unico-fase1-unificar.sql antes.', c;
  END IF;
END $$;

DROP INDEX IF EXISTS codigos_barras_loja_idx;
DROP INDEX IF EXISTS codigos_barras_uk;
DROP INDEX IF EXISTS produtos_loja_idx;
DROP INDEX IF EXISTS produtos_codigo_uk;

ALTER TABLE produtos_codigos_barras DROP COLUMN loja_id;
ALTER TABLE produtos DROP COLUMN loja_id;

CREATE UNIQUE INDEX produtos_codigo_uk ON produtos (codigo_produto) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX codigos_barras_uk ON produtos_codigos_barras (codigo_barras) WHERE ativo;

\if :executar
  COMMIT;
\else
  \echo '>>> SIMULAÇÃO (ROLLBACK)'
  ROLLBACK;
\endif
