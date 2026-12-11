import { ESCOPO, PERFIS } from '../../../config/constants.js';
import { normalizarNome } from '../../importacao/mapeamentoService.js';
import { CONFIANCA, PERFIS_PRIVILEGIADOS, REGRAS_EXATAS, REGRAS_SINONIMOS } from './regrasPerfil.js';

const PERFIS_VALIDOS = new Set(Object.values(PERFIS));

/**
 * Decide o PERFIL sugerido para uma linha da planilha de importação de
 * usuários, e por quê. Ordem de decisão (seção 62 do pedido):
 *
 *   1. Coluna "Perfil" explícita, casada contra um perfil REAL do sistema.
 *   2. Correspondência EXATA do cargo normalizado (`REGRAS_EXATAS`).
 *   3. Sinônimo / contém (`REGRAS_SINONIMOS`).
 *   4. Contexto complementar (ex.: "gerente" exige unidade preenchida para
 *      não sugerir Gestor de Loja sem loja nenhuma).
 *   5. Nada casou → sem perfil, REVISAR. Nunca um chute.
 *
 * Determinístico e sem chamada externa nenhuma (seção 14 do pedido: nada de
 * LLM aqui) — a mesma linha sempre produz a mesma sugestão, e o motivo
 * devolvido é sempre rastreável até uma regra deste módulo.
 *
 * @param {{ cargo?: string, perfilExplicito?: string, unidade?: string }} entrada
 * @returns {{ perfil: string|null, confianca: string, motivo: string, privilegiado: boolean }}
 */
export function resolverPerfil({ cargo, perfilExplicito, unidade } = {}) {
  const perfilColuna = casarPerfilExplicito(perfilExplicito);
  if (perfilColuna) return perfilColuna;

  const cargoNormalizado = normalizarNome(cargo);
  if (!cargoNormalizado) {
    return semSugestao('Nenhuma coluna de Cargo ou Perfil foi preenchida para esta linha.');
  }

  const exata = casarExata(cargoNormalizado);
  if (exata) return exata;

  const sinonimo = casarSinonimo(cargoNormalizado, { temUnidade: Boolean(unidade) });
  if (sinonimo) return sinonimo;

  return semSugestao(`Cargo "${cargo}" não corresponde a nenhuma regra conhecida.`);
}

/** Escopo padrão sugerido para o perfil resolvido — sempre editável na revisão. */
export function escopoPadrao(perfil, { temUnidade, temRegional } = {}) {
  if (perfil === PERFIS.GESTOR_LOJA) {
    return temUnidade ? ESCOPO.LOJA : null; // sem loja não há escopo válido para sugerir
  }
  if (perfil === PERFIS.GESTOR_REGIONAL) {
    return temRegional ? ESCOPO.REGIONAL : null; // sem regional não há escopo válido
  }
  if (perfil === PERFIS.AUDITOR || perfil === PERFIS.GESTOR_AUDITORIA) {
    return temRegional ? ESCOPO.REGIONAL : ESCOPO.GLOBAL;
  }
  return ESCOPO.GLOBAL;
}

export function ehPrivilegiado(perfil) {
  return PERFIS_PRIVILEGIADOS.includes(perfil);
}

// ---------------------------------------------------------------------------

function casarPerfilExplicito(perfilExplicito) {
  const bruto = String(perfilExplicito ?? '').trim();
  if (!bruto) return null;

  const porCodigo = bruto.toUpperCase();
  if (PERFIS_VALIDOS.has(porCodigo)) {
    // Código exato de um perfil real, numa coluna dedicada a isto — é a
    // entrada mais explícita possível (seção 1 da ordem de decisão), então
    // ALTA e não o MEDIA padrão de `construir()`.
    return construir(porCodigo, `A coluna "Perfil no sistema" informa "${bruto}".`, CONFIANCA.ALTA);
  }

  // Tenta pelo nome descritivo (ex.: "Gestor de Auditoria") via as mesmas
  // regras exatas — evita duplicar a lista de nomes por extenso.
  const normalizado = normalizarNome(bruto);
  const exata = casarExata(normalizado, { origem: 'coluna "Perfil no sistema"' });
  if (exata) return exata;

  return null;
}

function casarExata(cargoNormalizado, { origem = 'Cargo' } = {}) {
  for (const regra of REGRAS_EXATAS) {
    if (regra.termos.includes(cargoNormalizado)) {
      return construir(
        regra.perfil,
        `${origem} = "${cargoNormalizado}" corresponde exatamente à regra de ${regra.perfil}.`,
        regra.confianca,
      );
    }
  }
  return null;
}

function casarSinonimo(cargoNormalizado, { temUnidade }) {
  for (const regra of REGRAS_SINONIMOS) {
    const casou = regra.contem
      ? regra.termos.some((t) => cargoNormalizado.includes(t))
      : regra.termos.includes(cargoNormalizado);
    if (!casou) continue;

    // Contexto complementar (seção 15/62 do pedido): "gerente" sem loja
    // preenchida não pode virar Gestor de Loja com confiança alguma — a
    // regra existe, mas falta o dado que a sustenta.
    if (regra.exigeUnidade && !temUnidade) {
      return semSugestao(
        `Cargo sugere ${regra.perfil}, mas nenhuma Unidade/Loja foi informada para confirmar o escopo.`,
      );
    }

    return construir(
      regra.perfil,
      `Cargo contém "${cargoNormalizado}", que corresponde à regra de ${regra.perfil}.`,
      regra.confianca,
    );
  }
  return null;
}

function construir(perfil, motivo, confiancaRegra) {
  const privilegiado = ehPrivilegiado(perfil);
  return {
    perfil,
    // Perfil privilegiado nunca sai como ALTA/MEDIA, mesmo se a regra que
    // casou fosse marcada assim por engano — segunda barreira, não só a
    // regrasPerfil.js (seção 63 do pedido: "regra crítica").
    confianca: privilegiado ? CONFIANCA.CONFIRMAR : (confiancaRegra ?? CONFIANCA.MEDIA),
    motivo,
    privilegiado,
  };
}

function semSugestao(motivo) {
  return { perfil: null, confianca: CONFIANCA.REVISAR, motivo, privilegiado: false };
}

export default { resolverPerfil, escopoPadrao, ehPrivilegiado };
