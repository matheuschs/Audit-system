import {
  CATALOGO_PERMISSOES,
  DESCRICAO_PERFIS,
  PERMISSOES_POR_PERFIL,
} from '../../backend/src/config/constants.js';

/**
 * Perfis, permissões e o vínculo entre eles.
 *
 * Idempotente: roda em toda subida do ambiente. Permissão nova no catálogo é
 * criada; permissão removida do catálogo é desvinculada dos perfis de sistema.
 * O que um administrador tenha customizado em perfis NÃO-sistema é preservado.
 */
export const nome = 'perfis e permissões';

export async function executar(client, log) {
  // --- permissões ---------------------------------------------------------
  for (const [ordem, [codigo, modulo, descricao]] of CATALOGO_PERMISSOES.entries()) {
    await client.query(
      `INSERT INTO permissoes (codigo, modulo, descricao, ordem)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (codigo) DO UPDATE
         SET modulo = EXCLUDED.modulo,
             descricao = EXCLUDED.descricao,
             ordem = EXCLUDED.ordem`,
      [codigo, modulo, descricao, ordem],
    );
  }
  log(`${CATALOGO_PERMISSOES.length} permissões sincronizadas`);

  // --- perfis -------------------------------------------------------------
  for (const [codigo, [nomePerfil, descricao, ordem]] of Object.entries(DESCRICAO_PERFIS)) {
    await client.query(
      `INSERT INTO perfis (codigo, nome, descricao, sistema, ordem)
       VALUES ($1, $2, $3, TRUE, $4)
       ON CONFLICT (codigo) DO UPDATE
         SET nome = EXCLUDED.nome,
             descricao = EXCLUDED.descricao,
             ordem = EXCLUDED.ordem`,
      [codigo, nomePerfil, descricao, ordem],
    );
  }
  log(`${Object.keys(DESCRICAO_PERFIS).length} perfis sincronizados`);

  // --- vínculo perfil × permissão ----------------------------------------
  for (const [codigoPerfil, permissoes] of Object.entries(PERMISSOES_POR_PERFIL)) {
    await client.query(
      `INSERT INTO perfis_permissoes (perfil_id, permissao_id)
       SELECT p.id, pm.id
         FROM perfis p
         JOIN permissoes pm ON pm.codigo = ANY($2::text[])
        WHERE p.codigo = $1
       ON CONFLICT DO NOTHING`,
      [codigoPerfil, permissoes],
    );

    // Remove o que saiu do catálogo do perfil — mantém o seed como fonte
    // de verdade dos perfis de sistema.
    const { rowCount } = await client.query(
      `DELETE FROM perfis_permissoes pp
        USING perfis p, permissoes pm
        WHERE pp.perfil_id = p.id
          AND pp.permissao_id = pm.id
          AND p.codigo = $1
          AND p.sistema
          AND NOT (pm.codigo = ANY($2::text[]))`,
      [codigoPerfil, permissoes],
    );

    log(`${codigoPerfil}: ${permissoes.length} permissões${rowCount ? ` (${rowCount} removidas)` : ''}`);
  }
}
