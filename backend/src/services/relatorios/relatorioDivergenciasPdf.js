import auditoriaRepo from '../../repositories/auditoria.repository.js';
import resultadoRepo from '../../repositories/resultado.repository.js';
import { serializarItemResultado } from '../../serializers/resultado.serializer.js';
import { divergenciasPorCategoriaPdf } from './exportadores/pdf.js';

/**
 * PDF das divergências por categoria de UMA auditoria, sem passar por uma requisição: é o
 * anexo do e-mail "auditoria finalizada" (`canalWorker.js`). Mesmo conteúdo do botão da tela
 * de Divergências (`resultado.controller.js`, `exportarDivergenciasPdf`), que não traz valor em
 * dinheiro, só SKU, descrição e quantidades.
 */
export async function gerarPdfDivergencias(auditoriaId) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) return null;

  const itens = [];
  let cursor;
  do {
    // eslint-disable-next-line no-await-in-loop
    const pagina = await resultadoRepo.listar(auditoriaId, {
      apenas_divergentes: true, ordenar: 'impacto_desc', limite: 1000, cursor,
    });
    itens.push(...pagina.data);
    cursor = pagina.meta.cursor ?? undefined;
  } while (cursor);

  const buffer = await divergenciasPorCategoriaPdf({
    auditoria: {
      numero: auditoria.numero,
      loja: { codigo_loja: auditoria.codigo_loja, nome_loja: auditoria.nome_loja },
    },
    itens: itens.map(serializarItemResultado),
  });
  return { buffer, nome: `divergencias-loja-${auditoria.codigo_loja ?? auditoria.numero}.pdf` };
}

export default { gerarPdfDivergencias };
