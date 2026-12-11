import centralService from '../services/central/centralService.js';
import filaService from '../services/central/filaService.js';
import { dadosValidados } from '../middlewares/validate.js';

/** Central de Auditoria — visão executiva agregada, só leitura. */

export async function panorama(req, res) {
  const filtros = dadosValidados(req, 'query');
  res.json(await centralService.panorama(filtros, req.principal));
}

/**
 * "Prioridades de hoje" — a fila de ação, em rota própria.
 *
 * Separada do panorama porque as duas telas têm ritmos diferentes: o
 * Dashboard é uma leitura de relance, esta é trabalhada item a item e
 * recarregada a cada pendência resolvida. Juntas, resolver uma tratativa
 * obrigaria a recalcular todos os gráficos.
 */
export async function prioridades(req, res) {
  const filtros = dadosValidados(req, 'query');
  res.json(await filaService.prioridadesDeHoje(filtros, req.principal));
}

export default { panorama, prioridades };
