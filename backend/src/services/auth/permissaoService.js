import { PERFIS, ESCOPO } from '../../config/constants.js';

/**
 * Autorização — funções puras.
 *
 * Nada aqui toca banco, rede ou `req`. É o núcleo testável do controle de
 * acesso, e o lugar onde a RN-35 vira código.
 *
 * O "principal" é o payload do access token:
 *   { sub, perms: string[], escopos: [{ p: perfil, t: tipo, i: id }] }
 */

/** O usuário tem o perfil ADMIN em qualquer escopo? */
export function ehAdmin(principal) {
  return (principal?.escopos ?? []).some((e) => e.p === PERFIS.ADMIN);
}

export function temPermissao(principal, codigo) {
  if (!principal) return false;
  if (ehAdmin(principal)) return true;
  return (principal.perms ?? []).includes(codigo);
}

export function temAlgumaPermissao(principal, codigos) {
  return codigos.some((c) => temPermissao(principal, c));
}

export function temTodasPermissoes(principal, codigos) {
  return codigos.every((c) => temPermissao(principal, c));
}

export function temPerfil(principal, codigoPerfil) {
  return (principal?.escopos ?? []).some((e) => e.p === codigoPerfil);
}

/**
 * Consolida o alcance do usuário sobre a rede de lojas.
 *
 * `global: true` significa "todas as lojas" e torna os demais campos
 * irrelevantes — quem tem escopo global não precisa de filtro.
 */
export function resolverEscopo(principal) {
  const escopos = principal?.escopos ?? [];

  const global = ehAdmin(principal) || escopos.some((e) => e.t === ESCOPO.GLOBAL);

  const lojas = new Set();
  const regionais = new Set();
  for (const e of escopos) {
    if (e.t === ESCOPO.LOJA && e.i != null) lojas.add(String(e.i));
    if (e.t === ESCOPO.REGIONAL && e.i != null) regionais.add(String(e.i));
  }

  return {
    global,
    lojaIds: [...lojas],
    regionalIds: [...regionais],
    /** Sem escopo global e sem nenhum vínculo: o usuário não alcança loja alguma. */
    vazio: !global && lojas.size === 0 && regionais.size === 0,
  };
}

/**
 * O usuário alcança esta loja?
 * @param {{lojaId: string|number, regionalId?: string|number|null}} loja
 */
export function podeAcessarLoja(principal, loja) {
  const escopo = resolverEscopo(principal);
  if (escopo.global) return true;
  if (loja?.lojaId != null && escopo.lojaIds.includes(String(loja.lojaId))) return true;
  if (loja?.regionalId != null && escopo.regionalIds.includes(String(loja.regionalId))) return true;
  return false;
}

/**
 * Fragmento SQL que restringe uma query ao escopo do usuário.
 *
 * Aplicado no repositório, nunca no frontend: a query simplesmente não
 * retorna o que o usuário não pode ver.
 *
 * @param {object} principal
 * @param {{colunaLoja: string, colunaRegional?: string, proximoIndice: number}} opcoes
 * @returns {{ sql: string, parametros: unknown[] }}
 */
export function filtroEscopoSql(principal, { colunaLoja, colunaRegional, proximoIndice }) {
  const escopo = resolverEscopo(principal);

  if (escopo.global) return { sql: 'TRUE', parametros: [] };
  if (escopo.vazio) return { sql: 'FALSE', parametros: [] };

  const partes = [];
  const parametros = [];
  let indice = proximoIndice;

  if (escopo.lojaIds.length) {
    partes.push(`${colunaLoja} = ANY($${indice++}::bigint[])`);
    parametros.push(escopo.lojaIds);
  }
  if (escopo.regionalIds.length && colunaRegional) {
    partes.push(`${colunaRegional} = ANY($${indice++}::bigint[])`);
    parametros.push(escopo.regionalIds);
  }

  // Sem coluna de regional disponível e só vínculo regional: nada é visível
  // por esta query. Preferimos negar a vazar.
  if (!partes.length) return { sql: 'FALSE', parametros: [] };

  return { sql: `(${partes.join(' OR ')})`, parametros };
}

/**
 * RN-36 — um responsável pela loja não pode auditar a própria loja.
 * Retorna true quando o vínculo configura autoauditoria.
 */
export function ehAutoauditoria(vinculos, lojaId) {
  return (vinculos ?? []).some(
    (v) =>
      v.perfil === PERFIS.GESTOR_LOJA &&
      v.escopo_tipo === ESCOPO.LOJA &&
      String(v.escopo_id) === String(lojaId),
  );
}

export default {
  ehAdmin,
  temPermissao,
  temAlgumaPermissao,
  temTodasPermissoes,
  temPerfil,
  resolverEscopo,
  podeAcessarLoja,
  filtroEscopoSql,
  ehAutoauditoria,
};
