import { PERFIS, PERM, PERMISSOES_POR_PERFIL } from '../../config/constants.js';
import { ehProibido } from '../../middlewares/blindCountGuard.js';

/**
 * Contagem cega aplicada ao CONTEÚDO das notificações (seções 12, 46 e 92 do
 * pedido) — não só à resposta HTTP das rotas de contagem, que é o que
 * `blindCountGuard.js` já protege.
 *
 * O problema que só aparece aqui: uma notificação é composta uma vez, na
 * emissão, e entregue por push/e-mail/WhatsApp minutos depois — três canais
 * que não passam pelo `res.json()` das rotas, então o guard de resposta HTTP
 * nunca os vê. Sem esta camada, `AUDITORIA_CONTAGEM_FINALIZADA` levaria o
 * índice de divergência para o e-mail do AUDITOR que ainda está no meio da
 * própria contagem — exatamente o vazamento que a contagem cega existe para
 * impedir.
 *
 * A régua de quem pode ver o quê é `PERM.AUDITORIA_RECALCULAR`: é a mesma
 * permissão que já separa quem analisa divergências (ADMIN, GESTOR_AUDITORIA)
 * de quem só executa a contagem (AUDITOR, GESTOR_LOJA). Não é uma regra nova
 * — é a régua que já existe, aplicada num lugar novo.
 */

/**
 * Perfis que possuem, por padrão, permissão para ver resultado/divergência.
 * Calculado uma vez a partir de `PERMISSOES_POR_PERFIL` — a mesma fonte que
 * `authorize()` usa — em vez de listar perfis à mão, que divergiria no dia em
 * que a permissão de um perfil mudasse.
 */
const PERFIS_COM_VISIBILIDADE_TOTAL = new Set(
  Object.values(PERFIS).filter((perfil) => PERMISSOES_POR_PERFIL[perfil]?.includes(PERM.AUDITORIA_RECALCULAR)),
);

/**
 * O destinatário tem, entre os vínculos carregados, algum perfil que enxerga
 * resultado/divergência? Perfis customizados (perfis não-seed que ganharam a
 * permissão por vínculo direto) também contam — por isso a checagem aceita
 * tanto o conjunto pré-calculado quanto, quando disponível, a lista real de
 * permissões do destinatário.
 */
export function podeVerDivergencia({ perfis, permissoes } = {}) {
  if (Array.isArray(permissoes)) return permissoes.includes(PERM.AUDITORIA_RECALCULAR);
  if (Array.isArray(perfis)) return perfis.some((p) => PERFIS_COM_VISIBILIDADE_TOTAL.has(p));
  // Sem informação nenhuma de perfil, o lado seguro é tratar como restrito —
  // um destinatário desconhecido nunca deveria ver mais do que o mínimo.
  return false;
}

/**
 * Remove do contexto qualquer chave proibida pela contagem cega, recursivamente.
 * Reaproveita `ehProibido` de `blindCountGuard.js` (nome exato + prefixo) —
 * uma lista só, para a resposta HTTP e para o conteúdo de notificação nunca
 * divergirem.
 *
 * Marca `restrito: true` no resultado: os templates que citam número de
 * divergência/impacto financeiro (finalizada, aprovação solicitada, setor
 * concluído...) usam essa marca para trocar o texto por uma versão neutra,
 * em vez de simplesmente imprimir "—" onde um número sumiu.
 */
export function podarContexto(contexto) {
  return { ...podar(contexto, 0), restrito: true };
}

const PROFUNDIDADE_MAXIMA = 12;

function podar(valor, profundidade) {
  if (valor === null || typeof valor !== 'object') return valor;
  if (profundidade > PROFUNDIDADE_MAXIMA) return null;

  if (Array.isArray(valor)) {
    return valor.map((item) => podar(item, profundidade + 1));
  }

  // Datas e outros objetos não-planos (ex.: `Date`) não têm entries próprios
  // que valha iterar como se fossem dicionário — devolve como está.
  if (valor instanceof Date) return valor;

  const saida = {};
  for (const [chave, filho] of Object.entries(valor)) {
    if (ehProibido(chave)) continue;
    saida[chave] = podar(filho, profundidade + 1);
  }
  return saida;
}

export default { podeVerDivergencia, podarContexto };
