import { hashSenha } from '../../backend/src/utils/hash.js';
import { PERFIS } from '../../backend/src/config/constants.js';

/**
 * Administrador inicial.
 *
 * Criado apenas se ainda não existir NENHUM administrador ativo. Rodar o seed
 * de novo em um ambiente em uso não recria nem redefine a senha de ninguém.
 */
export const nome = 'usuário administrador inicial';

export async function executar(client, log) {
  const { rows: existentes } = await client.query(
    `SELECT count(*)::int AS total
       FROM usuarios_perfis up
       JOIN perfis p   ON p.id = up.perfil_id AND p.codigo = $1
       JOIN usuarios u ON u.id = up.usuario_id
      WHERE u.ativo AND u.deleted_at IS NULL`,
    [PERFIS.ADMIN],
  );

  if (existentes[0].total > 0) {
    log(`já existe administrador ativo (${existentes[0].total}); nada a fazer`);
    return;
  }

  const email = process.env.SEED_ADMIN_EMAIL;
  const senha = process.env.SEED_ADMIN_PASSWORD;

  if (!email || !senha) {
    throw new Error(
      'Nenhum administrador cadastrado e SEED_ADMIN_EMAIL/SEED_ADMIN_PASSWORD não foram definidos no .env.',
    );
  }
  if (senha.length < 10) {
    throw new Error('SEED_ADMIN_PASSWORD precisa ter ao menos 10 caracteres.');
  }
  if (senha.includes('<')) {
    throw new Error('SEED_ADMIN_PASSWORD ainda está com o valor de exemplo do .env.example.');
  }

  const { rows } = await client.query(
    `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
     VALUES ($1, $2, $3, TRUE, TRUE)
     ON CONFLICT DO NOTHING
     RETURNING id, email`,
    ['Administrador', email, await hashSenha(senha)],
  );

  const usuario =
    rows[0] ??
    (
      await client.query(
        `SELECT id, email FROM usuarios WHERE email = $1 AND deleted_at IS NULL`,
        [email],
      )
    ).rows[0];

  if (!usuario) throw new Error(`Não foi possível criar nem localizar o usuário ${email}.`);

  await client.query(
    `INSERT INTO usuarios_perfis (usuario_id, perfil_id, escopo_tipo)
     SELECT $1, p.id, 'GLOBAL' FROM perfis p WHERE p.codigo = $2
     ON CONFLICT DO NOTHING`,
    [usuario.id, PERFIS.ADMIN],
  );

  log(`administrador criado: ${usuario.email} (troca de senha obrigatória no primeiro acesso)`);
}
