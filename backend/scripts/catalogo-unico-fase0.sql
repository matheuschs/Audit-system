-- FASE 0 do catálogo único: conferência SOMENTE LEITURA (nenhum INSERT/UPDATE/DELETE).
-- Rodar contra uma cópia ou a produção:  psql ... -f catalogo-unico-fase0.sql
\pset pager off
\timing off

\echo '== 1. Linhas de produtos'
select count(*) total,
       count(*) filter (where deleted_at is null) no_catalogo,
       count(*) filter (where deleted_at is not null) apagadas,
       count(*) filter (where deleted_at is null and not ativo) provisorias_inativas
from produtos;

\echo '== 2. Lojas com catalogo (menor / maior)'
select count(*) lojas_com_produtos, min(n) menor, max(n) maior
from (select loja_id, count(*) n from produtos where deleted_at is null group by 1) x;

\echo '== 3. Codigos de produto'
select count(distinct codigo_produto) codigos_distintos, count(*) linhas
from produtos where deleted_at is null;

\echo '== 4. Descricao divergente entre lojas (exata x normalizada)'
with g as (
  select codigo_produto,
         count(distinct descricao) exatas,
         count(distinct lower(regexp_replace(trim(descricao), '\s+', ' ', 'g'))) normalizadas,
         count(distinct loja_id) lojas
  from produtos where deleted_at is null group by 1)
select count(*) filter (where lojas > 1) codigos_em_varias_lojas,
       count(*) filter (where exatas > 1) divergem_exato,
       count(*) filter (where normalizadas > 1) divergem_de_verdade
from g;

\echo '== 5. Unidade e categoria divergentes'
with g as (
  select codigo_produto, count(distinct unidade_medida) un, count(distinct coalesce(categoria, '')) cat
  from produtos where deleted_at is null group by 1)
select count(*) filter (where un > 1) unidade_diverge, count(*) filter (where cat > 1) categoria_diverge from g;

\echo '== 6. Amostra de descricao divergente (as 10 SKUs em mais lojas)'
select codigo_produto, count(distinct loja_id) lojas, left(string_agg(distinct descricao, ' | '), 150) descricoes
from produtos where deleted_at is null
group by 1 having count(distinct lower(regexp_replace(trim(descricao), '\s+', ' ', 'g'))) > 1
order by lojas desc limit 10;

\echo '== 7. Codigo de barras ativo ligado a SKUs diferentes em lojas diferentes (CONFLITO)'
with b as (
  select c.codigo_barras, count(distinct p.codigo_produto) skus, count(distinct c.loja_id) lojas
  from produtos_codigos_barras c join produtos p on p.id = c.produto_id
  where c.ativo and p.deleted_at is null group by 1)
select count(*) codigos_barras_distintos,
       count(*) filter (where lojas > 1) em_varias_lojas,
       count(*) filter (where skus > 1) conflito_skus_diferentes
from b;

\echo '== 8. Amostra de conflito de codigo de barras'
select c.codigo_barras, count(distinct p.codigo_produto) skus,
       left(string_agg(distinct p.codigo_produto, ', '), 100) skus_ligadas
from produtos_codigos_barras c join produtos p on p.id = c.produto_id
where c.ativo and p.deleted_at is null
group by 1 having count(distinct p.codigo_produto) > 1
order by skus desc limit 10;

\echo '== 9. Lojas com prefixo de EAN e codigos de barras gerados por prefixo'
select count(*) filter (where cardinality(prefixos_ean) > 0) lojas_com_prefixo from lojas;
select l.codigo_loja, l.prefixos_ean from lojas l where cardinality(l.prefixos_ean) > 0 order by 1 limit 20;
select count(*) codigos_internos_ativos from produtos_codigos_barras where ativo and tipo = 'INTERNO';

\echo '== 10. Uso dos produtos pelas auditorias (linhas por tabela)'
select 'snapshot_itens' tabela, count(*) from auditoria_snapshot_itens
union all select 'contagem_itens', count(*) from auditoria_contagem_itens
union all select 'scans', count(*) from auditoria_scans where produto_id is not null
union all select 'movimentacoes', count(*) from auditoria_movimentacoes
union all select 'itens_resultado', count(*) from auditoria_itens_resultado
union all select 'ia_analises', count(*) from auditoria_contagem_ia_analises
union all select 'ajustes_quantidade', count(*) from auditoria_ajustes_quantidade
union all select 'leitura_notas', count(*) from auditoria_leitura_notas where produto_sugerido_id is not null
order by 2 desc;

\echo '== 11. Produtos apagados (soft delete) que ainda sao usados por auditorias'
select count(*) from produtos p
where p.deleted_at is not null
  and (exists (select 1 from auditoria_itens_resultado r where r.produto_id = p.id)
    or exists (select 1 from auditoria_snapshot_itens s where s.produto_id = p.id));

\echo '== 12. Mesmo produto duas vezes dentro de UMA auditoria (colisao na fusao)'
select count(*) from (
  select r.auditoria_id, p.codigo_produto
  from auditoria_itens_resultado r join produtos p on p.id = r.produto_id
  group by 1, 2 having count(*) > 1) x;
