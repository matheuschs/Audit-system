/**
 * Serializers de usuário.
 *
 * Whitelist explícita, nunca `{ ...usuario }`. Em um sistema de auditoria,
 * o vazamento de um campo que ninguém pretendia expor é sempre uma linha de
 * spread esquecida — aqui, um campo novo no banco não aparece na API por
 * acidente.
 */

export function serializarUsuario(u) {
  if (!u) return null;
  return {
    id: String(u.id),
    nome: u.nome,
    email: u.email,
    matricula: u.matricula ?? null,
    telefone: u.telefone ?? null,
    ativo: u.ativo,
    deve_trocar_senha: u.deve_trocar_senha,
    perfil_solicitado: u.perfil_solicitado ?? null,
    ultimo_login_em: u.ultimo_login_em,
    created_at: u.created_at,
    updated_at: u.updated_at,
    ...(u.vinculos !== undefined ? { vinculos: serializarVinculos(u.vinculos) } : {}),
  };
}

export function serializarVinculos(vinculos) {
  return (vinculos ?? []).map((v) => ({
    id: v.id !== undefined ? String(v.id) : undefined,
    perfil: v.perfil,
    escopo_tipo: v.escopo_tipo,
    escopo_id: v.escopo_id === null || v.escopo_id === undefined ? null : String(v.escopo_id),
  }));
}

/** Candidato a equipe (diretório restrito): só o que o seletor usa; vínculos só com o código do perfil. */
export function serializarCandidatoEquipe(u) {
  return {
    id: String(u.id),
    nome: u.nome,
    email: u.email,
    matricula: u.matricula ?? null,
    // Todo candidato é ativo; o campo evita que listas que exibem o status leiam "inativo".
    ativo: true,
    vinculos: (u.vinculos ?? []).map((v) => ({ perfil: v.perfil })),
  };
}

/** Escolhe o formato pelo que o service devolveu (`resumido`: diretório de quem não administra usuários). */
export function serializarUsuarioDoDiretorio(u) {
  return u.resumido ? serializarCandidatoEquipe(u) : serializarUsuario(u);
}

export function serializarLista(pagina) {
  return {
    data: pagina.data.map(pagina.resumido ? serializarCandidatoEquipe : serializarUsuario),
    meta: pagina.meta,
  };
}

export default { serializarCandidatoEquipe, serializarUsuarioDoDiretorio, serializarUsuario, serializarVinculos, serializarLista };
