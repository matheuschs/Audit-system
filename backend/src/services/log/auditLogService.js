import {
  ACAO_LOG,
  ENTIDADES_MAPEADAS,
  MODULO_LOG,
  entidadesDoModulo,
} from '../../config/constants.js';
import { NaoEncontradoError } from '../../errors/AppError.js';
import { getLogger } from '../../config/logger.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';

/**
 * Trilha de auditoria do sistema — lado da consulta.
 *
 * A gravação continua onde sempre esteve: cada service registra o próprio
 * evento pelo repositório, dentro da mesma transação da operação. Este
 * arquivo não centraliza a escrita (fazer isso exigiria reescrever ~40
 * pontos que funcionam, e tirar o log de dentro da transação seria uma
 * regressão de integridade); ele centraliza o que ainda não existia — a
 * leitura, os indicadores, a exportação — e oferece `registrarExportacao`
 * para o único evento que faltava ser gravado.
 *
 * Não há método de alterar nem de apagar. Não é omissão: a tabela recusa
 * UPDATE e DELETE por trigger (migration 1700000003), então um método
 * desses só existiria para estourar uma exceção do banco (seção 17).
 */

/** Teto de linhas por exportação. Acima disto, o caminho é refinar o filtro. */
const LIMITE_EXPORTACAO = 10_000;

/**
 * Filtro de módulo → filtro de entidade.
 *
 * "Outros" é o complemento das entidades mapeadas, não uma lista fixa: é o
 * que garante que uma tabela criada por uma fase futura apareça em ALGUM
 * módulo da tela mesmo sem ninguém tocar em `MODULO_POR_ENTIDADE`.
 */
function recorteDoModulo(modulo) {
  if (!modulo) return {};
  if (modulo === MODULO_LOG.OUTROS) return { excetoEntidades: ENTIDADES_MAPEADAS };
  return { entidades: entidadesDoModulo(modulo) };
}

/**
 * 'AAAA-MM-DD' → instante local.
 *
 * A data final vira o FIM do dia: quem digita 03/09 no filtro está pedindo
 * "até o fim do dia 3", não "até 03/09 00:00" — que devolveria zero evento
 * do último dia do período e pareceria um bug de dado faltando.
 */
function instante(data, { fimDoDia = false } = {}) {
  if (!data) return undefined;
  const [ano, mes, dia] = String(data).split('-').map(Number);
  return fimDoDia
    ? new Date(ano, mes - 1, dia, 23, 59, 59, 999)
    : new Date(ano, mes - 1, dia, 0, 0, 0, 0);
}

function inicioDeHoje() {
  const agora = new Date();
  return new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
}

function criteriosDe(filtros) {
  return {
    ...recorteDoModulo(filtros.modulo),
    entidade: filtros.entidade,
    entidadeId: filtros.entidade_id,
    usuarioId: filtros.usuario_id,
    auditoriaId: filtros.auditoria_id,
    acao: filtros.acao,
    q: filtros.q,
    de: instante(filtros.de),
    ate: instante(filtros.ate, { fimDoDia: true }),
  };
}

export async function listar(filtros) {
  const pagina = await auditLogRepo.listar({
    ...criteriosDe(filtros),
    cursor: filtros.cursor,
    limite: filtros.limit,
  });
  return pagina;
}

export async function obter(id) {
  const linha = await auditLogRepo.buscarPorId(id);
  if (!linha) throw new NaoEncontradoError('Evento da trilha de auditoria');
  return linha;
}

/**
 * Indicadores do topo da tela.
 *
 * Sem período informado, o recorte é HOJE — não a tabela inteira. Um
 * contador sobre milhões de linhas históricas seria caro e não responderia
 * nada: "1.284 eventos hoje" é acionável, "3,7 milhões desde sempre" não.
 * A resposta devolve o recorte que usou para que a tela rotule os cartões
 * com honestidade ("hoje" × "no período").
 */
export async function resumo(filtros) {
  const semPeriodo = !filtros.de && !filtros.ate;
  const criterios = criteriosDe(filtros);
  if (semPeriodo) criterios.de = inicioDeHoje();

  const totais = await auditLogRepo.resumo(criterios);

  return {
    ...totais,
    periodo: {
      de: criterios.de ?? null,
      ate: criterios.ate ?? null,
      // A tela troca o rótulo dos cartões com base nisto.
      hoje: semPeriodo,
    },
  };
}

export async function exportar(filtros) {
  return auditLogRepo.exportar({
    ...criteriosDe(filtros),
    limite: LIMITE_EXPORTACAO,
  });
}

/**
 * Registra uma exportação na própria trilha (seção 15 do briefing).
 *
 * Exportar é a única operação do sistema em que dado sai da tela e vira um
 * arquivo que circula por e-mail. Quem auditou a auditoria precisa aparecer
 * na trilha tanto quanto quem alterou um cadastro — e até aqui não aparecia:
 * `ACAO_LOG.EXPORTAR` estava declarado desde a Fase 1 e nenhum ponto do
 * sistema o usava.
 *
 * Falha ao gravar não derruba o download: o arquivo já foi gerado com
 * sucesso e transformar isso em 500 puniria o usuário por um problema de
 * infraestrutura. Mesmo compromisso (e mesmo motivo) do `registrarNegacao`
 * em `middlewares/authorize.js`.
 */
export function registrarExportacao({
  recurso, formato, autor, auditoriaId = null, total = null, filtros = null,
}) {
  return auditLogRepo
    .registrar({
      usuarioId: autor.id,
      usuarioNome: autor.nome,
      acao: ACAO_LOG.EXPORTAR,
      entidade: 'relatorios',
      entidadeId: null,
      auditoriaId,
      contexto: {
        recurso,
        formato,
        ...(total === null ? {} : { total_linhas: total }),
        ...(filtros ? { filtros } : {}),
      },
      ip: autor.ip,
      userAgent: autor.userAgent,
    })
    .catch((erro) => getLogger().error({ erro }, 'falha ao registrar exportação na trilha'));
}

export default { listar, obter, resumo, exportar, registrarExportacao, LIMITE_EXPORTACAO };
