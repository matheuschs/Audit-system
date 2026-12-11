import erpSaldoService from '../services/erp/erpSaldoService.js';
import erpMovimentacaoService from '../services/erp/erpMovimentacaoService.js';
import { dadosValidados } from '../middlewares/validate.js';

function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

function serializarSincronizacao(s) {
  return {
    id: String(s.id),
    tipo: s.tipo,
    status: s.status,
    iniciada_em: s.iniciada_em,
    finalizada_em: s.finalizada_em,
    itens_recebidos: s.itens_recebidos,
    itens_processados: s.itens_processados,
    itens_ignorados: s.itens_ignorados,
    mensagem_erro: s.mensagem_erro,
    snapshot_id: s.snapshot_id !== null ? String(s.snapshot_id) : null,
  };
}

export async function sincronizarSaldo(req, res) {
  const { id } = dadosValidados(req, 'params');
  const resultado = await erpSaldoService.sincronizarSaldo({
    auditoriaId: id,
    autor: autorDe(req),
    principal: req.principal,
  });

  res.json({
    snapshot: {
      id: String(resultado.snapshot.id),
      versao: resultado.snapshot.versao,
      total_skus: resultado.snapshot.total_skus,
      total_quantidade: resultado.snapshot.total_quantidade,
      total_valor_custo: resultado.snapshot.total_valor_custo,
      total_valor_venda: resultado.snapshot.total_valor_venda,
      hash: resultado.snapshot.hash_conteudo,
      gerado_em: resultado.snapshot.gerado_em,
    },
    produtos_criados: resultado.produtos_criados,
    itens_ignorados: resultado.itens_ignorados,
    itens_recebidos: resultado.itens_recebidos,
    itens_processados: resultado.itens_processados,
  });
}

export async function sincronizarMovimentacoes(req, res) {
  const { id } = dadosValidados(req, 'params');
  const resultado = await erpMovimentacaoService.sincronizar({
    auditoriaId: id,
    autor: autorDe(req),
    principal: req.principal,
  });
  res.json(resultado);
}

export async function listarSincronizacoes(req, res) {
  const { id } = dadosValidados(req, 'params');
  const { tipo } = dadosValidados(req, 'query');
  const linhas = await erpSaldoService.listarSincronizacoes(id, req.principal, { tipo });
  res.json({ data: linhas.map(serializarSincronizacao) });
}

export default { sincronizarSaldo, sincronizarMovimentacoes, listarSincronizacoes };
