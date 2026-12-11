/**
 * Consulta da trilha de auditoria (tela "Auditoria do Sistema").
 *
 * A tabela da migration 1700000003 foi indexada para a pergunta "o que
 * aconteceu NESTA entidade / com ESTE usuário / nesta auditoria" — que é o
 * que a aplicação precisava até aqui. A tela de trilha faz a pergunta
 * oposta: "o que aconteceu na rede inteira ontem, por qualquer um, em
 * qualquer módulo". Sem índice para isso, cada página vira seq scan sobre
 * uma tabela que só cresce (RN da seção 42: a trilha nunca expira).
 *
 * Duas adições, nenhuma alteração no que já existe:
 *
 * 1. `created_at DESC` — o recorte de período da tela.
 *
 * 2. `busca`, coluna GERADA + índice GIN trigram. A alternativa seria
 *    `valores_novos::text ILIKE '%x%'` em tempo de consulta, que nenhum
 *    índice cobre. Os JSONB entram TRUNCADOS em 300 caracteres cada: o que
 *    identifica um registro (nome, código, e-mail) está sempre no começo do
 *    documento, e sem o corte o índice cresceria proporcional ao maior
 *    payload já gravado — um snapshot de importação envenenaria a tabela
 *    inteira.
 *
 * Coluna gerada é a única forma de derivar isto aqui: a trigger de
 * imutabilidade proíbe UPDATE, então não existe "preencher depois".
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.createExtension('pg_trgm', { ifNotExists: true });

  pgm.sql(`
    ALTER TABLE audit_logs
      ADD COLUMN busca TEXT GENERATED ALWAYS AS (
        lower(
          coalesce(usuario_nome, '')            || ' ' ||
          entidade                              || ' ' ||
          coalesce(entidade_id::text, '')       || ' ' ||
          acao                                  || ' ' ||
          left(coalesce(valores_anteriores::text, ''), 300) || ' ' ||
          left(coalesce(valores_novos::text, ''), 300)      || ' ' ||
          left(coalesce(contexto::text, ''), 300)
        )
      ) STORED;

    CREATE INDEX audit_logs_created_at_idx ON audit_logs (created_at DESC);
    CREATE INDEX audit_logs_busca_idx ON audit_logs USING gin (busca gin_trgm_ops);
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP INDEX IF EXISTS audit_logs_busca_idx;
    DROP INDEX IF EXISTS audit_logs_created_at_idx;
    ALTER TABLE audit_logs DROP COLUMN IF EXISTS busca;
  `);
  pgm.dropExtension('pg_trgm', { ifExists: true });
}
