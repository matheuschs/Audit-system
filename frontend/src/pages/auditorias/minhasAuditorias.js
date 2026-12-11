/**
 * Regras puras de "Minhas auditorias" (tela inicial do Auditor).
 *
 * Fora do `MinhasAuditoriasPage.js` para poder ser testada sem DOM
 * (`test/minhasAuditorias.test.js`): que botão aparece, para onde ele leva e
 * em que bloco a auditoria cai são regras do fluxo, não markup.
 */

const EM_CONTAGEM = ['EM_CONTAGEM', 'EM_RECONTAGEM'];

export const estaContando = (a) => EM_CONTAGEM.includes(a.status);

/**
 * O que o Auditor faz com esta auditoria agora.
 *
 * @returns {{ rotulo: string, href: string } | { espera: string }}
 *   `espera`: ainda não dá para contar — o texto explica quem decide.
 */
export function acaoDaAuditoria(a) {
  // Setores livres: contagem encerrada, a recontagem é editar a quantidade na
  // tela de divergências (que o auditor passa a ver).
  if (a.setores_livres && ['CONTAGEM_FINALIZADA', 'EM_ANALISE'].includes(a.status)) {
    return { rotulo: 'Ver divergências e recontar', href: `/auditorias/${a.id}/divergencias` };
  }
  if (!estaContando(a)) {
    return {
      espera: a.status === 'AGENDADA' || a.status === 'PREPARANDO'
        ? 'Aguardando o gestor iniciar a contagem'
        : 'Ainda não começou',
    };
  }

  // Modelo de setores atribuídos e o antigo com áreas passam pela lista de
  // setores; sem áreas, vai direto bipar (mesma regra de "Abrir contagem" do
  // detalhe da auditoria).
  const href = a.setores_atribuidos || a.usa_areas
    ? `/auditorias/${a.id}/setores`
    : `/auditorias/${a.id}/contagem`;

  // Setores atribuídos: a recontagem tem uma lista própria do que recontar.
  if (a.status === 'EM_RECONTAGEM') {
    return { rotulo: 'Recontar', href: a.setores_atribuidos ? `/auditorias/${a.id}/recontagem` : href };
  }

  const partes = (a.meus_setores ?? []).map((s) => s.minha_parte);
  const jaComecou = partes.some((p) => p === 'EM_CONTAGEM' || p === 'CONCLUIDA');
  return { rotulo: jaComecou ? 'Continuar contagem' : 'Começar a contar', href };
}

/**
 * Nada mais a bipar. Setores livres: `meus_setores` traz TODOS os setores, e
 * qualquer um ainda aberto é um lugar onde ele pode contar. Modelo atribuído:
 * só os dele, e vale a parte dele em cada um.
 */
export function terminouTudo(a) {
  const setores = a.meus_setores ?? [];
  if (!a.setores_atribuidos || !estaContando(a) || !setores.length) return false;
  return a.setores_livres
    ? setores.every((s) => s.setor_status === 'CONCLUIDA')
    : setores.every((s) => s.minha_parte === 'CONCLUIDA');
}

/**
 * Agrupa para a tela. O servidor já classifica (`grupo`); aqui só separa e
 * mantém a ordem recebida (em contagem primeiro, depois por data).
 */
export function agrupar(lista) {
  return {
    hoje: lista.filter((a) => a.grupo === 'HOJE'),
    atrasadas: lista.filter((a) => a.grupo === 'ATRASADA'),
    proximas: lista.filter((a) => a.grupo === 'PROXIMA'),
  };
}

/** O que acontece depois que o auditor termina a parte dele. */
export function saudacaoDeFim() {
  return 'Quando a contagem for encerrada, as divergências aparecem em "Minhas auditorias". '
    + 'Para recontar um produto, é só corrigir a quantidade lá — sem bipar tudo de novo.';
}

/** "Bom dia", "Boa tarde" ou "Boa noite" conforme a hora local. */
export function saudacao(agora = new Date()) {
  const h = agora.getHours();
  if (h < 12) return 'Bom dia';
  if (h < 18) return 'Boa tarde';
  return 'Boa noite';
}

export default { estaContando, acaoDaAuditoria, terminouTudo, agrupar, saudacao, saudacaoDeFim };
