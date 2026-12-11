import auditoriaService from '../services/auditoria/auditoriaService.js';
import { exigirSaldoVisivel } from '../services/auditoria/saldoVisivel.js';
import jornadaService from '../services/desempenho/jornadaService.js';
import { dadosValidados } from '../middlewares/validate.js';

/**
 * Timeline e replay de UMA auditoria (Fase 9, seções 11 e 12).
 *
 * O controle de acesso é o mesmo de qualquer outra leitura de resultado da
 * auditoria: `auditoriaService.obter` já aplica RN-35 (participante ou
 * escopo de gestão) e lança 404 sozinho quando não alcança — este
 * controller não reimplementa essa checagem, só a aciona antes de montar a
 * timeline.
 */
export async function timeline(req, res) {
  const { id } = dadosValidados(req, 'params');
  // RN-07/RN-49: durante a contagem a timeline (leituras com horário e quantidade) fica
  // fora do alcance de quem conta às cegas.
  exigirSaldoVisivel(req.principal, await auditoriaService.obter(id, req.principal, { comDetalhes: false }));
  const eventos = await jornadaService.timelineDaAuditoria(id);
  res.json({ eventos });
}

export default { timeline };
