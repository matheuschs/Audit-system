-- Produto sem código de barras ativo e cujo código é só número (e não tudo zero):
-- o número vira código de barras (tipo GTIN). A chave interna (codigo_produto) não muda.
-- Idempotente: produto que já tem código de barras ativo é ignorado, e um número que já é
-- código de outro produto não entra (ON CONFLICT DO NOTHING, índice único dos ativos).
--
--   docker exec -i stocklens_postgres psql -U $POSTGRES_USER -d $POSTGRES_DB < backend/scripts/catalogo-codigo-como-codigo-de-barras.sql
INSERT INTO produtos_codigos_barras (produto_id, codigo_barras, tipo, principal, fator_conversao)
SELECT p.id, p.codigo_produto, 'GTIN', TRUE, 1
  FROM produtos p
 WHERE p.deleted_at IS NULL
   AND p.codigo_produto ~ '^[0-9]{1,40}$'
   AND p.codigo_produto !~ '^0+$'
   AND NOT EXISTS (SELECT 1 FROM produtos_codigos_barras c WHERE c.produto_id = p.id AND c.ativo)
ON CONFLICT DO NOTHING;
