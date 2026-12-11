import auditLogService from '../services/log/auditLogService.js';
import { montarCsv } from '../services/relatorios/exportadores/csv.js';
import { trilhaAuditoriaXlsx } from '../services/relatorios/exportadores/xlsx.js';
import { dadosValidados } from '../middlewares/validate.js';
import {
  serializarDetalhe,
  serializarLinha,
  serializarLista,
} from '../serializers/auditLog.serializer.js';
import { ACAO_LOG, MODULOS_LOG, ROTULO_ACAO_LOG } from '../config/constants.js';

/**
 * Trilha de auditoria do sistema.
 *
 * Só GET. Não é o `authorize` que impede alterar um evento — é não existir
 * verbo de escrita neste controller, nem método de escrita no service, nem
 * permissão de UPDATE/DELETE na tabela (trigger da migration 1700000003).
 * Três camadas independentes, porque uma trilha que a própria aplicação
 * consegue reescrever não prova nada (seções 10 e 17).
 */

const CONTENT_TYPE = Object.freeze({
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
});

function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export async function listar(req, res) {
  const filtros = dadosValidados(req, 'query');
  const pagina = await auditLogService.listar(filtros);
  res.json(serializarLista(pagina));
}

export async function obter(req, res) {
  const { id } = dadosValidados(req, 'params');
  const linha = await auditLogService.obter(id);
  res.json(serializarDetalhe(linha));
}

export async function resumo(req, res) {
  const filtros = dadosValidados(req, 'query');
  res.json(await auditLogService.resumo(filtros));
}

/**
 * Catálogo dos filtros da tela.
 *
 * Módulos e ações saem daqui, e não de uma lista repetida no frontend: o
 * módulo é resolvido no WHERE a partir de `MODULO_POR_ENTIDADE`, então uma
 * cópia no cliente poderia oferecer um filtro que o servidor não conhece.
 */
export async function catalogo(req, res) {
  res.json({
    modulos: MODULOS_LOG.map(({ codigo, rotulo }) => ({ codigo, rotulo })),
    acoes: Object.values(ACAO_LOG).map((codigo) => ({
      codigo,
      rotulo: ROTULO_ACAO_LOG[codigo] ?? codigo,
    })),
  });
}

/**
 * Exporta o recorte filtrado — e registra a própria exportação na trilha
 * (seção 15): baixar a trilha inteira é, ela mesma, uma ação auditável.
 */
export async function exportar(req, res) {
  const filtros = dadosValidados(req, 'query');
  const linhas = await auditLogService.exportar(filtros);
  const eventos = linhas.map((linha) => ({
    ...serializarLinha(linha),
    detalhe: serializarDetalhe(linha),
  }));

  await auditLogService.registrarExportacao({
    recurso: 'trilha de auditoria',
    formato: filtros.formato,
    autor: autorDe(req),
    total: eventos.length,
    filtros: {
      q: filtros.q ?? null,
      modulo: filtros.modulo ?? null,
      acao: filtros.acao ?? null,
      usuario_id: filtros.usuario_id ?? null,
      de: filtros.de ?? null,
      ate: filtros.ate ?? null,
    },
  });

  const arquivo = `trilha-auditoria.${filtros.formato}`;
  res.set('Content-Disposition', `attachment; filename="${encodeURIComponent(arquivo)}"`);
  res.set('Content-Type', CONTENT_TYPE[filtros.formato]);

  if (filtros.formato === 'xlsx') {
    res.send(Buffer.from(await trilhaAuditoriaXlsx(eventos.map((e) => ({
      id: e.id,
      data_hora: e.created_at,
      usuario: e.usuario.nome,
      modulo: e.modulo_rotulo,
      acao: e.acao_rotulo,
      registro: e.registro ?? '',
      resumo: e.resumo,
      auditoria: e.auditoria_numero ?? '',
      anterior: resumoDeValores(e.detalhe.alteracoes, 'anterior'),
      novo: resumoDeValores(e.detalhe.alteracoes, 'novo'),
      ip: e.detalhe.ip ?? '',
      user_agent: e.detalhe.user_agent ?? '',
    })))));
    return;
  }

  // BOM: sem ele o Excel no Windows lê acento errado num CSV UTF-8 — e a
  // audiência deste arquivo é exatamente essa planilha (mesmo motivo dos
  // exports de relatório).
  res.send(`﻿${montarCsv(
    ['ID', 'Data/hora', 'Usuário', 'Módulo', 'Ação', 'Registro', 'Resumo',
      'Auditoria', 'Valor anterior', 'Novo valor', 'IP', 'User agent'],
    eventos.map((e) => [
      e.id,
      e.created_at,
      e.usuario.nome,
      e.modulo_rotulo,
      e.acao_rotulo,
      e.registro ?? '',
      e.resumo,
      e.auditoria_numero ?? '',
      resumoDeValores(e.detalhe.alteracoes, 'anterior'),
      resumoDeValores(e.detalhe.alteracoes, 'novo'),
      e.detalhe.ip ?? '',
      e.detalhe.user_agent ?? '',
    ]),
  )}`);
}

/**
 * Achata o antes/depois em uma célula.
 *
 * Uma linha por campo alterado dentro da mesma célula ("Nome: Loja Centro")
 * mantém a correspondência entre as colunas "anterior" e "novo" mesmo quando
 * a operação mudou vários campos de uma vez — que é o caso que o briefing
 * pede explicitamente para não perder (seção 7).
 */
function resumoDeValores(alteracoes, lado) {
  return alteracoes
    .map((a) => `${a.rotulo}: ${a[lado] ?? '—'}`)
    .join('\n');
}

export default { listar, obter, resumo, catalogo, exportar };
