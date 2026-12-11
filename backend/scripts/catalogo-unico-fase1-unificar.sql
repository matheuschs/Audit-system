-- FASE 1 do catálogo único: UNIFICA os produtos repetidos entre lojas.
--
-- O que faz (tudo numa transação só; se qualquer coisa falhar, nada é gravado):
--   1. Une as SKUs que são o próprio EAN de outra SKU (ex.: 7891033013142 -> 1314).
--   2. Escolhe um produto "canônico" por código (ativo > provisório; descrição real > provisória).
--   3. Junta no canônico a melhor descrição, categoria, foto etc. dos repetidos.
--   4. Une os códigos de barras (cada EAN fica com um só produto).
--   5. Religa as 8 tabelas das auditorias ao produto canônico (os gatilhos de
--      "imutável" são desligados só dentro desta transação).
--   6. Apaga os produtos repetidos e confere as contagens.
--
-- NÃO remove a coluna loja_id: isso é a migration da Fase 1b, junto do código novo.
-- Depois de rodar este script o sistema ANTIGO deixa de achar os produtos em
-- outras lojas: rode só com o sistema parado e com o código novo pronto.
--
-- Uso (SIMULA e desfaz tudo no final — padrão):
--     psql ... -f catalogo-unico-fase1-unificar.sql
-- Uso (GRAVA de verdade, depois de backup):
--     psql ... -v executar=1 -f catalogo-unico-fase1-unificar.sql
-- Se houver EAN ligado a produtos realmente diferentes, o script para; para
-- aceitar (o EAN fica no produto preferido e os outros perdem o EAN):
--     -v aceitar_conflito_ean=1
\set ON_ERROR_STOP on
\pset pager off
\if :{?executar} \else \set executar 0 \endif
\if :{?aceitar_conflito_ean} \else \set aceitar_conflito_ean 0 \endif

BEGIN;
SET LOCAL statement_timeout = 0;
SET LOCAL lock_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 0. Fotografia "antes" (para conferir no fim)
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE antes ON COMMIT DROP AS
SELECT 'produtos'::text AS t, count(*) n FROM produtos
UNION ALL SELECT 'snapshot_itens', count(*) FROM auditoria_snapshot_itens
UNION ALL SELECT 'contagem_itens', count(*) FROM auditoria_contagem_itens
UNION ALL SELECT 'scans', count(*) FROM auditoria_scans
UNION ALL SELECT 'movimentacoes', count(*) FROM auditoria_movimentacoes
UNION ALL SELECT 'itens_resultado', count(*) FROM auditoria_itens_resultado
UNION ALL SELECT 'ia_analises', count(*) FROM auditoria_contagem_ia_analises
UNION ALL SELECT 'ajustes_quantidade', count(*) FROM auditoria_ajustes_quantidade
UNION ALL SELECT 'leitura_notas', count(*) FROM auditoria_leitura_notas;

-- ---------------------------------------------------------------------------
-- 1. SKU que é o próprio EAN de outra SKU -> vira a SKU dona do EAN
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE alias ON COMMIT DROP AS
SELECT x.codigo_produto AS codigo_de,
       min(y.codigo_produto) AS codigo_para,
       count(DISTINCT y.codigo_produto) AS candidatas
  FROM (SELECT DISTINCT codigo_produto FROM produtos WHERE codigo_produto ~ '^[0-9]{8,14}$') x
  JOIN produtos_codigos_barras b ON b.codigo_barras = x.codigo_produto AND b.ativo
  JOIN produtos y ON y.id = b.produto_id AND y.deleted_at IS NULL AND y.codigo_produto <> x.codigo_produto
 GROUP BY x.codigo_produto;

-- ambíguas (o EAN aponta para mais de uma SKU) ficam como estão; e nada de cadeia
DELETE FROM alias WHERE candidatas > 1 OR codigo_para IN (SELECT codigo_de FROM alias);
SELECT count(*) AS skus_que_sao_o_proprio_ean_unidas FROM alias;

-- ---------------------------------------------------------------------------
-- 2. Produto canônico por código
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE mapa ON COMMIT DROP AS
SELECT p.id AS antigo,
       first_value(p.id) OVER (
         PARTITION BY COALESCE(a.codigo_para, p.codigo_produto)
         ORDER BY (p.codigo_produto = COALESCE(a.codigo_para, p.codigo_produto)) DESC,
                  (p.deleted_at IS NULL) DESC,
                  p.ativo DESC,
                  (p.descricao <> p.codigo_produto) DESC,
                  p.updated_at DESC, p.id
       ) AS canonico,
       COALESCE(a.codigo_para, p.codigo_produto) AS chave
  FROM produtos p
  LEFT JOIN alias a ON a.codigo_de = p.codigo_produto;
