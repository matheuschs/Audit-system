import appStore from '../core/store.js';
import { registrarUltimoUsuario } from './offline/politicaDeEnvio.js';

/**
 * Sessão do usuário.
 *
 * O access token fica apenas em memória — não sobrevive ao reload, e por isso
 * não é alcançável por script de terceiro que leia o storage. O refresh token
 * fica em `localStorage` ou `sessionStorage`, porque o auditor precisa
 * continuar autenticado depois de a tela bloquear ou o navegador ser fechado
 * no meio da contagem.
 *
 * "Lembrar de mim" decide QUAL storage: marcado, `localStorage` (sobrevive a
 * fechar o navegador — comportamento padrão até aqui); desmarcado,
 * `sessionStorage` (cai ao fechar a aba/navegador, como um terminal de loja
 * compartilhado exige). Em nenhum dos dois casos isso muda o TTL do token no
 * servidor — é só onde o refresh token vive neste aparelho.
 *
 * O compromisso é deliberado: refresh token é de uso único, rotativo, com
 * detecção de reuso no servidor e vida curta (um turno de trabalho).
 */

const CHAVE_REFRESH = 'sl.refresh_token';
const CHAVE_USUARIO = 'sl.usuario';
// Permissões e vínculos do último login ou /auth/me: servem só para o boot SEM REDE abrir a
// rota certa (mostrar/esconder controles). Quem decide de verdade é o servidor, a cada chamada.
const CHAVE_ACESSO = 'sl.acesso';
const CHAVE_LEMBRAR = 'sl.lembrar';

class Sessao extends EventTarget {
  #accessToken = null;

  get accessToken() {
    return this.#accessToken;
  }

  get refreshToken() {
    return leitura(CHAVE_REFRESH, storageAtivo());
  }

  get autenticado() {
    return Boolean(this.#accessToken || this.refreshToken);
  }

  get usuario() {
    return appStore.get('usuario');
  }

  /** Persiste o resultado de /auth/login ou /auth/refresh. */
  salvar(dados, { lembrar } = {}) {
    this.#accessToken = dados.access_token;

    // Só grava a escolha de "lembrar de mim" quando ela vem explícita (o
    // login manda; o refresh silencioso, não) — assim uma renovação em
    // background nunca reseta a preferência que o usuário já marcou. '0' e
    // '1' explícitos, nunca ausência: ausência de chave tem que continuar
    // significando "localStorage" (ver storageAtivo), para não deslogar
    // quem já tinha sessão salva antes desta mudança existir.
    if (lembrar !== undefined) escrita(CHAVE_LEMBRAR, lembrar ? '1' : '0', localStorage);
    const storage = storageAtivo();

    escrita(CHAVE_REFRESH, dados.refresh_token, storage);

    if (dados.usuario) {
      escrita(CHAVE_USUARIO, JSON.stringify(dados.usuario), storage);
      escrita(CHAVE_ACESSO, JSON.stringify({
        permissoes: dados.permissoes ?? [], vinculos: dados.vinculos ?? [],
      }), storage);
      registrarUltimoUsuario(dados.usuario.id);
      appStore.set({
        usuario: dados.usuario,
        permissoes: dados.permissoes ?? [],
        vinculos: dados.vinculos ?? [],
      });
    }

    this.dispatchEvent(new CustomEvent('sessao:atualizada'));
  }

  /** Restaura o que der do storage — o access token vem do refresh. */
  restaurar() {
    const bruto = leitura(CHAVE_USUARIO, storageAtivo());
    if (bruto) {
      try {
        const usuario = JSON.parse(bruto);
        registrarUltimoUsuario(usuario?.id);
        appStore.set({ usuario });
      } catch {
        escrita(CHAVE_USUARIO, null, storageAtivo());
      }
    }
    const acesso = leitura(CHAVE_ACESSO, storageAtivo());
    if (acesso) {
      try {
        const { permissoes, vinculos } = JSON.parse(acesso);
        appStore.set({ permissoes: permissoes ?? [], vinculos: vinculos ?? [] });
      } catch {
        escrita(CHAVE_ACESSO, null, storageAtivo());
      }
    }
    return Boolean(this.refreshToken);
  }

  /** Guarda o acesso confirmado pelo servidor (/auth/me) para o próximo boot sem rede. */
  guardarAcesso({ usuario, permissoes, vinculos }) {
    const storage = storageAtivo();
    if (usuario) escrita(CHAVE_USUARIO, JSON.stringify(usuario), storage);
    escrita(CHAVE_ACESSO, JSON.stringify({
      permissoes: permissoes ?? [], vinculos: vinculos ?? [],
    }), storage);
    if (usuario) registrarUltimoUsuario(usuario.id);
    appStore.set({ usuario, permissoes, vinculos });
  }

  encerrar(motivo = 'LOGOUT') {
    this.#accessToken = null;
    escrita(CHAVE_REFRESH, null, localStorage);
    escrita(CHAVE_REFRESH, null, sessionStorage);
    escrita(CHAVE_USUARIO, null, localStorage);
    escrita(CHAVE_USUARIO, null, sessionStorage);
    escrita(CHAVE_ACESSO, null, localStorage);
    escrita(CHAVE_ACESSO, null, sessionStorage);
    escrita(CHAVE_LEMBRAR, null, localStorage);
    appStore.set({ usuario: null, permissoes: [], vinculos: [] });
    this.dispatchEvent(new CustomEvent('sessao:encerrada', { detail: { motivo } }));
  }

  /** Verificação de permissão no cliente — apenas para esconder controles. */
  pode(codigo) {
    const permissoes = appStore.get('permissoes') ?? [];
    const vinculos = appStore.get('vinculos') ?? [];
    if (vinculos.some((v) => v.perfil === 'ADMIN')) return true;
    return permissoes.includes(codigo);
  }

  temPerfil(codigo) {
    return (appStore.get('vinculos') ?? []).some((v) => v.perfil === codigo);
  }

  /**
   * Só enxerga a PRÓPRIA loja: todos os vínculos são com escopo de loja (o Gestor de
   * Loja). Serve para esconder o que só faz sentido para quem vê a rede — o servidor
   * já recorta os dados pelo escopo, isto só tira os controles que não se aplicam.
   */
  soDaPropriaLoja() {
    const vinculos = appStore.get('vinculos') ?? [];
    return vinculos.length > 0 && vinculos.every((v) => v.escopo_tipo === 'LOJA');
  }
}

// localStorage/sessionStorage podem lançar em modo privado ou com cookies
// bloqueados; nesses casos a sessão simplesmente não persiste entre reloads.
function leitura(chave, storage) {
  try {
    return storage.getItem(chave);
  } catch {
    return null;
  }
}

function escrita(chave, valor, storage) {
  try {
    if (valor === null) storage.removeItem(chave);
    else storage.setItem(chave, valor);
  } catch {
    /* ambiente sem storage: segue apenas em memória */
  }
}

/**
 * Qual storage usar para ler/gravar o refresh token e o usuário, conforme a
 * preferência salva no login. `localStorage` é o padrão sempre que a
 * preferência não foi explicitamente desmarcada (`'0'`) — inclusive quando a
 * chave nunca foi gravada, porque era o comportamento único do app antes de
 * "lembrar de mim" existir, e uma sessão já salva por quem nunca viu esse
 * checkbox não pode virar logout só por isto ter sido adicionado depois.
 */
function storageAtivo() {
  return leitura(CHAVE_LEMBRAR, localStorage) === '0' ? sessionStorage : localStorage;
}

export const sessao = new Sessao();
export default sessao;
