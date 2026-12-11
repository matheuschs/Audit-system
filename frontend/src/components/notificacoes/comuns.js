/**
 * Vocabulário compartilhado entre o sino (painel curto) e a central completa
 * (`pages/notificacoes/NotificacoesPage.js`): rótulo e cor de cada prioridade,
 * ícone de cada categoria. Um lugar só — os dois precisam concordar sobre o
 * que "Importante" significa e com que cor.
 *
 * Mesma disciplina de `pages/central/comuns.js`: promovido para
 * `components/` porque tem DOIS consumidores, não um.
 */

/** Ícone SEMÂNTICO por categoria — o que aquele grupo de eventos É. */
export const ICONE_CATEGORIA = Object.freeze({
  AUDITORIA: 'auditoria',
  ESTOQUE: 'produto',
  USUARIO: 'usuario',
  SISTEMA: 'historico',
});

export const ROTULO_CATEGORIA = Object.freeze({
  AUDITORIA: 'Auditorias',
  ESTOQUE: 'Estoque',
  USUARIO: 'Usuários',
  SISTEMA: 'Sistema',
});

export const ROTULO_PRIORIDADE = Object.freeze({
  INFORMATIVA: 'Informativa',
  ATENCAO: 'Atenção',
  IMPORTANTE: 'Importante',
  CRITICA: 'Crítica',
});

/**
 * Sufixo do modificador `.selo--*` (definido em `styles/pages/central.css`,
 * mais `.selo--info` em `styles/pages/notificacoes.css`) — mesma rampa de
 * severidade que a Central e Prioridades já usam. A pessoa já aprendeu que
 * vermelho é urgência máxima nesta escala e não precisa reaprender aqui.
 */
export const COR_PRIORIDADE = Object.freeze({
  INFORMATIVA: 'info',
  ATENCAO: 'medio',
  IMPORTANTE: 'alto',
  CRITICA: 'critico',
});

export const ABAS = Object.freeze([
  { chave: 'NAO_LIDAS', rotulo: 'Não lidas' },
  { chave: 'LIDAS', rotulo: 'Lidas' },
  { chave: 'TODAS', rotulo: 'Todas' },
  { chave: 'CRITICAS', rotulo: 'Críticas' },
  { chave: 'AUDITORIAS', rotulo: 'Auditorias' },
  { chave: 'ESTOQUE', rotulo: 'Estoque' },
  { chave: 'USUARIOS', rotulo: 'Usuários' },
  { chave: 'SISTEMA', rotulo: 'Sistema' },
]);

/** Contador correspondente de `GET /notificacoes/contador` para cada aba. */
export const CONTADOR_DA_ABA = Object.freeze({
  NAO_LIDAS: 'nao_lidas',
  LIDAS: 'lidas',
  TODAS: 'todas',
  CRITICAS: 'criticas',
  AUDITORIAS: 'auditorias',
  ESTOQUE: 'estoque',
  USUARIOS: 'usuarios',
  SISTEMA: 'sistema',
});

export default {
  ICONE_CATEGORIA, ROTULO_CATEGORIA, ROTULO_PRIORIDADE, COR_PRIORIDADE, ABAS, CONTADOR_DA_ABA,
};
