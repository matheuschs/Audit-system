-- Menor privilégio no PostgreSQL — ROTEIRO, NÃO APLICADO.
--
-- Hoje a API conecta como POSTGRES_USER (superusuário). Uma falha de injeção SQL
-- ou de execução de código na API entregaria o banco inteiro, inclusive o poder
-- de desligar os triggers que tornam `audit_logs` e o histórico imutáveis.
--
-- Desenho: três papéis.
--   stocklens_migracao — dono do schema; roda `npm run migrate` (DDL). Só operadores usam.
--   stocklens_api      — o que a API usa. DML nas tabelas do sistema; nenhum DDL;
--                 sem o poder de desabilitar triggers (isso exige ser dono da tabela).
--   stocklens_mv       — sem login; só é dono da view materializada. No PostgreSQL 16,
--                 REFRESH MATERIALIZED VIEW exige ser dono, e a API faz esse refresh
--                 (`painelIndicadores.repository.js`). O stocklens_api é membro só deste papel.
--
-- O nome `stocklens_app` está tomado: é o DATABASE_USER padrão (`.env.example`), e no compose
-- o mesmo valor vira POSTGRES_USER, ou seja, o superusuário. Por isso o papel novo da
-- API se chama `stocklens_api`, e o script não pode criar um segundo `stocklens_app`.
--
-- Como aplicar (em janela, com backup — ver SECURITY.md):
--   1. pg_dump do banco.
--   2. Rodar este script como superusuário, trocando as senhas.
--   3. No servidor: DATABASE_USER/DATABASE_PASSWORD → stocklens_api (API);
--      um .env à parte com stocklens_migracao só para `npm run migrate`.
--   4. Rodar a suíte de integração apontando para o stocklens_api e conferir que passa
--      (o teardown dos testes desabilita triggers e PRECISA de dono — rode os testes
--      com o papel de migração, nunca com o stocklens_api).
--
-- ATENÇÃO: o entrypoint do container (`docker-entrypoint.sh`) aplica migrations e
-- seeds a cada subida com a MESMA credencial da API. Ao separar os papéis, ele passa a
-- usar a credencial de migração (variável própria) ou migration e seed saem do boot.
--
-- ATENÇÃO: o `docker-compose.yml` usa DATABASE_USER/DATABASE_PASSWORD para mais do que a
-- API. Trocar só o valor no .env também altera:
--   · POSTGRES_USER/POSTGRES_PASSWORD (vale ao inicializar um volume vazio);
--   · DATABASE_URL do backend (é a que o entrypoint usa nas migrations);
--   · `evolution-db-init` (CREATE DATABASE) e a conexão da Evolution ao banco `evolution`,
--     que o stocklens_api não alcança.
-- Esses usos precisam de variáveis próprias, mantendo o superusuário e a Evolution à parte.
--
-- Cobertura conferida em 05/11/2026 contra as migrations até 1700000047 (58 tabelas com
-- `pgmigrations`, 1 view, 1 view materializada, 12 funções próprias). As tabelas novas
-- (`auditoria_area_auditores`, `auditoria_pausas_pessoais`, `auditoria_ajustes_quantidade`,
-- `auditoria_leitura_notas`...) entram pelos laços e pelo GRANT ON ALL TABLES abaixo.

CREATE ROLE stocklens_migracao LOGIN PASSWORD 'TROQUE-ESTA-SENHA-1' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE stocklens_api      LOGIN PASSWORD 'TROQUE-ESTA-SENHA-2' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE stocklens_mv       NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;

-- Dono de tudo que já existe passa a ser o papel de migração. `pg_tables` não lista
-- views nem views materializadas, e migrations recriam views e funções: sem ser dono,
-- CREATE OR REPLACE e DROP falham. Funções de extensão ficam com a extensão.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO stocklens_migracao', t.tablename);
  END LOOP;
  FOR t IN SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER SEQUENCE public.%I OWNER TO stocklens_migracao', t.sequencename);
  END LOOP;
  FOR t IN SELECT viewname FROM pg_views WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER VIEW public.%I OWNER TO stocklens_migracao', t.viewname);
  END LOOP;
  FOR t IN
    SELECT p.oid::regprocedure AS assinatura
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND NOT EXISTS (
         SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e'
       )
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO stocklens_migracao', t.assinatura);
  END LOOP;
END $$;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO stocklens_api;
GRANT USAGE ON SCHEMA public TO stocklens_mv;
GRANT ALL   ON SCHEMA public TO stocklens_migracao;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO stocklens_api;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO stocklens_api;

-- View materializada: o refresh roda como o dono, que precisa ler as tabelas de origem.
-- stocklens_migracao também é membro porque as migrations a recriam (DROP + CREATE).
GRANT SELECT ON ALL TABLES IN SCHEMA public TO stocklens_mv;
ALTER MATERIALIZED VIEW public.mv_divergencias_confirmadas OWNER TO stocklens_mv;
GRANT stocklens_mv TO stocklens_api;
GRANT stocklens_mv TO stocklens_migracao;

-- Tabelas imutáveis: a API só insere e lê. (Os triggers já barram UPDATE/DELETE;
-- tirar o privilégio é a segunda trava.)
-- `auditoria_ajustes_quantidade` não tem trigger: cada edição é uma linha nova e o código
-- não altera nem apaga linha, então aqui o privilégio é a única trava do banco.
REVOKE UPDATE, DELETE, TRUNCATE
  ON audit_logs, auditoria_status_historico, auditoria_ajustes_quantidade
  FROM stocklens_api;

-- A trigger destas duas barra DELETE, mas as colunas não factuais ainda aceitam UPDATE.
REVOKE DELETE ON auditoria_scans, auditoria_contagem_ia_analises FROM stocklens_api;

-- O controle de migrations não é assunto da API.
REVOKE ALL ON pgmigrations FROM stocklens_api;
REVOKE ALL ON pgmigrations FROM stocklens_mv;

-- O que as próximas migrations criarem já nasce com o privilégio certo.
ALTER DEFAULT PRIVILEGES FOR ROLE stocklens_migracao IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO stocklens_api;
ALTER DEFAULT PRIVILEGES FOR ROLE stocklens_migracao IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO stocklens_api;
ALTER DEFAULT PRIVILEGES FOR ROLE stocklens_migracao IN SCHEMA public
  GRANT SELECT ON TABLES TO stocklens_mv;

-- Migration que recriar `mv_divergencias_confirmadas` precisa repetir o
-- ALTER MATERIALIZED VIEW ... OWNER TO stocklens_mv, senão o refresh da API volta a falhar.

-- Conferência: deve devolver 0 linhas de superusuário para a API.
-- SELECT rolname, rolsuper FROM pg_roles WHERE rolname IN ('stocklens_api', 'stocklens_migracao', 'stocklens_mv');
