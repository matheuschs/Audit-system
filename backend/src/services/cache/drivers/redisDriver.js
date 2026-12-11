import Redis from 'ioredis';
import env from '../../../config/env.js';
import { getLogger } from '../../../config/logger.js';

/**
 * Driver real (`CACHE_DRIVER=redis`) — para quando o cliente tiver
 * Redis de verdade em produção (ex.: múltiplas réplicas do backend atrás de
 * um load balancer, onde o driver `memory` de cada réplica cacheia
 * separadamente e não ajuda tanto). Não foi possível testar contra um Redis
 * de verdade nesta máquina de desenvolvimento (sem Redis nem Docker
 * instalados) — mesma situação do driver HTTP de ERP e do driver HTTP de
 * e-mail: escrito e revisado, não validado contra o serviço externo real.
 * O contrato é idêntico ao `memoryDriver`, e é esse contrato que os testes
 * deste projeto exercitam (contra o driver `memory`, o padrão).
 *
 * Regra que vale para os quatro métodos: cache nunca pode ser motivo de uma
 * página de dashboard quebrar. Toda falha aqui é engolida — `get` que falha
 * vira "cache miss" (a consulta real ao Postgres assume, mais lenta mas
 * correta); `set`/`del`/`delPorPrefixo` que falham só deixam de cachear,
 * nunca propagam erro para quem chamou.
 */

let cliente = null;

function obterCliente() {
  if (!cliente) {
    cliente = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      // Uma tentativa: se o Redis está fora do ar, falha rápido e cai no
      // Postgres — não vale a pena o dashboard esperar retry de conexão.
      maxRetriesPerRequest: 1,
    });
    cliente.on('error', (erro) => getLogger().warn({ erro }, 'cache redis: erro de conexão'));
  }
  return cliente;
}

async function get(chave) {
  try {
    return await obterCliente().get(chave);
  } catch {
    return null;
  }
}

async function set(chave, valor, ttlSegundos) {
  try {
    await obterCliente().set(chave, valor, 'EX', ttlSegundos);
  } catch {
    /* best-effort — ver comentário no topo do arquivo */
  }
}

async function del(chave) {
  try {
    await obterCliente().del(chave);
  } catch {
    /* best-effort */
  }
}

async function delPorPrefixo(prefixo) {
  try {
    const stream = obterCliente().scanStream({ match: `${prefixo}*`, count: 100 });
    for await (const chaves of stream) {
      if (chaves.length) await obterCliente().del(...chaves);
    }
  } catch {
    /* best-effort */
  }
}

export default { nome: 'redis', get, set, del, delPorPrefixo };
