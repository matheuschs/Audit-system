/**
 * Bloqueio de login por tentativas erradas, chaveado por E-MAIL + IP.
 *
 * Por que não por conta (como era, em `usuarios.tentativas_login`): bloquear a conta fazia de
 * "5 senhas erradas" uma arma — qualquer pessoa travava o ADMIN por 15 min — e a 6ª resposta
 * (`CONTA_BLOQUEADA`) só existia para e-mail cadastrado, o que enumerava usuários. Aqui o contador
 * é o mesmo para e-mail existente ou não (não há linha no banco para quem não existe), e o
 * bloqueio vale só para o IP que errou: o dono, de outro IP, segue entrando.
 *
 * Em memória e por processo, como os limitadores de `middlewares/rateLimit.js` (o IP+e-mail de lá
 * também é por processo); reiniciar o serviço zera os contadores. Quem testa senhas em muitas
 * contas ou IPs é contido por esses limitadores e pelo custo do bcrypt.
 *
 * Teto global por E-MAIL: o bloqueio por e-mail+IP não alcança quem ataca UMA conta a partir de
 * muitos IPs. Por isso há um segundo contador, só por e-mail (somando todos os IPs). Passado o
 * limiar (`LOGIN_ATRASO_LIMIAR_FALHAS` falhas na janela), toda tentativa para aquele e-mail ganha
 * um ATRASO progressivo (1 s, 2 s, 4 s... até `LOGIN_ATRASO_MAX_MS`). Não bloqueia ninguém — o dono
 * com a senha certa entra, só mais devagar — e é igual para e-mail existente ou não. O alerta
 * agregado é entregue uma vez por janela (`alertaPendente`).
 *
 * Os dois Maps têm teto DURO: ao passar de `LIMITE_ENTRADAS`, descarta-se o mais antigo por ordem de
 * inserção, e e-mail/IP são truncados para a chave não crescer com o que o cliente mandar.
 */
import env from '../../config/env.js';

export const MAX_TENTATIVAS = 5;
export const BLOQUEIO_MS = 15 * 60 * 1000;
export const LIMITE_ENTRADAS = 50_000;
export const LIMIAR_ATRASO = env.LOGIN_ATRASO_LIMIAR_FALHAS;
export const ATRASO_MAX_MS = env.LOGIN_ATRASO_MAX_MS;
const ATRASO_BASE_MS = 1000;
const MAX_EMAIL = 254;
const MAX_IP = 64;

/** chave → { falhas, desde, bloqueadoAte } */
const entradas = new Map();
/** e-mail → { falhas, desde, alertado } — todos os IPs somados */
const porEmail = new Map();

const normalizar = (email) => String(email).trim().toLowerCase().slice(0, MAX_EMAIL);
const chave = (email, ip) => `${normalizar(email)}|${String(ip ?? '').slice(0, MAX_IP)}`;

/** Insere no fim e, passando do teto, descarta o mais antigo (ordem de inserção do Map). */
function inserir(mapa, k, valor) {
  mapa.delete(k);
  mapa.set(k, valor);
  while (mapa.size > LIMITE_ENTRADAS) mapa.delete(mapa.keys().next().value);
}

function viva(e, agora) {
  return e.bloqueadoAte > agora || (e.bloqueadoAte === 0 && agora - e.desde < BLOQUEIO_MS);
}

export function estaBloqueado(email, ip) {
  const e = entradas.get(chave(email, ip));
  return Boolean(e && e.bloqueadoAte > Date.now());
}

/** Conta uma falha; devolve quantas o par e-mail+IP já tem na janela. */
export function registrarFalha(email, ip) {
  const agora = Date.now();
  const k = chave(email, ip);
  let e = entradas.get(k);
  if (!e || !viva(e, agora)) {
    e = { falhas: 0, desde: agora, bloqueadoAte: 0 };
    inserir(entradas, k, e);
  }
  e.falhas += 1;
  if (e.falhas >= MAX_TENTATIVAS) e.bloqueadoAte = agora + BLOQUEIO_MS;

  const m = normalizar(email);
  let g = porEmail.get(m);
  if (!g || agora - g.desde >= BLOQUEIO_MS) {
    g = { falhas: 0, desde: agora, alertado: false };
    inserir(porEmail, m, g);
  }
  g.falhas += 1;
  return e.falhas;
}

/** Atraso (ms) a impor a toda tentativa de login deste e-mail; 0 abaixo do limiar. */
export function atrasoMs(email) {
  const g = porEmail.get(normalizar(email));
  if (!g || Date.now() - g.desde >= BLOQUEIO_MS || g.falhas < LIMIAR_ATRASO) return 0;
  const excesso = g.falhas - LIMIAR_ATRASO;
  return Math.min(ATRASO_MAX_MS, ATRASO_BASE_MS * 2 ** Math.min(excesso, 20));
}

/** Devolve o total de falhas somadas na primeira vez que o limiar é passado na janela; senão 0. */
export function alertaPendente(email) {
  const g = porEmail.get(normalizar(email));
  if (!g || g.alertado || g.falhas < LIMIAR_ATRASO) return 0;
  g.alertado = true;
  return g.falhas;
}

export function limpar(email, ip) {
  entradas.delete(chave(email, ip));
}

export const tamanho = () => entradas.size;
export const tamanhoGlobal = () => porEmail.size;

export function limparTudo() {
  entradas.clear();
  porEmail.clear();
}

export default {
  MAX_TENTATIVAS,
  BLOQUEIO_MS,
  estaBloqueado,
  registrarFalha,
  atrasoMs,
  alertaPendente,
  limpar,
  limparTudo,
  tamanho,
  tamanhoGlobal,
};
