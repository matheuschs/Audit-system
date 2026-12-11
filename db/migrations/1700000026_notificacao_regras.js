/**
 * Regras administrativas de envio: "evento → quem recebe → por qual canal".
 *
 * Até aqui essa decisão morava só em código: `destinatarios` no catálogo
 * (`services/notificacao/catalogo/*.js`) decidia QUEM, e
 * `CANAIS_POR_PRIORIDADE` decidia POR ONDE. Isso nunca foi de fato
 * configurável pela aba de Notificações — só o opt-out pessoal de cada
 * usuário existia numa tela. Esta migration cria a tabela que passa a ser a
 * fonte de verdade administrativa, sem descartar nada: o catálogo continua
 * fornecendo o padrão inicial (ver seed 06), e `notificacao_preferencias_*`
 * continua existindo, congelada, para não perder histórico.
 *
 * Desenho:
 *   · `notificacao_regras`   — uma linha por (evento, alvo). Cada linha tem
 *                              três booleanos, um por canal externo. CENTRAL
 *                              nunca aparece aqui — continua incondicional,
 *                              como sempre foi.
 *   · `notificacao_tipos`    — ganha `grupo`/`nome`/`descricao_disparo` (o
 *                              vocabulário amigável da tela nova) e
 *                              `regras_inicializadas_em` (controla o backfill
 *                              do seed 06, que só roda uma vez por evento).
 *   · `notificacoes`         — ganha `evento_id`, o identificador da
 *                              ocorrência (uma emissão = um evento_id, N
 *                              destinatários compartilham o mesmo valor).
 *   · `notificacao_envios`   — ganha `motivo_codigo` (por que um canal não
 *                              foi enviado) e a UNIQUE que expressa
 *                              idempotência por evento+destinatário+canal
 *                              (já garantida hoje por `chave_dedupe` +
 *                              "uma linha de envio por canal por notificação"
 *                              — esta constraint deixa isso explícito no
 *                              schema, não é comportamento novo).
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    -- -----------------------------------------------------------------------
    -- notificacao_tipos: vocabulário amigável + controle do backfill
    -- -----------------------------------------------------------------------
    ALTER TABLE notificacao_tipos
      ADD COLUMN grupo TEXT,
      ADD COLUMN nome VARCHAR(120),
      ADD COLUMN descricao_disparo TEXT,
      ADD COLUMN regras_inicializadas_em TIMESTAMPTZ;

    -- -----------------------------------------------------------------------
    -- notificacao_regras: a fonte de verdade administrativa
    -- -----------------------------------------------------------------------
    CREATE TABLE notificacao_regras (
      id           BIGSERIAL   PRIMARY KEY,
      tipo_codigo  VARCHAR(48) NOT NULL REFERENCES notificacao_tipos(codigo),

      -- PERFIL: alvo_valor é um código de PERFIS (ADMIN, GESTOR_AUDITORIA...).
      -- USUARIO: alvo_valor é o id do usuário, como texto.
      -- PARTICIPANTE: alvo_valor é um papel de auditoria_participantes
      --   (GESTOR, AUDITOR, RESPONSAVEL_LOJA, OBSERVADOR).
      -- RELACAO: alvo_valor é a chave da relação declarada pelo próprio
      --   evento no catálogo (ex.: 'autorId', 'participanteUsuarioId') — o
      --   mesmo mecanismo de ORIGEM.USUARIO_DO_CONTEXTO que já existia, agora
      --   configurável em vez de fixo.
      alvo_tipo    VARCHAR(16) NOT NULL,
      alvo_valor   VARCHAR(64) NOT NULL,

      canal_push     BOOLEAN NOT NULL DEFAULT FALSE,
      canal_email    BOOLEAN NOT NULL DEFAULT FALSE,
      canal_whatsapp BOOLEAN NOT NULL DEFAULT FALSE,

      ativo        BOOLEAN     NOT NULL DEFAULT TRUE,
      created_by   BIGINT      REFERENCES usuarios(id),
      updated_by   BIGINT      REFERENCES usuarios(id),
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

      CONSTRAINT notificacao_regra_alvo_tipo_valido CHECK (alvo_tipo IN (
        'PERFIL', 'USUARIO', 'PARTICIPANTE', 'RELACAO'
      )),
      -- Ao menos um canal ligado: uma regra com os três desligados não tem
      -- efeito nenhum e só confundiria quem lê a tela mais tarde.
      CONSTRAINT notificacao_regra_algum_canal CHECK (
        canal_push OR canal_email OR canal_whatsapp
      ),
      CONSTRAINT notificacao_regra_unica UNIQUE (tipo_codigo, alvo_tipo, alvo_valor)
    );

    CREATE INDEX notificacao_regras_tipo_idx
      ON notificacao_regras (tipo_codigo) WHERE ativo;

    CREATE TRIGGER notificacao_regras_set_updated_at BEFORE UPDATE ON notificacao_regras
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- -----------------------------------------------------------------------
    -- notificacoes: identificador da ocorrência do evento
    -- -----------------------------------------------------------------------
    -- Uma emissão de eventoService.emitir() gera N linhas em notificacoes
    -- (uma por destinatário) que compartilham o mesmo evento_id. É o que
    -- permite provar, no item 29 do pedido, que FINALIZADA -> REABERTA ->
    -- FINALIZADA produz três ocorrências distintas e rastreáveis
    -- separadamente, mesmo que os destinatários se repitam.
    ALTER TABLE notificacoes ADD COLUMN evento_id UUID;
    CREATE INDEX notificacoes_evento_idx ON notificacoes (evento_id);

    -- -----------------------------------------------------------------------
    -- notificacao_envios: motivo do não-envio + idempotência explícita
    -- -----------------------------------------------------------------------
    ALTER TABLE notificacao_envios ADD COLUMN motivo_codigo VARCHAR(24);
    ALTER TABLE notificacao_envios ADD CONSTRAINT envio_motivo_valido CHECK (
      motivo_codigo IS NULL OR motivo_codigo IN (
        'SEM_CONTATO', 'TELEFONE_INVALIDO', 'CANAL_DESLIGADO', 'ERRO_PERMANENTE'
      )
    );

    -- Idempotência por evento+destinatário+canal, explícita no schema: uma
    -- notificação (já uma por evento+destinatário, via chave_dedupe) não pode
    -- gerar duas linhas de envio para o mesmo canal.
    ALTER TABLE notificacao_envios
      ADD CONSTRAINT notificacao_envio_unico UNIQUE (notificacao_id, canal);
  `);
}

export async function down(pgm) {
  pgm.sql(`
    ALTER TABLE notificacao_envios DROP CONSTRAINT IF EXISTS notificacao_envio_unico;
    ALTER TABLE notificacao_envios DROP CONSTRAINT IF EXISTS envio_motivo_valido;
    ALTER TABLE notificacao_envios DROP COLUMN IF EXISTS motivo_codigo;

    DROP INDEX IF EXISTS notificacoes_evento_idx;
    ALTER TABLE notificacoes DROP COLUMN IF EXISTS evento_id;

    DROP TABLE IF EXISTS notificacao_regras;

    ALTER TABLE notificacao_tipos
      DROP COLUMN IF EXISTS grupo,
      DROP COLUMN IF EXISTS nome,
      DROP COLUMN IF EXISTS descricao_disparo,
      DROP COLUMN IF EXISTS regras_inicializadas_em;
  `);
}
