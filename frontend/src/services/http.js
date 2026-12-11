import { sessao } from './sessao.js';
import { classificarRefresh, recuoRefreshMs } from './politicaDeRefresh.js';

/**
 * Cliente HTTP.
 *
 * Duas responsabilidades que justificam existir em vez de chamar `fetch` solto:
 *
 * 1. Renovação transparente do access token. Quando a API devolve 401, a
 *    requisição é repetida uma vez após o refresh — o usuário não é derrubado
 *    a cada 15 minutos no meio de uma contagem.
 *
 *    Só um 401/403 DO PRÓPRIO REFRESH (token inválido, expirado, reaproveitado)
 *    encerra a sessão. 503, 429, queda de rede ou timeout no refresh são
 *    passageiros: a sessão e os tokens ficam, a requisição original recebe o
 *    erro, e novas renovações esperam um recuo crescente (`politicaDeRefresh`)
 *    em vez de martelar um servidor que já está mal. Este módulo é o único
 *    dono do refresh: nenhum outro ponto do app o chama.
 *
 * 2. Fila de renovação. Se cinco requisições receberem 401 ao mesmo tempo,
 *    apenas UMA renova; as outras aguardam o mesmo resultado. Sem isso, cinco
 *    refreshes concorrentes rotacionam o token em cadeia e a detecção de reuso
 *    do servidor derruba a sessão inteira.
 */

const BASE = '/api/v1';

let renovacaoEmCurso = null;
let falhasDeRefresh = 0;
let refreshBloqueadoAte = 0;
let ultimoErroDeRefresh = null;
const TIMEOUT_REFRESH_MS = 15_000;

// Voltou a rede: o recuo não tem mais por que esperar.
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { refreshBloqueadoAte = 0; });
}

export class ErroHttp extends Error {
  constructor({ status, codigo, mensagem, detalhes, requestId, origem }) {
    // `message` é o canal técnico (console, stack); `mensagem` é o texto do
    // servidor destinado ao usuário. Eram a mesma coisa por engano: a classe
    // só chamava super(mensagem) e nunca guardava `this.mensagem`, então todo
    // `erro.mensagem` da aplicação lia undefined — a tela de login chegava a
    // imprimir "undefined" no lugar de "E-mail ou senha incorretos.".
    super(mensagem ?? `HTTP ${status} (${codigo})`);
    this.name = 'ErroHttp';
    this.status = status;
    this.codigo = codigo;
    this.mensagem = mensagem ?? null;
    this.detalhes = detalhes;
    this.requestId = requestId;
    // 'refresh' = o erro é da renovação do token, não da requisição (nunca vira recusa de dado).
    this.origem = origem ?? null;
  }

  /** Falha de rede, não resposta de erro do servidor. */
  get ehRede() {
    return this.status === 0;
  }
}

/**
 * O refresh é assíncrono: se a sessão trocou de dono enquanto se esperava por
 * ele, o token novo é de OUTRA pessoa e a requisição (uma leitura de contagem,
 * por exemplo) subiria no nome errado. Aborta antes de enviar.
 */
function conferirUsuario(usuarioEsperado) {
  if (usuarioEsperado === undefined || usuarioEsperado === null) return;
  const atual = sessao.usuario?.id;
  if (atual === undefined || atual === null || String(atual) !== String(usuarioEsperado)) {
    throw new ErroHttp({
      status: 0, codigo: 'SESSAO_TROCOU', mensagem: 'A sessão mudou durante o envio.', origem: 'refresh',
    });
  }
}

async function executar(caminho, opcoes = {}, { repetir = true } = {}) {
  const { corpo, autenticar = true, usuarioEsperado, ...resto } = opcoes;

  const headers = new Headers(resto.headers ?? {});
  headers.set('Accept', 'application/json');

  let body = resto.body;
  if (corpo !== undefined) {
    if (corpo instanceof FormData) {
      body = corpo; // deixa o browser definir o boundary do multipart
    } else {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(corpo);
    }
  }

  // Depois de recarregar a página o access token (só em memória) não existe,
  // mas o refresh token sim: renova ANTES em vez de mandar a requisição sem
  // credencial, levar 401 e renovar depois — o 401 de toda recarga sujava o
  // console e custava uma ida ao servidor a mais.
  if (autenticar && !sessao.accessToken && sessao.refreshToken) {
    const renovacao = await renovarUmaVez();
    // Sem token e sem como renová-lo agora: mandar a requisição só devolveria
    // 401. O erro real (401 do refresh, 503, sem conexão) é o que a tela precisa ver.
    if (renovacao.resultado !== 'ok') throw renovacao.erro;
  }
  conferirUsuario(usuarioEsperado);

  const token = sessao.accessToken;
  if (autenticar && token) headers.set('Authorization', `Bearer ${token}`);

  let resposta;
  try {
    resposta = await fetch(`${BASE}${caminho}`, { ...resto, headers, body });
  } catch (erro) {
    throw new ErroHttp({
      status: 0,
      codigo: 'SEM_CONEXAO',
      mensagem: 'Sem conexão com o servidor.',
      detalhes: { causa: erro.message },
    });
  }

  if (resposta.status === 401 && autenticar && repetir && sessao.refreshToken) {
    const renovacao = await renovarUmaVez();
    if (renovacao.resultado === 'ok') {
      conferirUsuario(usuarioEsperado);
      return executar(caminho, opcoes, { repetir: false });
    }
    // 'invalida': a sessão já foi encerrada por `renovarUmaVez` e o 401 segue
    // abaixo. 'transitoria': a sessão continua; quem chamou recebe o erro do
    // refresh (503, sem conexão...), não um 401 que pareceria logout.
    if (renovacao.resultado === 'transitoria') throw renovacao.erro;
  }

  if (resposta.status === 204) return null;

  // 304 não é erro: é o servidor confirmando que o que está em cache continua
  // valendo. Quem usa ETag (o catálogo offline) trata `null` como "nada mudou".
  if (resposta.status === 304) return null;

  const texto = await resposta.text();
  const dados = texto ? seguroJson(texto) : null;

  if (!resposta.ok) {
    // Sem corpo JSON da API (502/504 do nginx, HTML de proxy, resposta vazia)
    // não existe mensagem para o usuário: `Erro 502` seria só o status cru na
    // tela. Quem exibe resolve o texto por `codigo`/`status` em erros.js.
    if (!dados?.error?.mensagem) {
      registrarNoConsole(resposta, texto);
    }

    // Senha provisória pendente: o servidor só atende a troca de senha. Quem escuta o evento
    // (main.js) leva o usuário até lá; o erro segue para quem chamou, que está sendo desmontado.
    if (resposta.status === 403 && dados?.error?.codigo === 'SENHA_PROVISORIA_PENDENTE') {
      sessao.dispatchEvent(new CustomEvent('sessao:senha-provisoria'));
    }

    throw new ErroHttp({
      status: resposta.status,
      codigo: dados?.error?.codigo ?? 'ERRO_DESCONHECIDO',
      mensagem: dados?.error?.mensagem ?? null,
      detalhes: dados?.error?.detalhes,
      requestId: resposta.headers.get('x-request-id'),
    });
  }

  return dados;
}

