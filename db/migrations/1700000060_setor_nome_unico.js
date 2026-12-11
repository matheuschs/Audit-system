/**
 * Nome do setor único (24/11/2026): rack, coluna e linha viram um campo só, o NOME DO SETOR,
 * livre e sem limite de tamanho.
 *
 * Os setores que já existem com linha ou rack ganham o nome completo, igual ao que a tela
 * mostrava ("Coluna 3 · Linha A", "Rack 2 · Coluna 3"), e `linha`/`rack` ficam vazios. Nome só
 * com número vira "Coluna N", como era exibido. A caixa não muda. Nada some da tela.
 * As colunas `linha` e `rack` continuam na tabela (a API ainda as aceita), mas nada novo as usa.
 */
export async function up(pgm) {
  pgm.sql(`
    UPDATE auditoria_areas
       SET nome = btrim(
             CASE WHEN rack IS NOT NULL THEN 'Rack ' || rack || ' · ' ELSE '' END
             || CASE WHEN nome ~ '^[0-9]+$' THEN 'Coluna ' || nome ELSE nome END
             || CASE WHEN COALESCE(btrim(linha), '') <> '' THEN ' · Linha ' || btrim(linha) ELSE '' END),
           linha = NULL,
           rack = NULL
     WHERE NOT padrao AND tipo = 'SETOR';
  `);
}

// Sem volta: o nome completo não se separa de novo em rack, coluna e linha.
export async function down() {}
