/**
 * Motor centralizado de notificações.
 *
 * Generaliza o que a migration 1700000015 fez só para "auditoria pendente":
 * lá existia UMA tabela, `auditoria_notificacoes`, que misturava dois assuntos
 * diferentes na mesma linha — o AVISO (o que aconteceu, para quem) e a
 * TENTATIVA DE ENTREGA (por qual canal, deu certo?). Enquanto havia um canal
 * só e quatro gatilhos, isso bastava. Com três canais e ~30 eventos, misturar
 * os dois significaria uma linha de "notificação" por canal — o usuário veria
 * o mesmo aviso três vezes na central, e marcar um como lido não afetaria os
 * outros dois.
 *
 * Por isso a separação em duas tabelas:
 *   · `notificacoes`        — o aviso, UMA linha por destinatário. É a caixa
 *                             de entrada: título, resumo, prioridade, link,
 *                             status de leitura.
 *   · `notificacao_envios`  — a entrega, UMA linha por canal por aviso. É
 *                             também a fila (outbox): `status = 'PENDENTE'` é
 *                             o que o worker procura. Reenviar um e-mail que
 *                             falhou nunca cria um segundo aviso.
 *
 * `auditoria_notificacoes` continua existindo e NÃO é migrada aqui (ver
 * 1700000023) — o código apenas para de escrever nela.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    -- ---------------------------------------------------------------------
    -- Catálogo de tipos de evento
    -- ---------------------------------------------------------------------
    -- Espelho em banco do catálogo que vive em código
    -- (services/notificacao/catalogoEventos.js), mesma relação que
    -- 'permissoes' tem com CATALOGO_PERMISSOES: o arquivo é a verdade, a
    -- tabela existe para (a) servir de alvo de chave estrangeira e (b)
    -- alimentar a tela de preferências sem o front precisar conhecer o
    -- catálogo. Editar é deploy + seed, não tela de administrador.
    CREATE TABLE notificacao_tipos (
      codigo            VARCHAR(48) PRIMARY KEY,
      categoria         VARCHAR(12) NOT NULL,
      prioridade_padrao VARCHAR(12) NOT NULL,
      -- Evento obrigatório não pode ser desligado nas preferências do
      -- usuário. É o que impede alguém de silenciar, por conveniência, o
      -- aviso de uma auditoria reaberta ou de uma divergência crítica.
      obrigatorio       BOOLEAN     NOT NULL DEFAULT FALSE,
      descricao         TEXT        NOT NULL,
      ativo             BOOLEAN     NOT NULL DEFAULT TRUE,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),

      CONSTRAINT tipo_categoria_valida CHECK (categoria IN (
        'AUDITORIA', 'ESTOQUE', 'USUARIO', 'SISTEMA'
      )),
      CONSTRAINT tipo_prioridade_valida CHECK (prioridade_padrao IN (
        'INFORMATIVA', 'ATENCAO', 'IMPORTANTE', 'CRITICA'
      ))
    );

    -- ---------------------------------------------------------------------
    -- Caixa de entrada
    -- ---------------------------------------------------------------------
    CREATE TABLE notificacoes (
      id                      BIGSERIAL PRIMARY KEY,
      tipo_codigo             VARCHAR(48)  NOT NULL REFERENCES notificacao_tipos(codigo),

      -- Categoria e prioridade são COPIADAS do tipo no momento da emissão, em
      -- vez de lidas por join. Mesma disciplina de
      -- 'auditorias.parametros_congelados': mudar a prioridade de um evento no
      -- catálogo amanhã não pode reescrever o que já foi comunicado ontem.
      categoria               VARCHAR(12)  NOT NULL,
      prioridade              VARCHAR(12)  NOT NULL,

      destinatario_usuario_id BIGINT       NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      titulo                  VARCHAR(255) NOT NULL,
      resumo                  TEXT         NOT NULL,

      -- Para onde a notificação leva quando clicada. 'url' é rota do frontend,
      -- também congelada na emissão.
      entidade_tipo           VARCHAR(30)  NOT NULL,
      entidade_id             BIGINT,
      url                     VARCHAR(255),

      -- Redundante com entidade_tipo/entidade_id quando a entidade É uma
      -- auditoria, e é de propósito: sem esta coluna não há como apagar a massa
      -- de teste por auditoria (test/limpeza.js) nem listar as notificações de
      -- uma auditoria sem varrer a tabela inteira.
      auditoria_id            BIGINT       REFERENCES auditorias(id) ON DELETE CASCADE,

      -- Contexto do evento (números, nomes, percentuais) preservado para
      -- exibição e depuração — o que o template usou para se renderizar.
      dados_evento            JSONB,

      -- Idempotência: ver services/notificacao/chaveDedupe.js. Duas emissões
      -- do mesmo fato para o mesmo destinatário colidem aqui, e a segunda é
      -- descartada por ON CONFLICT DO NOTHING — sem SELECT prévio, sem corrida
      -- entre checar e inserir.
      chave_dedupe            VARCHAR(160) NOT NULL,

      lida                    BOOLEAN      NOT NULL DEFAULT FALSE,
      lida_em                 TIMESTAMPTZ,
      created_at              TIMESTAMPTZ  NOT NULL DEFAULT now(),

      CONSTRAINT notificacao_categoria_valida CHECK (categoria IN (
        'AUDITORIA', 'ESTOQUE', 'USUARIO', 'SISTEMA'
      )),
      CONSTRAINT notificacao_prioridade_valida CHECK (prioridade IN (
        'INFORMATIVA', 'ATENCAO', 'IMPORTANTE', 'CRITICA'
      )),
      CONSTRAINT notificacao_lida_com_data CHECK (
        (lida AND lida_em IS NOT NULL) OR (NOT lida AND lida_em IS NULL)
      ),
      CONSTRAINT notificacao_dedupe_unica UNIQUE (chave_dedupe)
    );

    -- O sino: "minhas não lidas, mais recentes primeiro". Também serve a
    -- listagem "todas" (o índice é usável ignorando a coluna do meio).
    CREATE INDEX notificacoes_caixa_idx
      ON notificacoes (destinatario_usuario_id, lida, created_at DESC);

    -- As abas por categoria (Auditorias / Estoque / Sistema).
    CREATE INDEX notificacoes_categoria_idx
      ON notificacoes (destinatario_usuario_id, categoria, created_at DESC);

    CREATE INDEX notificacoes_auditoria_idx
      ON notificacoes (auditoria_id) WHERE auditoria_id IS NOT NULL;

    -- ---------------------------------------------------------------------
    -- Entregas por canal (outbox)
    -- ---------------------------------------------------------------------
    CREATE TABLE notificacao_envios (
      id                   BIGSERIAL   PRIMARY KEY,
      notificacao_id       BIGINT      NOT NULL REFERENCES notificacoes(id) ON DELETE CASCADE,
      canal                VARCHAR(12) NOT NULL,

      -- E-mail ou telefone, copiados do usuário no momento da emissão: para
      -- onde a mensagem foi de fato enviada, mesmo que o cadastro mude depois.
      destinatario         VARCHAR(255),

      -- Conteúdo renderizado na emissão, não no envio. O worker roda minutos
      -- depois, quando a auditoria já pode ter mudado de status — reconsultar
      -- ali produziria uma mensagem que contradiz o aviso que a pessoa viu na
      -- central.
      assunto              VARCHAR(255),
      corpo                TEXT        NOT NULL,

      status               VARCHAR(12) NOT NULL DEFAULT 'PENDENTE',
      tentativas           SMALLINT    NOT NULL DEFAULT 0,
      max_tentativas       SMALLINT    NOT NULL DEFAULT 5,
      proxima_tentativa_em TIMESTAMPTZ,
      mensagem_erro        TEXT,

      -- Identificador da mensagem no provedor (quando ele devolve um), para
      -- rastrear do nosso lado até o painel dele.
      id_externo           VARCHAR(120),

      enviada_em           TIMESTAMPTZ,
      created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

      CONSTRAINT envio_canal_valido CHECK (canal IN (
        'CENTRAL', 'EMAIL', 'WHATSAPP', 'PUSH'
      )),
      -- DESCARTADA não é falha: é "não havia para onde mandar" (usuário sem
      -- telefone, sem e-mail, canal desligado para a loja). Fica registrado,
      -- auditável, e fora do ciclo de retry — ao contrário de FALHOU, que é o
      -- provedor tendo recusado depois de max_tentativas.
      CONSTRAINT envio_status_valido CHECK (status IN (
        'PENDENTE', 'ENVIANDO', 'ENVIADA', 'FALHOU', 'DESCARTADA'
      ))
    );

    CREATE INDEX notificacao_envios_notificacao_idx
      ON notificacao_envios (notificacao_id);

    -- A fila do worker, e só ela: índice parcial porque as linhas já entregues
    -- (a maioria absoluta, com o tempo) não interessam a quem procura trabalho.
    CREATE INDEX notificacao_envios_fila_idx
      ON notificacao_envios (canal, proxima_tentativa_em)
      WHERE status = 'PENDENTE';

    CREATE TRIGGER notificacao_envios_set_updated_at BEFORE UPDATE ON notificacao_envios
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    -- ---------------------------------------------------------------------
    -- Preferências do usuário
    -- ---------------------------------------------------------------------
    -- Duas tabelas, duas perguntas diferentes: "quero receber e-mail?" (chave
    -- geral) e "quero receber ESTE evento por e-mail?" (exceção). A resolução
    -- é em cascata — evento > canal > padrão ligado.
    --
    -- O canal CENTRAL não aparece em nenhuma das duas: a central sempre
    -- recebe. É o que garante que existe um lugar onde o histórico está
    -- completo, independentemente do que a pessoa desligou.
    CREATE TABLE notificacao_preferencias_canal (
      id         BIGSERIAL   PRIMARY KEY,
      usuario_id BIGINT      NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      canal      VARCHAR(12) NOT NULL,
      habilitado BOOLEAN     NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

      CONSTRAINT preferencia_canal_valido CHECK (canal IN ('EMAIL', 'WHATSAPP', 'PUSH')),
      CONSTRAINT preferencia_canal_unica UNIQUE (usuario_id, canal)
    );

    CREATE TRIGGER preferencias_canal_set_updated_at
      BEFORE UPDATE ON notificacao_preferencias_canal
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    CREATE TABLE notificacao_preferencias_evento (
      id          BIGSERIAL   PRIMARY KEY,
      usuario_id  BIGINT      NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      tipo_codigo VARCHAR(48) NOT NULL REFERENCES notificacao_tipos(codigo) ON DELETE CASCADE,
      canal       VARCHAR(12) NOT NULL,
      habilitado  BOOLEAN     NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

      CONSTRAINT preferencia_evento_canal_valido CHECK (canal IN ('EMAIL', 'WHATSAPP', 'PUSH')),
      CONSTRAINT preferencia_evento_unica UNIQUE (usuario_id, tipo_codigo, canal)
    );

    CREATE TRIGGER preferencias_evento_set_updated_at
      BEFORE UPDATE ON notificacao_preferencias_evento
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS notificacao_preferencias_evento;
    DROP TABLE IF EXISTS notificacao_preferencias_canal;
    DROP TABLE IF EXISTS notificacao_envios;
    DROP TABLE IF EXISTS notificacoes;
    DROP TABLE IF EXISTS notificacao_tipos;
  `);
}
