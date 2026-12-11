import { ACAO_LOG } from '../../config/constants.js';
import { RegraNegocioError } from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import lojaRepo from '../../repositories/loja.repository.js';
import { eanDoCodigoDeProduto, skuCodeDoEan } from '../../utils/codigoBarras.js';
import { skuDoEan } from '../../utils/prefixosEan.js';
import mapeamentoService from './mapeamentoService.js';

/**
 * Planilha de lançamento: o CSV que alimenta o ERP externo ao fim da auditoria
 * (pedido de 19/11/2026). Sem cabeçalho, três colunas separadas por ";":
 *
 *     código da loja ; código da SKU ; quantidade bipada na auditoria
 *
 * Não é o mapeamento: aquele é o mapa de gerenciamento (saldo, divergência, quem
 * bipou onde); este é só o que foi contado, no formato que o ERP lê.
 *
 * - Só sai com a auditoria FINALIZADA: antes disso a contagem ainda muda.
 * - A quantidade é a FINAL apurada da SKU (bipado + recontagem/edições), inteira.
 * - SKU com quantidade final zero fica de fora (a planilha de referência não traz zeros).
 * - O produto cadastrado com o EAN como código vira a SKU embutida no EAN, e as
 *   linhas que caem na mesma SKU se somam: uma SKU, uma linha.
 */

const SEPARADOR = ';';
const FIM_DE_LINHA = '\r\n';

const porCodigo = (a, b) => a.sku.localeCompare(b.sku, 'pt-BR', { numeric: true });

/** Sempre inteiro: não há quantidade fracionada. */
const formatarQuantidade = (n) => String(Math.round(n));

/**
 * Do código do produto à SKU que o ERP conhece. Já vem como SKU na maioria
 * dos casos; quando o código é um EAN-13, a SKU é a referência de 5 dígitos dele.
 */
export function skuParaErp(codigo, prefixosEan = []) {
  const ean = eanDoCodigoDeProduto(codigo);
  if (!ean) return codigo;
  return skuDoEan(ean, prefixosEan) ?? skuCodeDoEan(ean) ?? codigo;
}

/** Linhas { sku, quantidade } já somadas por SKU, só as bipadas, em ordem crescente. */
export function linhasDeLancamento(itens, prefixosEan = []) {
  const somadas = new Map();
  for (const item of itens) {
    const quantidade = Math.round(item.quantidade_final ?? item.total_bipado);
    if (!(quantidade > 0)) continue;
    const sku = skuParaErp(item.sku_code ?? item.sku, prefixosEan);
    somadas.set(sku, (somadas.get(sku) ?? 0) + quantidade);
  }
  return [...somadas].map(([sku, quantidade]) => ({ sku, quantidade })).sort(porCodigo);
}

export function montarCsv(codigoLoja, linhas) {
  return linhas
    .map((l) => [codigoLoja, l.sku, formatarQuantidade(l.quantidade)].join(SEPARADOR))
    .join(FIM_DE_LINHA) + (linhas.length ? FIM_DE_LINHA : '');
}

export async function gerarCsv(auditoriaId, autor, principal) {
  const { auditoria, itens } = await mapeamentoService.obter(auditoriaId, principal);

  if (auditoria.status !== 'FINALIZADA') {
    throw new RegraNegocioError(
      'LANCAMENTO_SEM_FINALIZACAO',
      'A planilha de lançamento fica disponível quando a auditoria for finalizada.',
      { status: auditoria.status },
    );
  }

  const prefixosEan = await lojaRepo.prefixosEan((await auditoriaRepo.buscarPorId(auditoriaId)).loja_id);
  const linhas = linhasDeLancamento(itens, prefixosEan);
  const codigoLoja = String(auditoria.loja.codigo_loja);

  await auditLogRepo.registrar({
    usuarioId: autor.id,
    usuarioNome: autor.nome,
    acao: ACAO_LOG.EXPORTAR,
    entidade: 'auditorias',
    entidadeId: auditoriaId,
    auditoriaId,
    contexto: { relatorio: 'lancamento', formato: 'csv', linhas: linhas.length },
    ip: autor.ip,
    userAgent: autor.userAgent,
  });

  return {
    nomeArquivo: `lancamento-${auditoria.numero}.csv`,
    conteudo: montarCsv(codigoLoja, linhas),
  };
}

export default { gerarCsv, montarCsv, linhasDeLancamento, skuParaErp };
