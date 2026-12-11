/**
 * Listagem completa de um recurso paginado por cursor (`meta.cursor` /
 * `meta.tem_mais`, ver `backend/src/repositories/base/paginacao.js`).
 *
 * Seletores de loja/usuário precisam enxergar TODOS os registros: um
 * `limit: 200` solto corta a lista no teto da API (200 por página) e a loja ou
 * o usuário seguinte deixa de existir para a tela. Aqui a página é pedida de
 * novo, com o cursor devolvido, até `tem_mais` ser falso.
 *
 * Uma falha no meio rejeita a promessa inteira — lista parcial pareceria
 * completa e esconderia exatamente o problema que este helper resolve.
 * Registros repetidos entre páginas (mudança concorrente) entram uma vez só.
 *
 * @param {(params: object) => Promise<{data: object[], meta?: object}>} listar
 *        função de listagem da API (`lojasApi.listar`, `usuariosApi.listar`…)
 * @param {object} [filtros] filtros fixos, inclusive `q` (busca do servidor)
 * @returns {Promise<object[]>}
 */
export const TAMANHO_PAGINA = 200;

export async function listarTudo(listar, filtros = {}) {
  const vistos = new Set();
  const registros = [];
  let cursor;
  for (;;) {
    const resposta = await listar({ ...filtros, limit: TAMANHO_PAGINA, ...(cursor ? { cursor } : {}) });
    for (const registro of resposta?.data ?? []) {
      const chave = registro?.id;
      if (chave !== undefined && chave !== null) {
        if (vistos.has(String(chave))) continue;
        vistos.add(String(chave));
      }
      registros.push(registro);
    }
    const proximo = resposta?.meta?.cursor;
    // Sem cursor novo não há como avançar: parar evita laço infinito.
    if (!resposta?.meta?.tem_mais || !proximo || proximo === cursor) break;
    cursor = proximo;
  }
  return registros;
}

export default { listarTudo };
