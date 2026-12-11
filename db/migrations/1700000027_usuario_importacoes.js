/**
 * Importação em massa de USUÁRIOS (aba Usuários, perfil Administrador).
 *
 * Mesmo desenho de duas fases da importação de SKUs
 * (`1700000021_importacao_produtos.js`): validar guarda o arquivo e devolve
 * uma prévia, confirmar relê o arquivo dentro de uma transação e só então
 * grava. A diferença que justifica uma tabela própria em vez de reaproveitar
 * `produto_importacoes`:
 *
 *   · a confirmação aqui cria USUÁRIOS, não produtos — cada linha aprovada
 *     passa pelo mesmo `usuarioService` do cadastro individual (seção 3 do
 *     pedido: não existe um segundo caminho de criação);
 *   · perfil ADMIN sugerido exige confirmação explícita por linha
 *     (`privilegiados_confirmados` no corpo do commit) — isto não tem
 *     equivalente em produto e por isso não cabe na tabela genérica;
 *   · o resultado por linha (`resultado`) nunca guarda senha — a senha
 *     provisória de cada usuário criado só existe em memória de processo,
 *     entre o commit e o download do relatório de credenciais, e nunca é
 *     persistida (seção 50 do pedido: a planilha/tabela não transporta
 *     credencial).
 *
 * `status` cobre o ciclo completo, incluindo EXPIRADA: uma sessão de
 * importação parada em ANALISADA por mais de 24h vira lixo (arquivo
 * ocupando storage, ninguém mais vai confirmar aquele preview) e é limpa na
 * próxima vez que alguém envia uma nova planilha.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE usuario_importacoes (
      id            BIGSERIAL PRIMARY KEY,
      arquivo_nome  VARCHAR(255) NOT NULL,
      arquivo_path  TEXT         NOT NULL,
      arquivo_hash  CHAR(64)     NOT NULL,
      arquivo_bytes BIGINT       NOT NULL,
      formato       VARCHAR(10)  NOT NULL,
      status        VARCHAR(20)  NOT NULL DEFAULT 'ANALISADA',

      mapeamento JSONB,

      total_linhas INTEGER NOT NULL DEFAULT 0,
      criados      INTEGER NOT NULL DEFAULT 0,
      ignorados    INTEGER NOT NULL DEFAULT 0,
      falhas       INTEGER NOT NULL DEFAULT 0,

      -- Uma entrada por linha: {linha, nome, email, situacao, mensagem,
      -- usuario_id}. NUNCA senha — ver comentário do cabeçalho deste arquivo.
      resultado JSONB,

      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by  BIGINT REFERENCES usuarios(id),
      concluida_em TIMESTAMPTZ,
      expira_em   TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '24 hours'),

      CONSTRAINT usuario_importacao_formato_valido CHECK (formato IN ('CSV','XLSX')),
      CONSTRAINT usuario_importacao_status_valido CHECK (status IN (
        'ANALISANDO','ANALISADA','PROCESSANDO','CONCLUIDA',
        'CONCLUIDA_PARCIAL','FALHOU','EXPIRADA'
      ))
    );

    CREATE INDEX usuario_importacoes_recentes_idx
      ON usuario_importacoes (created_at DESC);
    CREATE INDEX usuario_importacoes_autor_idx
      ON usuario_importacoes (created_by, created_at DESC);
    -- Varredura de sessões vencidas ao receber um novo upload.
    CREATE INDEX usuario_importacoes_expiracao_idx
      ON usuario_importacoes (status, expira_em)
      WHERE status IN ('ANALISADA','ANALISANDO');
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS usuario_importacoes;
  `);
}
