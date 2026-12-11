/**
 * Leitura recusada em definitivo pelo servidor: o aparelho não a descarta, sobe
 * como pendência para o gestor (RN-70). Aqui ficam as decisões puras: o que
 * enviar, o que sai da fila com a resposta, o que bloqueia "Finalizar" e como
 * cada erro do gestor vira texto.
 */

/** Ainda não chegou ao servidor: só o aparelho sabe dela. */
export function naoEnviada(leitura) {
  return !leitura?.enviada_ao_gestor_em;
}

/** Recusadas deste aparelho que ainda precisam subir. */
export function aEnviar(recusadas) {
  return (recusadas ?? []).filter(naoEnviada);
}

/** Estado mostrado ao auditor. */
export function estadoDaRecusada(leitura) {
  return naoEnviada(leitura) ? 'aguardando' : 'enviada';
}

export const ROTULO_ESTADO = {
  aguardando: 'Aguardando envio',
  enviada: 'Enviada ao gestor',
};

/**
 * Corpo do lote (`POST .../leituras-recusadas`). Nunca leva o dono: o servidor
 * usa o usuário do token. `motivo_recusa` cabe em 40 caracteres.
 */
export function montarLote(recusadas, dispositivoId) {
  return {
    ...(dispositivoId ? { dispositivo_id: dispositivoId } : {}),
    leituras: recusadas.slice(0, 500).map((l) => ({
      client_uuid: l.client_uuid,
      codigo_lido: l.codigo_lido,
      quantidade: l.quantidade,
      tipo_entrada: l.tipo_entrada,
      lido_em: l.lido_em,
      ...(l.area_id ? { area_id: String(l.area_id) } : {}),
      ...(l.area_nome ? { area_nome: String(l.area_nome).slice(0, 160) } : {}),
      motivo_recusa: String(l.motivo_recusa ?? 'RECUSADA').slice(0, 40),
      ...(l.ultimo_erro ? { mensagem_recusa: String(l.ultimo_erro).slice(0, 500) } : {}),
    })),
  };
}

/**
 * Do que o servidor devolveu, o que pode sair da fila: só `aceitos` e
 * `duplicados` que estavam no lote enviado. Nada por otimismo.
 */
export function confirmadosDoEnvio(resposta, enviados) {
  const noLote = new Set(enviados.map((l) => l.client_uuid));
  return [...(resposta?.aceitos ?? []), ...(resposta?.duplicados ?? [])]
    .filter((u) => noLote.has(u));
}

/**
 * O que fazer com um erro ao enviar as recusadas:
 *   · 'encerrada'  — 409 AUDITORIA_ENCERRADA: a fila deste aparelho pode ser descartada
 *   · 'depois'     — qualquer outro: a leitura segue guardada, tenta no próximo ciclo
 */
export function classificarErroDeEnvioRecusadas(erro) {
  return erro?.status === 409 && erro?.codigo === 'AUDITORIA_ENCERRADA' ? 'encerrada' : 'depois';
}

const plural = (n, um, varios) => (n === 1 ? um : varios);

/** Texto do selo na tela do auditor; vazio quando não há nenhuma. */
export function rotuloSeloRecusadas(total) {
  if (!total) return '';
  return `${total} ${plural(total, 'leitura recusada', 'leituras recusadas')}`;
}

/**
 * Bloqueio local de "Finalizar" enquanto houver recusadas ainda não enviadas
 * (o servidor só conhece as que já subiram). `null` quando nada bloqueia.
 */
export function bloqueioPorRecusadasLocais(naoEnviadas) {
  if (!naoEnviadas) return null;
  return `${naoEnviadas} ${plural(naoEnviadas, 'leitura foi recusada e ainda não foi enviada', 'leituras foram recusadas e ainda não foram enviadas')} ao gestor. `
    + 'Conecte-se à rede e aguarde: elas precisam subir antes de finalizar.';
}

/** Total de LEITURAS_RECUSADAS na lista de pendências de um 422, ou 0. */
export function recusadasDaPendencia(erro) {
  if (erro?.codigo !== 'PENDENCIAS') return 0;
  const item = (erro.detalhes?.pendencias ?? []).find((p) => p.codigo === 'LEITURAS_RECUSADAS');
  if (!item) return 0;
  return Number(item.detalhes?.total ?? 1) || 1;
}

/** "N leituras recusadas aguardam o gestor" — o motivo do bloqueio no servidor. */
export function mensagemBloqueioDoServidor(total) {
  return `${total} ${plural(total, 'leitura recusada aguarda', 'leituras recusadas aguardam')} o gestor.`;
}

/** Erros de vincular/descartar em português claro; o resto cai no texto do servidor. */
export function mensagemErroDaDecisao(erro, acao = 'vincular') {
  switch (erro?.codigo) {
    case 'CONTAGEM_NAO_ABERTA':
      return 'A contagem não está aberta, então não dá para vincular. Retome a contagem ou descarte a leitura com um motivo.';
    case 'SETOR_CONCLUIDO':
      return 'Este setor já foi terminado e não aceita mais leituras. Escolha outro setor.';
    case 'SETOR_OBRIGATORIO':
      return 'Escolha um setor da auditoria; a área geral não recebe leituras.';
    case 'LEITURA_JA_RESOLVIDA':
      return 'Esta leitura já foi decidida por outra pessoa. A lista foi atualizada.';
    case 'AUDITORIA_ENCERRADA':
      return 'A auditoria já foi encerrada.';
    default:
      return acao === 'descartar'
        ? 'Não foi possível descartar a leitura.'
        : 'Não foi possível vincular a leitura.';
  }
}

/** O erro significa que a lista deve ser recarregada (alguém decidiu antes)? */
export function deveRecarregar(erro) {
  return erro?.codigo === 'LEITURA_JA_RESOLVIDA';
}

export const MOTIVO_MINIMO = 10;

export function motivoValido(texto) {
  return String(texto ?? '').trim().length >= MOTIVO_MINIMO;
}

export default {
  naoEnviada, aEnviar, estadoDaRecusada, montarLote, confirmadosDoEnvio, classificarErroDeEnvioRecusadas,
  rotuloSeloRecusadas, bloqueioPorRecusadasLocais, recusadasDaPendencia, mensagemBloqueioDoServidor,
  mensagemErroDaDecisao, deveRecarregar, motivoValido,
};