CREATE UNIQUE INDEX ON mapa (antigo);
CREATE INDEX ON mapa (canonico);

SELECT count(*) AS produtos_antes,
       count(DISTINCT canonico) AS produtos_depois,
       count(*) FILTER (WHERE antigo <> canonico) AS serao_unidos
  FROM mapa;

-- Rastro permanente do que foi unido (para auditoria e para desfazer à mão).
CREATE TABLE IF NOT EXISTS produtos_unificacao (
  antigo_id BIGINT PRIMARY KEY,
  canonico_id BIGINT NOT NULL,
  codigo_produto VARCHAR(50) NOT NULL,
  loja_id BIGINT,
  descricao VARCHAR(255),
  unificado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO produtos_unificacao (antigo_id, canonico_id, codigo_produto, loja_id, descricao)
SELECT m.antigo, m.canonico, p.codigo_produto, p.loja_id, p.descricao
  FROM mapa m JOIN produtos p ON p.id = m.antigo
 WHERE m.antigo <> m.canonico
ON CONFLICT (antigo_id) DO NOTHING;

CREATE TEMP TABLE mapa_dif ON COMMIT DROP AS SELECT antigo, canonico FROM mapa WHERE antigo <> canonico;
CREATE UNIQUE INDEX ON mapa_dif (antigo);

-- ---------------------------------------------------------------------------
-- 3. Colisões nas tabelas com chave única (devem ser zero)
-- ---------------------------------------------------------------------------
DO $$
DECLARE c bigint;
BEGIN
  SELECT count(*) INTO c FROM (
    SELECT s.snapshot_id, COALESCE(d.canonico, s.produto_id)
      FROM auditoria_snapshot_itens s LEFT JOIN mapa_dif d ON d.antigo = s.produto_id
     GROUP BY 1, 2 HAVING count(*) > 1) x;
  IF c > 0 THEN RAISE EXCEPTION 'COLISAO: % produtos repetidos no mesmo snapshot', c; END IF;

  SELECT count(*) INTO c FROM (
    SELECT s.contagem_id, s.area_id, COALESCE(d.canonico, s.produto_id)
      FROM auditoria_contagem_itens s LEFT JOIN mapa_dif d ON d.antigo = s.produto_id
     GROUP BY 1, 2, 3 HAVING count(*) > 1) x;
  IF c > 0 THEN RAISE EXCEPTION 'COLISAO: % produtos repetidos na contagem', c; END IF;

  SELECT count(*) INTO c FROM (
    SELECT s.auditoria_id, COALESCE(d.canonico, s.produto_id)
      FROM auditoria_itens_resultado s LEFT JOIN mapa_dif d ON d.antigo = s.produto_id
     GROUP BY 1, 2 HAVING count(*) > 1) x;
  IF c > 0 THEN RAISE EXCEPTION 'COLISAO: % produtos repetidos no resultado', c; END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Melhores dados no canônico
-- ---------------------------------------------------------------------------
UPDATE produtos c SET
       descricao = j.descricao,
       descricao_reduzida = COALESCE(c.descricao_reduzida, j.descricao_reduzida),
       categoria = COALESCE(c.categoria, j.categoria),
       subcategoria = COALESCE(c.subcategoria, j.subcategoria),
       fabricante = COALESCE(c.fabricante, j.fabricante),
       foto_url = COALESCE(c.foto_url, j.foto_url),
       controla_serial = c.controla_serial OR j.controla_serial,
       marcado_critico = c.marcado_critico OR j.marcado_critico,
       ativo = CASE WHEN c.deleted_at IS NULL THEN c.ativo OR j.ativo ELSE c.ativo END
  FROM (
    SELECT m.canonico,
           (array_agg(p.descricao ORDER BY (p.deleted_at IS NULL) DESC, (p.descricao <> p.codigo_produto) DESC, p.updated_at DESC))[1] AS descricao,
           (array_agg(p.descricao_reduzida ORDER BY (p.descricao_reduzida IS NOT NULL) DESC, p.updated_at DESC))[1] AS descricao_reduzida,
           (array_agg(p.categoria ORDER BY (p.categoria IS NOT NULL) DESC, p.updated_at DESC))[1] AS categoria,
           (array_agg(p.subcategoria ORDER BY (p.subcategoria IS NOT NULL) DESC, p.updated_at DESC))[1] AS subcategoria,
           (array_agg(p.fabricante ORDER BY (p.fabricante IS NOT NULL) DESC, p.updated_at DESC))[1] AS fabricante,
           (array_agg(p.foto_url ORDER BY (p.foto_url IS NOT NULL) DESC, p.updated_at DESC))[1] AS foto_url,
           bool_or(p.controla_serial) AS controla_serial,
           bool_or(p.marcado_critico) AS marcado_critico,
           COALESCE(bool_or(p.ativo) FILTER (WHERE p.deleted_at IS NULL), false) AS ativo
      FROM mapa m JOIN produtos p ON p.id = m.antigo
     GROUP BY m.canonico
    HAVING count(*) > 1
  ) j
 WHERE c.id = j.canonico;

-- ---------------------------------------------------------------------------
-- 5. Códigos de barras: cada EAN ativo fica com um produto só
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE bc ON COMMIT DROP AS
SELECT b.id, b.codigo_barras, m.canonico,
       row_number() OVER (PARTITION BY b.codigo_barras
                          ORDER BY (b.produto_id = m.canonico) DESC, b.principal DESC, b.id) AS rn
  FROM produtos_codigos_barras b JOIN mapa m ON m.antigo = b.produto_id
 WHERE b.ativo;

SELECT set_config('sl.aceitar_conflito_ean', :'aceitar_conflito_ean', true) AS aceitar_conflito_ean;
SELECT count(*) AS eans_ligados_a_produtos_diferentes
  FROM (SELECT codigo_barras FROM bc GROUP BY 1 HAVING count(DISTINCT canonico) > 1) x;

DO $$
DECLARE c bigint;
BEGIN
  SELECT count(*) INTO c FROM (SELECT codigo_barras FROM bc GROUP BY 1 HAVING count(DISTINCT canonico) > 1) x;
  IF c > 0 AND current_setting('sl.aceitar_conflito_ean') = '0' THEN
    RAISE EXCEPTION 'CONFLITO_EAN: % códigos de barras ligados a produtos diferentes (use -v aceitar_conflito_ean=1 depois de conferir)', c;
  END IF;
END $$;

-- repetidos (mesmo EAN no mesmo produto unido) e perdedores de conflito saem
DELETE FROM produtos_codigos_barras WHERE id IN (SELECT id FROM bc WHERE rn > 1);
-- os não-ativos dos repetidos saem junto com eles (CASCADE no passo 7)
-- quem fica passa a ser do canônico; "principal" só pode existir um por produto
UPDATE produtos_codigos_barras SET principal = false
 WHERE produto_id IN (SELECT antigo FROM mapa_dif) AND principal;
UPDATE produtos_codigos_barras b SET produto_id = bc.canonico
  FROM bc WHERE bc.id = b.id AND bc.rn = 1 AND b.produto_id <> bc.canonico;
UPDATE produtos_codigos_barras b SET principal = true
  FROM (SELECT DISTINCT ON (produto_id) id, produto_id FROM produtos_codigos_barras WHERE ativo ORDER BY produto_id, principal DESC, id) f
 WHERE b.id = f.id
   AND NOT EXISTS (SELECT 1 FROM produtos_codigos_barras x WHERE x.produto_id = f.produto_id AND x.ativo AND x.principal)
   AND f.produto_id IN (SELECT canonico FROM mapa_dif);

-- ---------------------------------------------------------------------------
-- 6. Religa as auditorias (gatilhos de "imutável" desligados só aqui dentro)
-- ---------------------------------------------------------------------------
ALTER TABLE auditoria_scans DISABLE TRIGGER scans_imutaveis;
ALTER TABLE auditoria_contagem_ia_analises DISABLE TRIGGER ia_analises_imutaveis;
ALTER TABLE auditoria_snapshot_itens DISABLE TRIGGER snapshot_itens_imutaveis;
ALTER TABLE auditoria_itens_resultado DISABLE TRIGGER resultado_imutavel_pos_encerramento;

UPDATE auditoria_snapshot_itens t SET produto_id = d.canonico FROM mapa_dif d WHERE t.produto_id = d.antigo;
UPDATE auditoria_contagem_itens t SET produto_id = d.canonico FROM mapa_dif d WHERE t.produto_id = d.antigo;
UPDATE auditoria_scans t SET produto_id = d.canonico FROM mapa_dif d WHERE t.produto_id = d.antigo;
UPDATE auditoria_movimentacoes t SET produto_id = d.canonico FROM mapa_dif d WHERE t.produto_id = d.antigo;
UPDATE auditoria_itens_resultado t SET produto_id = d.canonico FROM mapa_dif d WHERE t.produto_id = d.antigo;
UPDATE auditoria_contagem_ia_analises t SET produto_id = d.canonico FROM mapa_dif d WHERE t.produto_id = d.antigo;
UPDATE auditoria_ajustes_quantidade t SET produto_id = d.canonico FROM mapa_dif d WHERE t.produto_id = d.antigo;
UPDATE auditoria_leitura_notas t SET produto_sugerido_id = d.canonico FROM mapa_dif d WHERE t.produto_sugerido_id = d.antigo;

ALTER TABLE auditoria_scans ENABLE TRIGGER scans_imutaveis;
ALTER TABLE auditoria_contagem_ia_analises ENABLE TRIGGER ia_analises_imutaveis;
ALTER TABLE auditoria_snapshot_itens ENABLE TRIGGER snapshot_itens_imutaveis;
ALTER TABLE auditoria_itens_resultado ENABLE TRIGGER resultado_imutavel_pos_encerramento;

-- ---------------------------------------------------------------------------
-- 7. Apaga os repetidos (e o que sobrou dos códigos de barras deles)
-- ---------------------------------------------------------------------------
DELETE FROM produtos WHERE id IN (SELECT antigo FROM mapa_dif);

-- ---------------------------------------------------------------------------
-- 8. Conferência
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE depois ON COMMIT DROP AS
SELECT 'produtos'::text AS t, count(*) n FROM produtos
UNION ALL SELECT 'snapshot_itens', count(*) FROM auditoria_snapshot_itens
UNION ALL SELECT 'contagem_itens', count(*) FROM auditoria_contagem_itens
UNION ALL SELECT 'scans', count(*) FROM auditoria_scans
UNION ALL SELECT 'movimentacoes', count(*) FROM auditoria_movimentacoes
UNION ALL SELECT 'itens_resultado', count(*) FROM auditoria_itens_resultado
UNION ALL SELECT 'ia_analises', count(*) FROM auditoria_contagem_ia_analises
UNION ALL SELECT 'ajustes_quantidade', count(*) FROM auditoria_ajustes_quantidade
UNION ALL SELECT 'leitura_notas', count(*) FROM auditoria_leitura_notas;

SELECT a.t AS tabela, a.n AS antes, d.n AS depois,
       CASE WHEN a.t = 'produtos' OR a.n = d.n THEN 'ok' ELSE 'DIFERENTE' END AS situacao
  FROM antes a JOIN depois d USING (t) ORDER BY 1;

DO $$
DECLARE c bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM antes a JOIN depois d USING (t) WHERE a.t <> 'produtos' AND a.n <> d.n) THEN
    RAISE EXCEPTION 'CONFERENCIA: a contagem de alguma tabela das auditorias mudou';
  END IF;
  SELECT count(*) INTO c FROM (SELECT codigo_produto FROM produtos WHERE deleted_at IS NULL GROUP BY 1 HAVING count(*) > 1) x;
  IF c > 0 THEN RAISE EXCEPTION 'CONFERENCIA: % códigos ainda repetidos no catálogo', c; END IF;
  SELECT count(*) INTO c FROM (SELECT codigo_barras FROM produtos_codigos_barras WHERE ativo GROUP BY 1 HAVING count(*) > 1) x;
  IF c > 0 THEN RAISE EXCEPTION 'CONFERENCIA: % códigos de barras ainda repetidos', c; END IF;
  SELECT count(*) INTO c FROM auditoria_snapshot_itens s WHERE NOT EXISTS (SELECT 1 FROM produtos p WHERE p.id = s.produto_id);
  IF c > 0 THEN RAISE EXCEPTION 'CONFERENCIA: % itens de snapshot sem produto', c; END IF;
END $$;

SELECT count(*) AS produtos_no_catalogo FROM produtos WHERE deleted_at IS NULL;

\if :executar
  \echo '>>> GRAVANDO (COMMIT)'
  COMMIT;
\else
  \echo '>>> SIMULAÇÃO: nada foi gravado (ROLLBACK). Use -v executar=1 para gravar.'
  ROLLBACK;
\endif
