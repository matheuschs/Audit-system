import agendaService from '../services/agenda/agendaService.js';
import { dadosValidados } from '../middlewares/validate.js';

/** Agenda de Auditorias (RN-42) — calendário das auditorias programadas, só leitura. */

export async function eventos(req, res) {
  const filtros = dadosValidados(req, 'query');
  res.json(await agendaService.eventos(filtros, req.principal));
}

export async function resumo(req, res) {
  const filtros = dadosValidados(req, 'query');
  res.json(await agendaService.resumo(filtros, req.principal));
}

export async function opcoes(req, res) {
  res.json(await agendaService.opcoes(req.principal));
}

export default { eventos, resumo, opcoes };
