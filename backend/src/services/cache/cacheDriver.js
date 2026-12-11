import env from '../../config/env.js';
import memoryDriver from './drivers/memoryDriver.js';
import redisDriver from './drivers/redisDriver.js';

/**
 * Seleção do driver de cache por ambiente — mesmo desenho de
 * `services/erp/erpDriver.js` e `services/notificacao/emailDriver.js`: quem
 * chama (`cacheService`) só conhece o contrato `get/set/del/delPorPrefixo`,
 * nunca o driver concreto. `redisDriver.js` importa `ioredis`, mas só
 * conecta de verdade se `CACHE_DRIVER=redis` de fato chamar um dos métodos
 * (`obterCliente()` é preguiçoso) — com o padrão `memory`, nada de rede
 * acontece.
 */
const drivers = { memory: memoryDriver, redis: redisDriver };

export const cacheDriver = drivers[env.CACHE_DRIVER] ?? memoryDriver;

export default cacheDriver;
