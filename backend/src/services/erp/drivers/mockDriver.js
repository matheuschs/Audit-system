import { randomUUID } from 'node:crypto';
import produtoRepo from '../../../repositories/produto.repository.js';

/**
 * Driver de demonstração (seções 7/38) — simula um ERP enquanto o Grupo
 * Exemplo não define qual ERP real usar nem se ele expõe API (Q8 em
 * docs/08-parametrizacoes.md, nunca respondida).
 *
 * De propósito, os campos do saldo vêm com nomes DIFERENTES dos nossos
 * (`COD_PROD`, `QTDE_ATUAL`...): um ERP real não vai falar a língua do
 * sistema, e é isso que faz o `mapeamentoService` (já usado para CSV/XLSX
 * desde a Fase 2) valer a pena reaproveitar aqui — a sugestão de mapeamento
 * roda igual, venha o cabeçalho de um arquivo ou das chaves de um JSON.
 */

const aleatorio = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
// Ponto decimal, não vírgula: uma API JSON fala o formato de número comum a
// qualquer ERP real, diferente do CSV/XLSX exportado de planilha (RN-02).
const moeda = (centavosMin, centavosMax) => (aleatorio(centavosMin, centavosMax) / 100).toFixed(2);

async function buscarSaldo({ loja } = {}) {
  const pagina = await produtoRepo.listar({ ativo: true, limite: 200 });
  const linhas = pagina.data.map((p) => ({
    COD_PROD: p.codigo_produto,
    DESCR_PROD: p.descricao,
    QTDE_ATUAL: String(aleatorio(0, 50)),
    VLR_CUSTO_UNIT: moeda(500, 5000),
    VLR_VENDA_UNIT: moeda(1000, 10000),
  }));

  return {
    loja_codigo: loja?.codigo_loja ?? null,
    colunas: linhas.length ? Object.keys(linhas[0]) : [],
    linhas,
  };
}

async function buscarMovimentacoes({ loja, desde } = {}) {
  const pagina = await produtoRepo.listar({ ativo: true, limite: 50 });
  if (!pagina.data.length) return [];

  const desdeMs = desde ? new Date(desde).getTime() : 0;
  const quantidadeEventos = aleatorio(0, 2);
  const eventos = [];

  for (let i = 0; i < quantidadeEventos; i += 1) {
    const produto = pagina.data[aleatorio(0, pagina.data.length - 1)];
    const ocorridoEm = new Date(Math.max(Date.now() - aleatorio(0, 60_000), desdeMs + 1));
    eventos.push({
      id_externo: `MOCK-${randomUUID()}`,
      codigo_produto: produto.codigo_produto,
      tipo: Math.random() < 0.5 ? 'ENTRADA' : 'SAIDA',
      quantidade: String(aleatorio(1, 5)),
      documento: `NF-MOCK-${aleatorio(1000, 9999)}`,
      ocorrido_em: ocorridoEm.toISOString(),
    });
  }
  return eventos;
}

export default { nome: 'mock', buscarSaldo, buscarMovimentacoes };
