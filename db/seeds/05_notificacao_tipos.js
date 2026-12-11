import { EVENTOS } from '../../backend/src/services/notificacao/catalogoEventos.js';

/**
 * Espelha o catálogo de eventos de notificação na tabela `notificacao_tipos`.
 *
 * O arquivo `catalogoEventos.js` é a verdade; a tabela existe para servir de
 * chave estrangeira e para a tela de preferências listar os eventos sem o
 * frontend precisar conhecer o catálogo. Por isso este seed SOBRESCREVE
 * categoria, prioridade, obrigatoriedade e descrição a cada execução — ao
 * contrário das faixas de criticidade (seed 04), aqui não existe "ajuste feito
 * pelo administrador" a preservar: nada disso é editável por tela.
 *
 * Um evento removido do catálogo é desativado, nunca apagado: as notificações
 * já enviadas apontam para ele por chave estrangeira, e o histórico não pode
 * perder o nome do que aconteceu.
 */
export const nome = 'tipos de notificação';

export async function executar(client, log) {
  for (const evento of EVENTOS) {
    await client.query(
      `INSERT INTO notificacao_tipos
         (codigo, categoria, prioridade_padrao, obrigatorio, descricao, grupo, nome,
          descricao_disparo, ativo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
       ON CONFLICT (codigo) DO UPDATE
         SET categoria         = EXCLUDED.categoria,
             prioridade_padrao = EXCLUDED.prioridade_padrao,
             obrigatorio       = EXCLUDED.obrigatorio,
             descricao         = EXCLUDED.descricao,
             grupo             = EXCLUDED.grupo,
             nome              = EXCLUDED.nome,
             descricao_disparo = EXCLUDED.descricao_disparo,
             ativo             = TRUE`,
      [
        evento.codigo,
        evento.categoria,
        evento.prioridadePadrao,
        evento.obrigatorio,
        evento.descricao,
        evento.grupo ?? null,
        evento.nome ?? evento.codigo,
        evento.descricaoDisparo ?? evento.descricao,
      ],
    );
  }

  const codigos = EVENTOS.map((e) => e.codigo);
  const { rowCount: desativados } = await client.query(
    `UPDATE notificacao_tipos SET ativo = FALSE
      WHERE ativo AND codigo <> ALL($1::varchar[])`,
    [codigos],
  );

  log(`${EVENTOS.length} tipos de notificação sincronizados`);
  if (desativados) log(`${desativados} tipo(s) fora do catálogo desativado(s)`);
}
