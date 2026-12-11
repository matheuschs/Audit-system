import { query } from '../config/database.js';

/**
 * Apagar TODO o histórico de auditorias (RN-68). A exclusão só passa porque a transação liga as
 * duas portas (`sl.apagando_auditorias`, migration 063, e `sl.apagando_setor`, migration 061 — esta
 * última para leituras e análises de IA): fora da transação a imutabilidade segue valendo.
 */

/** Quanto existe hoje, para a tela mostrar o tamanho do estrago antes de pedir a confirmação. */
export async function resumo({ client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT
       (SELECT COUNT(*) FROM auditorias) AS auditorias,
       (SELECT COUNT(*) FROM auditorias WHERE status = 'FINALIZADA') AS finalizadas,
       (SELECT COUNT(*) FROM auditorias WHERE status = 'CANCELADA') AS canceladas,
       (SELECT COUNT(*) FROM auditorias WHERE status NOT IN ('FINALIZADA', 'CANCELADA')) AS em_andamento,
       (SELECT COUNT(*) FROM auditoria_scans) AS leituras,
       (SELECT COUNT(*) FROM auditoria_importacoes) AS saldos_importados`,
  );
  return rows[0];
}

/** Arquivos guardados no storage que pertencem às auditorias (saldos, evidências, fotos da contagem). */
export async function arquivos({ client }) {
  const { rows } = await client.query(
    `SELECT arquivo_path FROM auditoria_importacoes WHERE arquivo_path IS NOT NULL
     UNION SELECT arquivo_path FROM auditoria_evidencias WHERE arquivo_path IS NOT NULL
     UNION SELECT arquivo_path FROM auditoria_contagem_ia_analises WHERE arquivo_path IS NOT NULL`,
  );
  return rows.map((r) => r.arquivo_path);
}

/** Apaga todas as auditorias (e, em cascata, tudo o que pende delas). Precisa de transação. */
export async function apagarTodas({ client }) {
  await client.query(
    `SELECT set_config('sl.apagando_auditorias', 'on', true), set_config('sl.apagando_setor', 'on', true)`,
  );
  // Primeiro o que aponta para os setores e para as leituras: essas chaves estrangeiras são NO ACTION ou
  // SET NULL, e na cascata de `auditorias` o setor ou a leitura sairia antes de quem os cita (e a
  // evidência, ao perder a leitura, viola a própria regra de vínculo).
  const ANTES = [
    'auditoria_contagem_ia_analises', 'auditoria_evidencias', 'auditoria_contagem_itens', 'auditoria_scans',
    'auditoria_area_auditores', 'auditoria_participantes', 'auditoria_areas',
  ];
  for (const tabela of ANTES) {
    await client.query(`DELETE FROM ${tabela}`);
  }
  // As notificações citam a auditoria só por número (sem chave estrangeira): sairiam com um link
  // para uma auditoria que não existe mais, então saem junto.
  await client.query('DELETE FROM notificacoes WHERE auditoria_id IS NOT NULL');
  const { rowCount } = await client.query('DELETE FROM auditorias');
  return rowCount;
}

export default { resumo, arquivos, apagarTodas };
