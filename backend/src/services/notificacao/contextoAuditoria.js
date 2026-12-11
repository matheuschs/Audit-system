import { query } from '../../config/database.js';

/**
 * Monta o contexto que os templates de eventos de auditoria esperam.
 *
 * Os hooks espalhados pelo sistema (`statusMachine`, `cicloVidaService`,
 * `resultadoService`…) têm em mãos a linha de `auditorias`, que traz `loja_id`
 * mas não o NOME da loja nem a regional — e todo template escreve "Loja
 * Centro", não "loja 42". Esta é a consulta mínima que fecha essa lacuna, num
 * lugar só, em vez de cada hook montar o seu.
 *
 * Uma consulta a mais por evento emitido é aceitável: são dois inteiros e um
 * texto por chave primária, e só acontece quando algo digno de nota aconteceu —
 * não em caminho quente.
 */
export async function contextoDaAuditoria(auditoria, extras = {}, { client } = {}) {
  const executor = client ?? { query };
  // Um SELECT só: loja, e o que os e-mails mostram da auditoria que a linha
  // recebida pode não trazer (tipo, horário, responsável, data de término).
  const { rows } = await executor.query(
    `SELECT l.id, l.nome_loja, l.codigo_loja, l.regional_id,
            a.tipo, a.hora_inicio_prevista, a.finalizada_em,
            (SELECT u.nome
               FROM auditoria_participantes ap
               JOIN usuarios u ON u.id = ap.usuario_id
              WHERE ap.auditoria_id = a.id AND ap.papel = 'GESTOR' AND ap.ativo
              ORDER BY ap.id LIMIT 1) AS responsavel_nome
       FROM lojas l
       LEFT JOIN auditorias a ON a.id = $2
      WHERE l.id = $1`,
    [auditoria.loja_id, auditoria.id ?? null],
  );
  const loja = rows[0];

  return {
    auditoria: {
      id: auditoria.id,
      numero: auditoria.numero,
      status: auditoria.status,
      data_prevista: auditoria.data_prevista,
      loja_id: auditoria.loja_id,
      tipo: loja?.tipo ?? auditoria.tipo ?? null,
      hora_inicio_prevista: loja?.hora_inicio_prevista ?? auditoria.hora_inicio_prevista ?? null,
      finalizada_em: loja?.finalizada_em ?? auditoria.finalizada_em ?? null,
      responsavel: loja?.responsavel_nome ?? null,
    },
    loja: loja
      ? { id: loja.id, nome: loja.nome_loja, codigo: loja.codigo_loja, regional_id: loja.regional_id }
      : { id: auditoria.loja_id, nome: null, regional_id: null },
    ...extras,
  };
}

export default { contextoDaAuditoria };
