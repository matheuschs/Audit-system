import visualCountingService from '../services/contagem/VisualCountingService.js';
import { dadosValidados } from '../middlewares/validate.js';
import { serializarAnaliseVisual, serializarAcumuladoSku } from '../serializers/visualCount.serializer.js';

/** Rotas de contagem visual por IA. Todas passam pelo `blindCountGuard` (RN-07). */

function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export async function analisar(req, res) {
  const { id } = dadosValidados(req, 'params');
  const corpo = dadosValidados(req, 'body');

  const analise = await visualCountingService.analisar({
    auditoriaId: id,
    codigoProduto: corpo.codigo_produto,
    areaId: corpo.area_id,
    captureUuid: corpo.capture_uuid,
    arquivo: req.file,
    autor: autorDe(req),
    principal: req.principal,
  });

  res.status(201).json(serializarAnaliseVisual(analise));
}

export async function confirmar(req, res) {
  const { analiseId } = dadosValidados(req, 'params');
  const corpo = dadosValidados(req, 'body');

  const confirmada = await visualCountingService.confirmar({
    analiseId,
    confirmedQuantity: corpo.confirmed_quantity,
    arquivo: req.file,
    autor: autorDe(req),
    principal: req.principal,
  });

  res.json(serializarAnaliseVisual(confirmada));
}

export async function acumuladoDaSku(req, res) {
  const { id } = dadosValidados(req, 'params');
  const query = dadosValidados(req, 'query');

  const acumulado = await visualCountingService.acumuladoDaSku({
    auditoriaId: id,
    contagemId: query.contagem_id,
    areaId: query.area_id,
    codigoProduto: query.codigo_produto,
    principal: req.principal,
  });

  res.json(serializarAcumuladoSku(acumulado));
}

export async function finalizarSku(req, res) {
  const { id } = dadosValidados(req, 'params');
  const corpo = dadosValidados(req, 'body');

  const resultado = await visualCountingService.finalizarSku({
    auditoriaId: id,
    contagemId: corpo.contagem_id,
    areaId: corpo.area_id,
    codigoProduto: corpo.codigo_produto,
    quantidadeTotal: corpo.quantidade_total,
    dispositivoId: corpo.dispositivo_id,
    autor: autorDe(req),
    principal: req.principal,
  });

  res.status(201).json(resultado);
}

export default { analisar, confirmar, acumuladoDaSku, finalizarSku };
