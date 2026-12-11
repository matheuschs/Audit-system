import env from '../../../config/env.js';
import { ServicoExternoError } from '../../../errors/AppError.js';

/**
 * Driver HTTP genérico (seções 7/38) — fala com um ERP real por REST.
 *
 * Genérico de propósito: nenhum ERP específico foi definido pelo Grupo
 * Exemplo (Q8, docs/08-parametrizacoes.md). O contrato assumido é o mais
 * comum entre integrações de saldo/movimentação — JSON, autenticação por
 * bearer token, um parâmetro de loja — e é o ponto único de ajuste quando o
 * ERP real chegar: só este arquivo muda, nenhum service.
 *
 * Contrato esperado do lado do ERP:
 *   GET {ERP_BASE_URL}{ERP_SALDO_ENDPOINT}?loja=<codigo_loja>
 *     → 200 { itens: [ { <qualquer chave>: <valor>, ... }, ... ] }
 *   GET {ERP_BASE_URL}{ERP_MOVIMENTACOES_ENDPOINT}?loja=<codigo_loja>&desde=<ISO-8601|vazio>
 *     → 200 { movimentacoes: [
 *         { id, codigo_produto, tipo: 'ENTRADA'|'SAIDA', quantidade, documento, ocorrido_em }, ...
 *       ] }
 */

async function chamar(caminho, parametros) {
  const url = new URL(caminho, env.ERP_BASE_URL);
  for (const [chave, valor] of Object.entries(parametros)) {
    if (valor !== null && valor !== undefined) url.searchParams.set(chave, valor);
  }

  let resposta;
  try {
    resposta = await fetch(url, {
      headers: {
        Accept: 'application/json',
        ...(env.ERP_API_KEY ? { Authorization: `Bearer ${env.ERP_API_KEY}` } : {}),
      },
      signal: AbortSignal.timeout(env.ERP_TIMEOUT_MS),
    });
  } catch (erro) {
    throw new ServicoExternoError('ERP', `Falha de conexão com o ERP: ${erro.message}`);
  }

  if (!resposta.ok) {
    throw new ServicoExternoError(
      'ERP',
      `O ERP respondeu ${resposta.status} para ${url.pathname}.`,
      { status_http: resposta.status },
    );
  }

  try {
    return await resposta.json();
  } catch (erro) {
    throw new ServicoExternoError('ERP', `Resposta do ERP não é um JSON válido: ${erro.message}`);
  }
}

async function buscarSaldo({ loja }) {
  const corpo = await chamar(env.ERP_SALDO_ENDPOINT, { loja: loja?.codigo_loja });
  const linhas = Array.isArray(corpo?.itens) ? corpo.itens : [];
  return { colunas: linhas.length ? Object.keys(linhas[0]) : [], linhas };
}

async function buscarMovimentacoes({ loja, desde }) {
  const corpo = await chamar(env.ERP_MOVIMENTACOES_ENDPOINT, { loja: loja?.codigo_loja, desde });
  const linhas = Array.isArray(corpo?.movimentacoes) ? corpo.movimentacoes : [];
  return linhas.map((m) => ({
    id_externo: String(m.id),
    codigo_produto: m.codigo_produto,
    tipo: m.tipo,
    quantidade: m.quantidade,
    documento: m.documento ?? null,
    ocorrido_em: m.ocorrido_em,
  }));
}

export default { nome: 'http', buscarSaldo, buscarMovimentacoes };
