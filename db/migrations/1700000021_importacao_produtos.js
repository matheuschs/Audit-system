/**
 * Importação em massa do CADASTRO de produtos (SKUs).
 *
 * Tabela separada de `auditoria_importacoes` de propósito: aquela importa o
 * SALDO de UMA auditoria (tem `auditoria_id NOT NULL`, vira snapshot, é prova
 * do estoque teórico auditado). Esta importa o CATÁLOGO, não pertence a
 * auditoria nenhuma e não produz snapshot. Reaproveitar a outra exigiria
 * afrouxar a FK que é justamente o que garante a rastreabilidade do saldo.
 *
 * Não há tabela de LINHAS aqui, ao contrário de `auditoria_importacao_linhas`.
 * O motivo é que a confirmação REPROCESSA o arquivo guardado, em vez de
 * confiar em linhas gravadas na validação: entre validar e confirmar, outro
 * usuário pode ter cadastrado o mesmo SKU pela tela, e uma prévia
 * materializada ficaria desatualizada em silêncio. Reler o arquivo dentro da
 * transação é a única forma de a decisão de gravar usar o estado real do
 * banco no instante do INSERT.
 *
 * O arquivo original fica no storage com hash SHA-256, como na importação de
 * saldo: num sistema de auditoria, "de onde veio este cadastro" precisa ter
 * resposta depois.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE produto_importacoes (
      id            BIGSERIAL PRIMARY KEY,
      arquivo_nome  VARCHAR(255) NOT NULL,
      arquivo_path  TEXT         NOT NULL,
      arquivo_hash  CHAR(64)     NOT NULL,
      arquivo_bytes BIGINT       NOT NULL,
      formato       VARCHAR(10)  NOT NULL,
      status        VARCHAR(20)  NOT NULL DEFAULT 'VALIDADA',

      total_linhas      INTEGER NOT NULL DEFAULT 0,
      linhas_novas      INTEGER NOT NULL DEFAULT 0,
      linhas_existentes INTEGER NOT NULL DEFAULT 0,
      linhas_erro       INTEGER NOT NULL DEFAULT 0,

      produtos_criados       INTEGER NOT NULL DEFAULT 0,
      codigos_barras_criados INTEGER NOT NULL DEFAULT 0,

      -- Contagem por código de problema ({SKU_VAZIO: 12, EAN_INVALIDO: 3}) e
      -- colunas do arquivo que o cadastro não reconhece. É o que a tela
      -- mostra como resumo sem precisar reprocessar o arquivo.
      resumo JSONB,

      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by BIGINT REFERENCES usuarios(id),
      aplicada_em TIMESTAMPTZ,
      aplicada_por BIGINT REFERENCES usuarios(id),

      CONSTRAINT produto_importacao_formato_valido CHECK (formato IN ('CSV','XLSX')),
      CONSTRAINT produto_importacao_status_valido
        CHECK (status IN ('VALIDADA','REJEITADA','APLICADA'))
    );

    -- A tela lista as importações mais recentes primeiro; o índice atende
    -- essa ordenação e o filtro por autor da mesma passada.
    CREATE INDEX produto_importacoes_recentes_idx
      ON produto_importacoes (created_at DESC);
    CREATE INDEX produto_importacoes_autor_idx
      ON produto_importacoes (created_by, created_at DESC);
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS produto_importacoes;
  `);
}
