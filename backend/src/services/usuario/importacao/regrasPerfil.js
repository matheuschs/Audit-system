import { PERFIS } from '../../../config/constants.js';

/**
 * Regras de correspondência CARGO → PERFIL, usadas pelo `resolverPerfil.js`.
 *
 * Única tabela de regras do sistema para isto (seção 17/18 do pedido): nada
 * de `if cargo.includes("auditor")` espalhado por controller/frontend. Editar
 * a inferência de função é editar ESTE ARQUIVO, nada mais.
 *
 * Cada termo é comparado contra o cargo já normalizado por
 * `normalizarNome()` (minúsculo, sem acento/pontuação) — por isso os termos
 * aqui já estão nesse formato. `confianca` documenta o próprio critério da
 * regra, não é calculada: "ALTA" é reservado para correspondência exata de
 * um cargo que só pode significar aquele perfil.
 *
 * ADMIN nunca aparece como ALTA/MEDIA — mesmo um cargo digitado literalmente
 * como "administrador" só é SUGESTÃO com confiança CONFIRMAR (seção 19 e 63
 * do pedido: nenhuma classificação ambígua escala para privilégio).
 */

export const CONFIANCA = Object.freeze({
  ALTA: 'ALTA',
  MEDIA: 'MEDIA',
  REVISAR: 'REVISAR',
  CONFIRMAR: 'CONFIRMAR', // perfil privilegiado sugerido — sempre exige confirmação humana
});

export const PERFIS_PRIVILEGIADOS = Object.freeze([PERFIS.ADMIN]);

/**
 * Regras por correspondência EXATA do cargo normalizado (prioridade 1 depois
 * da coluna "Perfil" explícita — ver `resolverPerfil.js`).
 */
export const REGRAS_EXATAS = Object.freeze([
  { termos: ['auditor'], perfil: PERFIS.AUDITOR, confianca: CONFIANCA.ALTA },
  { termos: ['assistente de auditoria', 'assistenteauditoria'], perfil: PERFIS.AUDITOR, confianca: CONFIANCA.ALTA },
  { termos: ['auditor de estoque', 'auditordeestoque'], perfil: PERFIS.AUDITOR, confianca: CONFIANCA.ALTA },
  { termos: ['coordenador de auditoria', 'coordenadordeauditoria'], perfil: PERFIS.GESTOR_AUDITORIA, confianca: CONFIANCA.ALTA },
  { termos: ['gestor de auditoria', 'gestordeauditoria'], perfil: PERFIS.GESTOR_AUDITORIA, confianca: CONFIANCA.ALTA },
  { termos: ['supervisor de auditoria', 'supervisordeauditoria'], perfil: PERFIS.GESTOR_AUDITORIA, confianca: CONFIANCA.ALTA },
  { termos: ['gestor regional', 'gestorregional', 'gerente regional', 'gerenteregional', 'coordenador regional', 'coordenadorregional'], perfil: PERFIS.GESTOR_REGIONAL, confianca: CONFIANCA.ALTA },
  // "de loja" e "da loja" normalizam para strings diferentes
  // (normalizarNome só remove acento/pontuação, não preposição) — as duas
  // formas aparecem em planilhas reais e precisam da mesma regra.
  {
    termos: ['gestor da loja', 'gestordaloja', 'gestor de loja', 'gestordeloja',
      'gerente da loja', 'gerentedaloja', 'gerente de loja', 'gerentedeloja'],
    perfil: PERFIS.GESTOR_LOJA,
    confianca: CONFIANCA.ALTA,
  },
  { termos: ['diretor', 'diretoria', 'diretor regional', 'diretorregional'], perfil: PERFIS.DIRETORIA, confianca: CONFIANCA.ALTA },
  // Privilegiado: sempre CONFIRMAR, nunca ALTA/MEDIA (seção 19/63 do pedido).
  { termos: ['administrador', 'admin', 'ti', 'tecnologia da informacao', 'tecnologiadainformacao'], perfil: PERFIS.ADMIN, confianca: CONFIANCA.CONFIRMAR },
]);

/**
 * Regras de sinônimo/contém — prioridade 3, depois de exatas. `contem: true`
 * casa por substring (ex.: "gerente regional de auditoria" contém
 * "gerente"); a ordem da lista importa, porque a primeira que casar decide.
 */
export const REGRAS_SINONIMOS = Object.freeze([
  { termos: ['gerente'], contem: true, perfil: PERFIS.GESTOR_LOJA, confianca: CONFIANCA.MEDIA, exigeUnidade: true },
  { termos: ['supervisor'], contem: true, perfil: PERFIS.GESTOR_AUDITORIA, confianca: CONFIANCA.MEDIA },
  { termos: ['coordenador'], contem: true, perfil: PERFIS.GESTOR_AUDITORIA, confianca: CONFIANCA.MEDIA },
  { termos: ['estagiario de auditoria', 'estagiarioauditoria'], contem: false, perfil: PERFIS.AUDITOR, confianca: CONFIANCA.MEDIA },
  { termos: ['analista de estoque', 'analistadeestoque', 'conferente'], contem: false, perfil: PERFIS.AUDITOR, confianca: CONFIANCA.MEDIA },
]);

export default { CONFIANCA, PERFIS_PRIVILEGIADOS, REGRAS_EXATAS, REGRAS_SINONIMOS };
