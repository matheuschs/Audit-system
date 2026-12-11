import catalogoRepo from '../../repositories/catalogo.repository.js';
import contagemService from './contagemService.js';

/**
 * Catálogo para contagem offline.
 *
 * O dispositivo baixa isto uma vez e guarda no IndexedDB. Em uma loja com
 * estoque grande são dezenas de milhares de produtos — por isso a entrega é
 * paginada por cursor e protegida por ETag: o segundo auditor a chegar na
 * loja, no mesmo dia, não baixa nada de novo.
 *
 * O que o catálogo NÃO tem, e não terá: custo, preço e quantidade esperada.
 * Um arquivo no aparelho é a rota mais curta para o gabarito vazar (RN-07).
 */

export const LIMITE_PAGINA = 1000;

export async function pagina(auditoriaId, principal, { cursor, limite, etagCliente } = {}) {
  // O acesso é verificado pela auditoria, não pelo catálogo: quem não enxerga
  // a auditoria não baixa a lista de produtos por este caminho.
  const { auditoria, contagem } = await contagemService.contexto(
    auditoriaId, principal, { exigirAtiva: false },
  );

  // Saldo que só entra no fim: não há recorte, o aparelho baixa o catálogo inteiro.
  const snapshotDoCatalogo = auditoria.parametros_congelados?.saldo_no_fim ? null : auditoria.snapshot_id;
  const versao = await catalogoRepo.versao(snapshotDoCatalogo, auditoria.loja_id);

  // Cache válido: nada mudou no cadastro desde o último download. Devolver
  // 304 aqui é a diferença entre abrir o aplicativo na loja em 2 segundos e
  // esperar o catálogo inteiro de novo em uma rede de estoque.
  if (etagCliente && etagCliente === versao.etag) {
    return { naoModificado: true, etag: versao.etag };
  }

  const resultado = await catalogoRepo.listarPagina(snapshotDoCatalogo, {
    cursor,
    limite: Math.min(limite ?? LIMITE_PAGINA, LIMITE_PAGINA),
  });

  return {
    naoModificado: false,
    etag: versao.etag,
    auditoria,
    contagem,
    total_produtos: versao.total_produtos,
    prefixos_ean: versao.prefixos_ean,
    ...resultado,
  };
}

/** Busca pontual para o auditor que digita em vez de bipar. */
export async function buscar(auditoriaId, principal, termo) {
  await contagemService.contexto(auditoriaId, principal, { exigirAtiva: false });
  return catalogoRepo.buscar(termo);
}

export default { LIMITE_PAGINA, pagina, buscar };
