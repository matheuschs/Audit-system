import naoConformidadeService from '../services/tratativa/naoConformidadeService.js';
import { dadosValidados } from '../middlewares/validate.js';

/**
 * Tela de REDE de divergência e tratativa — Não Conformidades. Só leitura:
 * agir sobre um item continua sendo `/auditorias/:id/divergencias` (justificar, anexar evidência, avaliar), que
 * a Fase 5 já implementou e que esta tela linka em vez de reimplementar.
 */

export async function panoramaNaoConformidades(req, res) {
  const filtros = dadosValidados(req, 'query');
  res.json(await naoConformidadeService.panorama(filtros, req.principal));
}

export async function lojasNaoConformidades(req, res) {
  const filtros = dadosValidados(req, 'query');
  res.json(await naoConformidadeService.lojas(filtros, req.principal));
}

export async function listarNaoConformidades(req, res) {
  const filtros = dadosValidados(req, 'query');
  res.json(await naoConformidadeService.listar(filtros, req.principal));
}

export default {
  panoramaNaoConformidades, listarNaoConformidades, lojasNaoConformidades,
};