/**
 * Resposta de erro sem corpo da API: o detalhe técnico é útil para quem
 * depura, então vai para o console — nunca para a tela.
 */
function registrarNoConsole(resposta, texto) {
  console.error(
    `[http] ${resposta.status} ${resposta.url} sem corpo de erro da API`,
    texto ? texto.slice(0, 500) : '(resposta vazia)',
  );
}

function seguroJson(texto) {
  try {
    return JSON.parse(texto);
  } catch {
    return null;
  }
}

/**
 * Garante uma única renovação concorrente. Devolve `{ resultado, erro }` com
 * resultado 'ok' | 'invalida' (sessão encerrada aqui) | 'transitoria'.
 */
function renovarUmaVez() {
  if (renovacaoEmCurso) return renovacaoEmCurso;

  // Dentro do recuo de uma falha transitória não se tenta de novo: devolve a
  // mesma falha, sem ir ao servidor.
  if (ultimoErroDeRefresh && Date.now() < refreshBloqueadoAte) {
    return Promise.resolve({ resultado: 'transitoria', erro: ultimoErroDeRefresh });
  }

  renovacaoEmCurso = (async () => {
    try {
      const dados = await executar(
        '/auth/refresh',
        {
          method: 'POST',
          corpo: { refresh_token: sessao.refreshToken },
          autenticar: false,
          signal: AbortSignal.timeout(TIMEOUT_REFRESH_MS),
        },
        { repetir: false },
      );
      sessao.salvar(dados);
      falhasDeRefresh = 0;
      refreshBloqueadoAte = 0;
      ultimoErroDeRefresh = null;
      return { resultado: 'ok', erro: null };
    } catch (erro) {
      const resultado = classificarRefresh({ status: erro.status ?? 0 });
      if (resultado === 'invalida') {
        if (erro instanceof ErroHttp) erro.origem = 'refresh';
        falhasDeRefresh = 0;
        refreshBloqueadoAte = 0;
        ultimoErroDeRefresh = null;
        sessao.encerrar('EXPIRADA');
      } else {
        falhasDeRefresh += 1;
        refreshBloqueadoAte = Date.now() + recuoRefreshMs(falhasDeRefresh);
        // O erro que sai daqui NUNCA carrega um 4xx do refresh (400/404/422...):
        // quem enviava dados leria isso como recusa do dado. Vira indisponibilidade.
        const s = erro instanceof ErroHttp ? erro.status : 0;
        ultimoErroDeRefresh = new ErroHttp({
          status: s === 0 || s >= 500 || s === 429 ? s : 503,
          codigo: s === 0 ? 'SEM_CONEXAO' : 'REFRESH_INDISPONIVEL',
          mensagem: s === 0 ? 'Sem conexão com o servidor.' : 'Não foi possível renovar a sessão agora.',
          origem: 'refresh',
        });
      }
      return { resultado: resultado === 'ok' ? 'transitoria' : resultado, erro: ultimoErroDeRefresh ?? erro };
    } finally {
      renovacaoEmCurso = null;
    }
  })();

  return renovacaoEmCurso;
}

export const http = {
  get: (caminho, opcoes) => executar(caminho, { ...opcoes, method: 'GET' }),
  post: (caminho, corpo, opcoes) => executar(caminho, { ...opcoes, method: 'POST', corpo }),
  put: (caminho, corpo, opcoes) => executar(caminho, { ...opcoes, method: 'PUT', corpo }),
  patch: (caminho, corpo, opcoes) => executar(caminho, { ...opcoes, method: 'PATCH', corpo }),
  delete: (caminho, opcoes) => executar(caminho, { ...opcoes, method: 'DELETE' }),
};

/** Monta querystring ignorando valores vazios. */
export function comQuery(caminho, params = {}) {
  const busca = new URLSearchParams();
  for (const [chave, valor] of Object.entries(params)) {
    if (valor === undefined || valor === null || valor === '') continue;
    busca.set(chave, String(valor));
  }
  const qs = busca.toString();
  return qs ? `${caminho}?${qs}` : caminho;
}

export default http;
