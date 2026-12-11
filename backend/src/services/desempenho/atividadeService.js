import desempenhoRepo from '../../repositories/desempenho.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import usuarioRepo from '../../repositories/usuario.repository.js';
import { ACAO_LOG, ACOES_ALTERACAO, ROTULO_ACAO_LOG } from '../../config/constants.js';
import { NaoEncontradoError } from '../../errors/AppError.js';
import { resolverPeriodo } from '../calculo/periodo.js';

/**
 * Atividade de uma pessoa (aba Equipes — Admin/Diretoria, 01/12/2026): tudo o que ela
 * criou, alterou, apagou, estornou, mudou de status ou exportou, lido da trilha
 * (`audit_logs`), mais o total bipado vindo da tabela de leituras.
 *
 * A trilha NÃO guarda cada bipagem de propósito (milhares por auditoria afogariam o que
 * importa): ela já fica em `auditoria_scans`, imutável, com usuário e horário. Aqui só se
 * conta. Estornar uma leitura é a "exclusão" da contagem e SIM está na trilha (ESTORNAR).
 */

const ACOES_DA_ATIVIDADE = [...ACOES_ALTERACAO, ACAO_LOG.EXPORTAR];

/** Nome em português do que foi mexido; entidade desconhecida cai no nome da tabela. */
const ROTULO_ENTIDADE = Object.freeze({
  auditorias: 'Auditoria',
  auditoria_participantes: 'Equipe',
  auditoria_areas: 'Setor',
  auditoria_area_auditores: 'Auditores do setor',
  auditoria_contagens: 'Contagem',
  auditoria_scans: 'Leitura',
  auditoria_leitura_notas: 'Anotação de leitura',
  auditoria_itens_resultado: 'Item de divergência',
  auditoria_movimentacoes: 'Movimentação',
  auditoria_importacoes: 'Arquivo de saldo',
  auditoria_snapshots: 'Saldo',
  auditoria_erp_sincronizacoes: 'Saldo (ERP)',
  auditoria_evidencias: 'Evidência',
  auditoria_contagem_ia_analises: 'Contagem por foto',
  relatorios: 'Relatório',
  produtos: 'Produto',
  lojas: 'Loja',
  usuarios: 'Usuário',
  usuarios_perfis: 'Perfil de usuário',
});

export function rotuloDaEntidade(entidade) {
  return ROTULO_ENTIDADE[entidade] ?? entidade;
}

export async function atividadeDaPessoa(usuarioId, filtros = {}) {
  const usuario = await usuarioRepo.buscarPorId(usuarioId);
  if (!usuario) throw new NaoEncontradoError('Usuário');

  const periodo = resolverPeriodo(filtros.periodo ?? '30d', filtros);
  const [pagina, totais, bipadas] = await Promise.all([
    auditLogRepo.listar({
      usuarioId: Number(usuarioId),
      acoes: ACOES_DA_ATIVIDADE,
      de: periodo.inicio,
      ate: periodo.fim,
      cursor: filtros.cursor,
      limite: filtros.limite ?? 30,
    }),
    desempenhoRepo.totaisDeAtividade(Number(usuarioId), periodo, ACOES_DA_ATIVIDADE),
    desempenhoRepo.totalBipado(Number(usuarioId), periodo),
  ]);

  const porAcao = Object.fromEntries(totais.map((t) => [t.acao, Number(t.total)]));
  const soma = (...acoes) => acoes.reduce((s, a) => s + (porAcao[a] ?? 0), 0);

  return {
    usuario: { id: String(usuario.id), nome: usuario.nome },
    periodo: { tipo: filtros.periodo ?? '30d', inicio: periodo.inicio, fim: periodo.fim },
    resumo: {
      criou: soma(ACAO_LOG.CRIAR),
      editou: soma(ACAO_LOG.ATUALIZAR),
      excluiu: soma(ACAO_LOG.EXCLUIR),
      estornou: soma(ACAO_LOG.ESTORNAR),
      mudou_status: soma(ACAO_LOG.MUDAR_STATUS, ACAO_LOG.REABRIR, ACAO_LOG.APROVAR),
      exportou: soma(ACAO_LOG.EXPORTAR),
      bipadas,
    },
    itens: pagina.data.map((l) => ({
      id: String(l.id),
      quando: l.created_at,
      acao: l.acao,
      acao_rotulo: ROTULO_ACAO_LOG[l.acao] ?? l.acao,
      entidade: rotuloDaEntidade(l.entidade),
      registro: l.registro_rotulo ?? null,
      auditoria: l.auditoria_numero ?? null,
      antes: l.valores_anteriores ?? null,
      depois: l.valores_novos ?? null,
      contexto: l.contexto ?? null,
    })),
    proximo_cursor: pagina.meta.cursor,
  };
}

export default { atividadeDaPessoa, rotuloDaEntidade };
