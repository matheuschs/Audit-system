/**
 * Jornada do auditor — armazenamento DERIVADO (Fase 9, seções 5 a 12).
 *
 * A pergunta que este módulo responde é "quanto tempo o auditor trabalhou de
 * verdade nesta auditoria, e em quê". A tentação natural seria criar uma
 * tabela de eventos de atividade e passar a escrever nela a cada ação. Não é
 * o que este arquivo faz, e a razão é a mais importante do módulo inteiro:
 *
 *   O sistema JÁ TEM três fluxos append-only que registram a jornada.
 *
 *   · `auditoria_scans`  — a ação atômica do auditor (bipar um produto), com
 *     relógio do dispositivo (`lido_em`) E do servidor (`registrado_em`),
 *     idempotente por `client_uuid`, indexado por `(usuario_id, registrado_em)`.
 *   · `audit_logs`       — os eventos semânticos (~40 pontos de escrita),
 *     imutável por trigger, incluindo pausa/retomada da contagem com o
 *     status antes e depois.
 *   · `auditoria_status_historico` — as transições de macro-etapa da
 *     auditoria, também imutável por trigger.
 *
 * Um quarto fluxo escreveria os mesmos fatos uma terceira vez, criaria um
 * lugar a mais onde a verdade pode divergir, e teria que ser mantido em
 * sincronia com os outros três para sempre. Pior: seria a única fonte SEM
 * lastro nos dados históricos que já existem — as auditorias de agosto não
 * emitiriam nada, e o módulo nasceria mostrando "sem dados" para tudo que
 * aconteceu antes dele.
 *
 * Então a jornada é DERIVADA da união desses três fluxos, e o que se
 * armazena aqui é o resultado do cálculo — um cache, não uma fonte.
 *
 * Consequências que as colunas abaixo carregam:
 *
 *   · `versao_calculo` e `janela_inatividade_seg` gravam SOB QUE REGRA cada
 *     linha foi produzida. Sem isso, mudar a janela de inatividade de 10 para
 *     15 minutos transformaria silenciosamente o histórico inteiro em números
 *     que ninguém consegue explicar. Com isso, dá para recalcular o que ficou
 *     para trás e saber o que ainda não foi.
 *   · `calculado_em` diz quando. Uma linha velha é recalculável; uma linha
 *     sem procedência não é.
 *   · O gatilho `jornada_sessao_derivada` recusa qualquer UPDATE que não
 *     venha do recálculo (seção 41/42): não existe caminho — nem por rota
 *     HTTP, nem por SQL de aplicação — em que alguém escreva `segundos_ativo`
 *     à mão. O valor ou sai dos eventos, ou não existe.
 *
 * As duas últimas tabelas (metas e feedback) são o oposto: NÃO são derivadas,
 * são dados que nenhum evento produz. É por isso que existem — as seções 24 e
 * 26 pedem coisas que o sistema hoje não tem de onde inferir.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    -- ================================================================
    -- Sessão de jornada: uma linha por (auditoria, auditor)
    -- ================================================================
    --
    -- O par é único de propósito. Uma auditoria com três auditores rende
    -- três linhas, cada uma com o tempo daquela pessoa — somar as três NÃO
    -- dá o tempo de parede da auditoria (eles trabalham em paralelo), e é
    -- exatamente essa distinção que a seção 29 precisa para não inflar o
    -- indicador da equipe.
    CREATE TABLE auditoria_jornada_sessoes (
      id                      BIGSERIAL PRIMARY KEY,
      auditoria_id            BIGINT      NOT NULL REFERENCES auditorias(id) ON DELETE CASCADE,
      usuario_id              BIGINT      NOT NULL REFERENCES usuarios(id),

      -- Janela real observada nos eventos. NÃO é iniciada_em/finalizada_em da
      -- auditoria: o auditor pode ter entrado depois e saído antes.
      primeiro_evento_em      TIMESTAMPTZ NOT NULL,
      ultimo_evento_em        TIMESTAMPTZ NOT NULL,

      -- total = ativo + inativo + pausa, sempre. O CHECK abaixo garante.
      segundos_total          INTEGER     NOT NULL DEFAULT 0,
      segundos_ativo          INTEGER     NOT NULL DEFAULT 0,
      segundos_inativo        INTEGER     NOT NULL DEFAULT 0,
      segundos_pausa          INTEGER     NOT NULL DEFAULT 0,

      -- Volume de trabalho, para produtividade (seção 15). \`produtos_distintos\`
      -- é diferente de \`scans\`: rebipar o mesmo SKU é trabalho, mas não é um
      -- item a mais avaliado.
      eventos                 INTEGER     NOT NULL DEFAULT 0,
      scans                   INTEGER     NOT NULL DEFAULT 0,
      produtos_distintos      INTEGER     NOT NULL DEFAULT 0,
      areas                   INTEGER     NOT NULL DEFAULT 0,

      -- Quantos eventos foram descartados por relógio implausível (seção 37).
      -- Fica visível na tela: um coletor com data errada não some, aparece.
      eventos_descartados     INTEGER     NOT NULL DEFAULT 0,

      -- Procedência do cálculo.
      janela_inatividade_seg  INTEGER     NOT NULL,
      versao_calculo          SMALLINT    NOT NULL,
      calculado_em            TIMESTAMPTZ NOT NULL DEFAULT now(),

      CONSTRAINT jornada_sessao_unica UNIQUE (auditoria_id, usuario_id),
      CONSTRAINT jornada_periodo_coerente CHECK (ultimo_evento_em >= primeiro_evento_em),
      CONSTRAINT jornada_segundos_nao_negativos CHECK (
        segundos_total >= 0 AND segundos_ativo >= 0
        AND segundos_inativo >= 0 AND segundos_pausa >= 0
      ),
      CONSTRAINT jornada_soma_fecha CHECK (
        segundos_total = segundos_ativo + segundos_inativo + segundos_pausa
      )
    );

    -- A consulta de "Meu Desempenho": as sessões de UM auditor num período,
    -- da mais recente para a mais antiga. Cobre também o corte por período do
    -- dashboard do gestor depois de filtrar por auditor.
    CREATE INDEX jornada_usuario_periodo_idx
      ON auditoria_jornada_sessoes (usuario_id, primeiro_evento_em DESC);

    -- A consulta da tela da auditoria: todos os auditores de UMA auditoria.
    CREATE INDEX jornada_auditoria_idx
      ON auditoria_jornada_sessoes (auditoria_id);

    -- Quem ficou para trás quando a regra mudou. Parcial porque a resposta
    -- normal é "nenhuma linha", e um índice parcial nesse caso é quase de
    -- graça — cresce só enquanto existe pendência.
    CREATE INDEX jornada_versao_defasada_idx
      ON auditoria_jornada_sessoes (versao_calculo, calculado_em);


    -- ================================================================
    -- Tempo por etapa (seção 8)
    -- ================================================================
    --
    -- "Etapa" aqui tem dois significados no sistema real, e a coluna \`escopo\`
    -- separa os dois em vez de fingir que são um só:
    --
    --   FASE — as macro-etapas do ciclo de vida da auditoria (preparação,
    --          contagem, análise, encerramento), que saem dos carimbos em
    --          \`auditorias\` e de \`auditoria_status_historico\`.
    --   AREA — as áreas físicas da loja (\`auditoria_areas\`), quando a
    --          auditoria usa áreas. Muitas não usam: \`usa_areas\` é false por
    --          padrão, e nesse caso simplesmente não haverá linhas AREA.
    --
    -- Misturar os dois numa lista só produziria um gráfico onde "Contagem" e
    -- "Corredor 3" aparecem lado a lado como se fossem comparáveis.
    CREATE TABLE auditoria_jornada_etapas (
      id                 BIGSERIAL PRIMARY KEY,
      sessao_id          BIGINT      NOT NULL
                           REFERENCES auditoria_jornada_sessoes(id) ON DELETE CASCADE,
      escopo             VARCHAR(10) NOT NULL,
      -- Chave da etapa: o código da fase, ou o id da área como texto.
      chave              VARCHAR(60) NOT NULL,
      rotulo             VARCHAR(120) NOT NULL,
      ordem              SMALLINT    NOT NULL DEFAULT 0,

      iniciada_em        TIMESTAMPTZ NOT NULL,
      concluida_em       TIMESTAMPTZ,

      segundos_total     INTEGER     NOT NULL DEFAULT 0,
      segundos_ativo     INTEGER     NOT NULL DEFAULT 0,
      eventos            INTEGER     NOT NULL DEFAULT 0,
      produtos_distintos INTEGER     NOT NULL DEFAULT 0,

      CONSTRAINT jornada_etapa_unica UNIQUE (sessao_id, escopo, chave),
      CONSTRAINT jornada_etapa_escopo_valido CHECK (escopo IN ('FASE', 'AREA')),
      CONSTRAINT jornada_etapa_periodo_coerente CHECK (
        concluida_em IS NULL OR concluida_em >= iniciada_em
      ),
      CONSTRAINT jornada_etapa_ativo_cabe CHECK (segundos_ativo <= segundos_total)
    );

    CREATE INDEX jornada_etapa_sessao_idx
      ON auditoria_jornada_etapas (sessao_id, escopo, ordem);


    -- ================================================================
    -- Integridade: a sessão é derivada, e o banco sabe disso
    -- ================================================================
    --
    -- Seção 41/42: "não permitir que um usuário simplesmente altere
    -- active_seconds sem rastreabilidade". A defesa forte não é validar no
    -- controller — é não existir caminho.
    --
    -- O recálculo declara-se com \`SET LOCAL app.jornada_recalculo = 'on'\`
    -- dentro da sua transação. Qualquer outro UPDATE é recusado, venha de
    -- onde vier: rota nova distraída, script de manutenção, psql na mão.
    -- DELETE segue livre — apagar um cache é sempre seguro, ele se refaz.
    CREATE FUNCTION jornada_somente_recalculo() RETURNS TRIGGER AS $$
    BEGIN
      IF current_setting('app.jornada_recalculo', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION
          'auditoria_jornada_sessoes e derivada dos eventos: use o recalculo, nao UPDATE direto'
          USING ERRCODE = 'raise_exception';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER jornada_sessao_derivada
      BEFORE UPDATE ON auditoria_jornada_sessoes
      FOR EACH ROW EXECUTE FUNCTION jornada_somente_recalculo();


    -- ================================================================
    -- Metas do auditor (seção 24)
    -- ================================================================
    --
    -- Não derivável: é uma decisão de gestão, não um fato observado.
    --
    -- Fica em tabela própria e não em \`configuracoes\` porque a escala de
    -- escopo de lá é GLOBAL > REGIONAL > LOJA > AUDITORIA — não existe
    -- "escopo usuário", e enfiar um seria distorcer a resolução em cascata
    -- que toda a parametrização do sistema usa. Uma meta é por pessoa, por
    -- métrica e por janela de tempo; é uma forma diferente.
    --
    -- \`vigencia_fim\` nulo = meta corrente. Metas velhas não são apagadas:
    -- a seção 20 compara desempenho contra a meta que valia NAQUELE mês, e
    -- reescrever a meta destruiria a comparação retroativa.
    CREATE TABLE auditor_metas (
      id            BIGSERIAL PRIMARY KEY,
      usuario_id    BIGINT      NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      metrica       VARCHAR(40) NOT NULL,
      alvo          NUMERIC(12,2) NOT NULL,
      periodo       VARCHAR(10) NOT NULL DEFAULT 'MENSAL',
      vigencia_inicio DATE      NOT NULL,
      vigencia_fim    DATE,
      observacao    TEXT,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_by    BIGINT      REFERENCES usuarios(id),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_by    BIGINT      REFERENCES usuarios(id),

      CONSTRAINT meta_periodo_valido CHECK (periodo IN ('MENSAL', 'TRIMESTRAL', 'ANUAL')),
      CONSTRAINT meta_vigencia_coerente CHECK (
        vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio
      ),
      CONSTRAINT meta_alvo_positivo CHECK (alvo >= 0)
    );

    -- Uma meta corrente por (auditor, métrica, período). Parcial em
    -- vigencia_fim IS NULL: o histórico encerrado pode ter quantas quiser.
    CREATE UNIQUE INDEX meta_corrente_unica
      ON auditor_metas (usuario_id, metrica, periodo)
      WHERE vigencia_fim IS NULL;

    CREATE INDEX meta_usuario_idx ON auditor_metas (usuario_id, vigencia_inicio DESC);


    -- ================================================================
    -- Feedback do gestor (seção 26)
    -- ================================================================
    --
    -- Também não derivável. O que mais se aproxima disso hoje é o \`parecer\`
    -- de \`auditoria_justificativas\` — mas aquilo é a avaliação de UMA
    -- justificativa, não do trabalho do auditor.
    --
    -- \`auditoria_id\` é opcional: existe feedback sobre uma auditoria
    -- específica e existe feedback sobre o período. O texto é imutável depois
    -- de escrito (só o próprio autor pode remover) para que o auditor não
    -- veja um feedback mudar de teor depois de lido.
    CREATE TABLE auditor_feedbacks (
      id           BIGSERIAL PRIMARY KEY,
      auditor_id   BIGINT      NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      gestor_id    BIGINT      NOT NULL REFERENCES usuarios(id),
      auditoria_id BIGINT      REFERENCES auditorias(id) ON DELETE SET NULL,
      tipo         VARCHAR(20) NOT NULL,
      conteudo     TEXT        NOT NULL,
      lido_em      TIMESTAMPTZ,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at   TIMESTAMPTZ,
      deleted_by   BIGINT      REFERENCES usuarios(id),

      CONSTRAINT feedback_tipo_valido CHECK (
        tipo IN ('QUALIDADE', 'PRODUTIVIDADE', 'PRAZO', 'RECONHECIMENTO', 'GERAL')
      ),
      CONSTRAINT feedback_conteudo_minimo CHECK (length(btrim(conteudo)) >= 10),
      -- Ninguém dá feedback a si mesmo: seria ruído no indicador do gestor.
      CONSTRAINT feedback_autor_diferente CHECK (gestor_id <> auditor_id)
    );

    -- A leitura do auditor: os feedbacks dele, mais novos primeiro, sem os
    -- removidos. Parcial porque a exclusão é rara e a consulta nunca quer os
    -- excluídos.
    CREATE INDEX feedback_auditor_idx
      ON auditor_feedbacks (auditor_id, created_at DESC)
      WHERE deleted_at IS NULL;

    CREATE INDEX feedback_auditoria_idx
      ON auditor_feedbacks (auditoria_id)
      WHERE auditoria_id IS NOT NULL AND deleted_at IS NULL;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS auditor_feedbacks;
    DROP TABLE IF EXISTS auditor_metas;
    DROP TABLE IF EXISTS auditoria_jornada_etapas;
    DROP TABLE IF EXISTS auditoria_jornada_sessoes;
    DROP FUNCTION IF EXISTS jornada_somente_recalculo();
  `);
}
