/** Regras do cartão Setores do detalhe — puras, para testar sem DOM. */

const ANTES_DO_INICIO = ['RASCUNHO', 'AGENDADA', 'PREPARANDO'];
const COM_CONTAGEM = ['EM_CONTAGEM', 'EM_RECONTAGEM'];

/**
 * Pode alterar quem conta o setor agora? Devolve `'definir'`, `'trocar'` ou `null`.
 *
 * Setores livres: qualquer pessoa da equipe bipa em qualquer setor, então a
 * "troca de auditor" do dia não existe — quem chega escolhe o setor e bipa.
 * Modelo atribuído (antigo): depois do início, só a troca, com motivo.
 */
export function acaoDoSetor(auditoria, setor, pode) {
  if (!pode('auditoria.equipe') || setor.padrao) return null;
  if (ANTES_DO_INICIO.includes(auditoria.status)) return 'definir';
  if (auditoria.setores_livres) return null;
  if (COM_CONTAGEM.includes(auditoria.status) && setor.status !== 'CONCLUIDA'
    && (setor.auditores ?? []).some((x) => x.status !== 'CONCLUIDA')) return 'trocar';
  return null;
}

/** Porcentagem do setor, ou `null` sem contagem aberta. */
export function percentualDoSetor(linha) {
  const previsto = Number(linha?.total_previsto ?? 0);
  if (!previsto) return null;
  return Math.min(100, Math.round((Number(linha.total_contado ?? 0) / previsto) * 100));
}
