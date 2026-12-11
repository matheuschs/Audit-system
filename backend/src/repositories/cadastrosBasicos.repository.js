import { query } from '../config/database.js';

/**
 * Regionais e marcas.
 *
 * As duas tabelas têm a mesma forma básica (codigo, nome, ativo), então uma
 * fábrica evita dois arquivos quase idênticos. `regionais` tem campos próprios
 * (`email`, `uf`, `gestor_usuario_id`) — `colunasExtras` deixa a
 * fábrica continuar servindo as duas sem duplicar as outras funções.
 *
 * Os campos extras seguem uma regra única: `undefined` (omitido) preserva o
 * valor atual; `null` explícito limpa. Por isso não usam COALESCE.
 */
function repositorioSimples(tabela, { colunasExtras = [], comGestor = false } = {}) {
  const colunas = ['id', 'codigo', 'nome', 'ativo', ...colunasExtras, 'created_at', 'updated_at'];
  const colunasPlanas = colunas.join(', ');
  // Para a listagem: junta o nome/e-mail do gestor sem expor mais nada do usuário.
  const colunasListagem = comGestor
    ? `${colunas.map((c) => `t.${c}`).join(', ')}, g.nome AS gestor_nome, g.email AS gestor_email`
    : colunasPlanas;
  const juncao = comGestor ? 'LEFT JOIN usuarios g ON g.id = t.gestor_usuario_id' : '';

  return {
    async listar({ apenasAtivos = false } = {}) {
      const { rows } = await query(
        `SELECT ${colunasListagem}
           FROM ${tabela} t ${juncao}
          ${apenasAtivos ? 'WHERE t.ativo' : ''}
          ORDER BY t.nome`,
      );
      return rows;
    },

    async buscarPorId(id, { client } = {}) {
      const executor = client ?? { query };
      const { rows } = await executor.query(
        `SELECT id, codigo, nome, ativo${colunasExtras.map((c) => `, ${c}`).join('')}
           FROM ${tabela} WHERE id = $1`,
        [id],
      );
      return rows[0] ?? null;
    },

    async buscarPorCodigo(codigo, { client } = {}) {
      const executor = client ?? { query };
      const { rows } = await executor.query(
        `SELECT id, codigo, nome, ativo FROM ${tabela} WHERE codigo = $1`,
        [codigo],
      );
      return rows[0] ?? null;
    },

    async criar({ codigo, nome, autorId, ...extras }, { client } = {}) {
      const executor = client ?? { query };
      const nomes = ['codigo', 'nome', ...colunasExtras, 'created_by', 'updated_by'];
      const valores = [codigo, nome, ...colunasExtras.map((c) => extras[c] ?? null), autorId ?? null];
      // created_by e updated_by recebem o mesmo parâmetro (o último).
      const marcadores = [...valores.map((_, i) => `$${i + 1}`), `$${valores.length}`];
      const { rows } = await executor.query(
        `INSERT INTO ${tabela} (${nomes.join(', ')})
         VALUES (${marcadores.join(', ')})
         RETURNING ${colunasPlanas}`,
        valores,
      );
      return rows[0];
    },

    async atualizar(id, { codigo, nome, ativo, autorId, ...extras }, { client } = {}) {
      const executor = client ?? { query };
      const valores = [id, codigo ?? null, nome ?? null, ativo ?? null];
      const sets = [
        'codigo = COALESCE($2, codigo)',
        'nome   = COALESCE($3, nome)',
        'ativo  = COALESCE($4, ativo)',
      ];
      for (const coluna of colunasExtras) {
        // Sem COALESCE de propósito: estes campos precisam poder ser APAGADOS
        // (gestor saiu, tira o contato), não só substituídos.
        valores.push(extras[coluna] !== undefined, extras[coluna] ?? null);
        const flag = valores.length - 1;
        sets.push(`${coluna} = CASE WHEN $${flag}::boolean THEN $${flag + 1} ELSE ${coluna} END`);
      }
      valores.push(autorId ?? null);
      sets.push(`updated_by = $${valores.length}`);

      const { rows } = await executor.query(
        `UPDATE ${tabela}
            SET ${sets.join(',\n                ')}
          WHERE id = $1
          RETURNING ${colunasPlanas}`,
        valores,
      );
      return rows[0] ?? null;
    },

    /** Lojas ainda vinculadas — impede desativar algo em uso. */
    async lojasVinculadas(id) {
      const coluna = tabela === 'regionais' ? 'regional_id' : 'marca_id';
      const { rows } = await query(
        `SELECT count(*)::int AS total FROM lojas
          WHERE ${coluna} = $1 AND deleted_at IS NULL`,
        [id],
      );
      return rows[0].total;
    },
  };
}

export const regionais = repositorioSimples('regionais', {
  colunasExtras: ['email', 'uf', 'gestor_usuario_id'],
  comGestor: true,
});
export const marcas = repositorioSimples('marcas');

export default { regionais, marcas };
