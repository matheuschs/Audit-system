import sessao from './sessao.js';

/**
 * Qual é a "casa" de cada perfil.
 *
 * Quem enxerga a rede inteira (`indicador.visualizar` — ADMIN, Gestor de
 * Auditoria, Gestor de Loja e Diretoria) abre o sistema direto na Central de
 * Auditoria: é a tela que responde as perguntas do trabalho deles (o que
 * está atrasado, o que é crítico, o que precisa de decisão hoje), e é
 * exatamente quem antes via o painel de verdade em "Início" — a aba saiu da
 * navegação porque a Central assumiu esse lugar.
 *
 * O AUDITOR tem a própria home — "Minhas auditorias" (a de hoje, com o botão de
 * contar; "Meu Desempenho" e seus 8 KPIs ficam no menu) — em vez de cair em `/dashboard` como antes: aquela página é o
 * painel executivo de rede, e para quem não tem `indicador.visualizar` ela só
 * mostrava a confirmação de sessão, sem responder nada do trabalho do
 * auditor. `temPerfil` (não `pode`) de propósito, mesmo motivo documentado em
 * `components/layout/AppShell.js` para o item de menu: `sessao.pode` libera
 * qualquer permissão para ADMIN, e "Meu Desempenho" não deve abrir pra ele.
 *
 * Qualquer perfil fora desses dois (hoje, nenhum) cai em `/dashboard`
 * como fallback — a página já sabe mostrar só a confirmação de sessão quando
 * não há indicador de rede nem jornada de auditor pra exibir.
 *
 * Um lugar só decide isso, e três consomem (bootstrap, cabeçalho e login) —
 * senão "voltar para o início" levaria a telas diferentes conforme o
 * caminho.
 */

export const ROTA_CENTRAL = '/central';
export const ROTA_INICIO = '/dashboard';
export const ROTA_MEU_DESEMPENHO = '/meu-desempenho';
export const ROTA_MINHAS_AUDITORIAS = '/minhas-auditorias';

export function rotaInicial() {
  if (sessao.pode('indicador.visualizar')) return ROTA_CENTRAL;
  // Desde 30/10/2026 o Auditor abre em "Minhas auditorias" (a auditoria de
  // hoje e o botão de contar). "Meu Desempenho" segue no menu.
  if (sessao.temPerfil('AUDITOR') || sessao.temPerfil('AJUDANTE')) return ROTA_MINHAS_AUDITORIAS;
  return ROTA_INICIO;
}

export default {
  rotaInicial, ROTA_CENTRAL, ROTA_INICIO, ROTA_MEU_DESEMPENHO, ROTA_MINHAS_AUDITORIAS,
};
