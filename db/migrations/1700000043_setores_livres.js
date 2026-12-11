/**
 * Setores livres: o Auditor cria o setor na hora de bipar (decisão do
 * usuário em 03/11/2026).
 *
 * A equipe de inventário relatou que definir todos os setores — e quem conta
 * cada um — no cadastro dá trabalho e trava o início da auditoria. No modelo
 * novo o Gestor pode pré-cadastrar setores se quiser, ou nenhum, e o Auditor
 * acrescenta os que faltarem durante a contagem, na frente da gôndola.
 *
 * ## Por que uma bandeira de AFROUXAMENTO, e não um terceiro modelo
 *
 * `setores_atribuidos` (RN-46) continua TRUE nas auditorias novas. Esta
 * coluna não cria um modelo paralelo: ela relaxa quatro regras daquele, e
 * só elas —
 *
 *   1. a leitura não exige atribuição prévia (some o 403 SETOR_NAO_ATRIBUIDO);
 *   2. o auditor enxerga todos os setores, não só os seus;
 *   3. iniciar a auditoria não exige auditor em cada setor;
 *   4. criar setor passa a ser permitido DURANTE a contagem, pelo Auditor.
 *
 * Tudo o mais — o fechamento por partes, a troca de auditor, o roteamento da
 * recontagem por setor, as telas — segue lendo `setores_atribuidos` e
 * funciona sem alteração. Um terceiro modelo obrigaria a revisar as ~40
 * ramificações que hoje perguntam por aquela bandeira, cada uma uma chance
 * de regressão silenciosa.
 *
 * A "parte" do auditor em `auditoria_area_auditores` deixa de nascer no
 * planejamento e passa a nascer no primeiro contato com o setor. Ela continua
 * sendo o registro de QUEM contou e a base do fechamento, então nenhuma regra
 * de fechamento muda. `auditoria_areas.created_by`, que já existia, passa a
 * valer como o dono do setor: quem o criou no corredor.
 *
 * As auditorias já em andamento ficam com a bandeira FALSE e terminam na
 * regra em que começaram — mesma precaução da migration 041.
 */

export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    ALTER TABLE auditorias
      ADD COLUMN IF NOT EXISTS setores_livres BOOLEAN NOT NULL DEFAULT FALSE;

    -- Sugestão de setores por loja: os nomes já usados nas auditorias
    -- anteriores daquela loja. Sem tabela de catálogo — o histórico É o
    -- catálogo, então ele nunca fica desatualizado e não exige curadoria.
    -- O índice serve a esse agrupamento por nome.
    CREATE INDEX IF NOT EXISTS areas_nome_idx
      ON auditoria_areas (auditoria_id, nome) WHERE NOT padrao;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP INDEX IF EXISTS areas_nome_idx;
    ALTER TABLE auditorias DROP COLUMN IF EXISTS setores_livres;
  `);
}
