/**
 * Importação em massa de LOJAS (aba Lojas, perfil Administrador).
 *
 * Mesmo desenho de duas fases já usado em `usuario_importacoes`
 * (`1700000027_usuario_importacoes.js`) e `produto_importacoes`
 * (`1700000021_importacao_produtos.js`): analisar guarda o arquivo e devolve
 * uma prévia, confirmar relê o arquivo dentro do fluxo de commit e só então
 * grava. Nenhuma tabela de linhas separada — a confirmação relê o arquivo do
 * disco (mesmo raciocínio das duas tabelas-irmãs: a prévia envelhece entre as
 * duas fases, e o que decide é o estado do banco no instante do INSERT).
 *
 * Diferenças que justificam uma tabela própria em vez de reaproveitar
 * `usuario_importacoes` ou `produto_importacoes`:
 *
 *   · a confirmação aqui cria LOJAS, reaproveitando `lojaService.criar` linha
 *     a linha — mesmo não-duplicar-validação de `usuario_importacaoService`
 *     com `usuarioService.criarNaTransacao`, mas para o cadastro de lojas;
 *   · não existe conceito de credencial/senha (loja não loga): `resultado`
 *     nunca precisa do cuidado de "nunca persistir senha" que justifica um
 *     comentário extra em `usuario_importacoes` — mas a MESMA forma de
 *     `resultado` (uma entrada por linha) é reaproveitada para consistência
 *     entre as três telas de importação;
 *   · resolve Regional e Marca por texto livre via `casarUnico` (mesmo
 *     algoritmo do service de usuários, extraído para
 *     `services/importacao/casarTextoLivre.js`), nunca por adivinhação.
 *
 * `status` cobre o ciclo completo, incluindo EXPIRADA: uma sessão de
 * importação parada em ANALISADA por mais de 24h vira lixo (arquivo ocupando
 * storage, ninguém mais vai confirmar aquele preview) e é limpa na próxima
 * vez que alguém envia uma nova planilha.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE TABLE loja_importacoes (
      id            BIGSERIAL PRIMARY KEY,
      arquivo_nome  VARCHAR(255) NOT NULL,
      arquivo_path  TEXT         NOT NULL,
      arquivo_hash  CHAR(64)     NOT NULL,
      arquivo_bytes BIGINT       NOT NULL,
      formato       VARCHAR(10)  NOT NULL,
      status        VARCHAR(20)  NOT NULL DEFAULT 'ANALISANDO',

      mapeamento JSONB,

      total_linhas INTEGER NOT NULL DEFAULT 0,
      criados      INTEGER NOT NULL DEFAULT 0,
      ignorados    INTEGER NOT NULL DEFAULT 0,
      falhas       INTEGER NOT NULL DEFAULT 0,

      -- Uma entrada por linha: {linha, codigo_loja, nome_loja, situacao,
      -- mensagem, loja_id}.
      resultado JSONB,

      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by  BIGINT REFERENCES usuarios(id),
      concluida_em TIMESTAMPTZ,
      expira_em   TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '24 hours'),

      CONSTRAINT loja_importacao_formato_valido CHECK (formato IN ('CSV','XLSX')),
      CONSTRAINT loja_importacao_status_valido CHECK (status IN (
        'ANALISANDO','ANALISADA','PROCESSANDO','CONCLUIDA',
        'CONCLUIDA_PARCIAL','FALHOU','EXPIRADA'
      ))
    );

    CREATE INDEX loja_importacoes_recentes_idx
      ON loja_importacoes (created_at DESC);
    CREATE INDEX loja_importacoes_autor_idx
      ON loja_importacoes (created_by, created_at DESC);
    -- Varredura de sessões vencidas ao receber um novo upload.
    CREATE INDEX loja_importacoes_expiracao_idx
      ON loja_importacoes (status, expira_em)
      WHERE status IN ('ANALISADA','ANALISANDO');
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS loja_importacoes;
  `);
}
