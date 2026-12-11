import db, { LOJAS } from './db.js';
import appStore from '../../core/store.js';
import {
  ESPERA_MAXIMA_MS, PREFIXO_PAINEL, chaveDoPainel, erroPermiteCache, registroDescartavel,
  registroDoPainel, registroServe,
} from './politicaDePainel.js';

/**
 * Painel da contagem (e a lista de setores) guardado no aparelho, por usuário + auditoria + setor.
 *
 * Existe para a tela de contagem reabrir (recarregar a página) sem rede e o auditor seguir
 * bipando: a fila e o catálogo já são locais, faltava o painel. Online, o servidor sempre
 * manda — o guardado só entra quando o acesso ao servidor falha ou demora demais (ver
 * `politicaDePainel`). Registro vencido ou de outro usuário é apagado ao ler/guardar; tudo sai
 * no logout (`limpar`).
 */

/** Guarda no IndexedDB (tabela `meta`); trocável nos testes, que rodam sem navegador. */
export const armazemIndexedDb = {
  ler: (chave) => db.meta(chave),
  gravar: (chave, valor) => db.guardar(LOJAS.META, { chave, valor }),
  apagar: (chaves) => db.remover(LOJAS.META, chaves),
  async chaves(prefixo) {
    const bd = await db.abrir();
    return new Promise((resolver, rejeitar) => {
      const pedido = bd.transaction(LOJAS.META, 'readonly').objectStore(LOJAS.META)
        .getAllKeys(IDBKeyRange.bound(prefixo, `${prefixo}￿`));
      pedido.onsuccess = () => resolver(pedido.result);
      pedido.onerror = () => rejeitar(pedido.error);
    });
  },
};

const DEMOROU = Symbol('demorou');

export function criarPainelCache({
  armazem = armazemIndexedDb,
  usuarioAtual = () => appStore.get('usuario')?.id,
  agora = Date.now,
  esperaMaximaMs = ESPERA_MAXIMA_MS,
} = {}) {
  /** Apaga o que venceu ou é de outro usuário. Falha de armazenamento nunca atrapalha a contagem. */
  async function varrer(usuarioId) {
    try {
      const descartaveis = [];
      for (const chave of await armazem.chaves(PREFIXO_PAINEL)) {
        if (registroDescartavel(await armazem.ler(chave), { usuarioId, agora: agora() })) descartaveis.push(chave);
      }
      if (descartaveis.length) await armazem.apagar(descartaveis);
    } catch { /* sem IndexedDB: nada a varrer */ }
  }

  async function guardar(usuarioId, auditoriaId, areaId, painel) {
    if (!usuarioId) return;
    try {
      await armazem.gravar(
        chaveDoPainel({ usuarioId, auditoriaId, areaId }),
        registroDoPainel({ usuarioId, painel, agora: agora() }),
      );
    } catch { /* sem IndexedDB: a contagem segue só online, como antes */ }
    await varrer(usuarioId);
  }

  async function ler(usuarioId, auditoriaId, areaId) {
    if (!usuarioId) return null;
    let painel = null;
    try {
      const registro = await armazem.ler(chaveDoPainel({ usuarioId, auditoriaId, areaId }));
      if (registroServe(registro, { usuarioId, agora: agora() })) painel = registro.painel;
    } catch { /* sem IndexedDB */ }
    await varrer(usuarioId);
    return painel;
  }

  /**
   * Resposta do servidor; se o acesso falhar (ou o servidor não responder em `esperaMaximaMs`
   * e houver painel válido deste usuário), o guardado. Sem painel guardado, segue esperando o
   * servidor: o prazo só conta como "rede morta" quando existe o que mostrar no lugar.
   */
  async function obter(auditoriaId, areaId, buscar) {
    const usuarioId = usuarioAtual();
    const requisicao = Promise.resolve().then(buscar).then((painel) => {
      if (painel) guardar(usuarioId, auditoriaId, areaId, painel);
      return painel;
    });
    let timer;
    const demorou = new Promise((resolver) => { timer = setTimeout(() => resolver(DEMOROU), esperaMaximaMs); });
    try {
      const resultado = await Promise.race([requisicao, demorou]);
      if (resultado !== DEMOROU) return resultado;
      const guardado = await ler(usuarioId, auditoriaId, areaId);
      if (!guardado) return await requisicao;
      requisicao.catch(() => {}); // a resposta tardia, se vier, só atualiza o guardado
      return guardado;
    } catch (erro) {
      if (!erroPermiteCache(erro)) throw erro;
      const guardado = await ler(usuarioId, auditoriaId, areaId);
      if (!guardado) throw erro;
      return guardado;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Busca no servidor e renova a cópia guardada, sem cair no guardado: quem chama quer o dado de agora. */
  async function atualizar(auditoriaId, areaId, buscar) {
    const usuarioId = usuarioAtual();
    const painel = await buscar();
    if (painel) guardar(usuarioId, auditoriaId, areaId, painel);
    return painel;
  }

  /** Logout, sessão encerrada ou outro usuário entrando: nada do painel de ninguém fica no aparelho. */
  async function limpar() {
    try {
      const chaves = await armazem.chaves(PREFIXO_PAINEL);
      if (chaves.length) await armazem.apagar(chaves);
    } catch { /* sem IndexedDB: não há o que limpar */ }
  }

  return {
    obterPainel: obter,
    atualizarPainel: atualizar,
    /** Lista de setores + progresso por área (tela `/setores`), mesma regra do painel. */
    obterSetores: (auditoriaId, buscar) => obter(auditoriaId, 'setores', buscar),
    limpar,
  };
}

const padrao = criarPainelCache();
export default padrao;
