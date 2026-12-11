import env from '../../config/env.js';
import mockDriver from './drivers/mockDriver.js';
import httpDriver from './drivers/httpDriver.js';
import smtpDriver from './drivers/smtpDriver.js';
import { enderecoDeTeste } from './enderecoDeTeste.js';

/**
 * Seleção do driver de e-mail por ambiente — mesmo desenho de
 * `services/erp/erpDriver.js`: o chamador (`canalWorker`) só conhece o
 * contrato `enviar({ destinatario, assunto, corpo })`, nunca o driver
 * concreto. Trocar `mock` por `http` ou `smtp` quando o provedor de e-mail for
 * definido não muda o service.
 *
 * `http` fala com provedor transacional via REST; `smtp` fala com um servidor
 * de e-mail comum (`MAIL_*`). Os dois coexistem porque atendem realidades
 * diferentes, e qual delas o cliente vai usar ainda não foi decidido.
 */
const drivers = { mock: mockDriver, http: httpDriver, smtp: smtpDriver };

/**
 * Driver de provedor real (`smtp`, `http`) com a trava de endereço de teste: domínio
 * reservado (`@exemplo.local`, `@local.test`…) nunca chega ao provedor. Os testes e a
 * demonstração usam esses endereços; entregá-los de verdade só gera devolução
 * ("Mail Delivery Subsystem") na caixa do remetente. O worker trata o retorno
 * `{ descartar }` como "sem para onde entregar" (DESCARTADA, sem retry). O `mock`
 * segue entregando a todos, que é o que os testes de integração observam.
 */
export function comTravaDeEnderecoDeTeste(driver) {
  return {
    ...driver,
    enviar: async (mensagem) => (enderecoDeTeste(mensagem.destinatario)
      ? { descartar: 'Endereço de domínio reservado (teste): não entregue.', motivoCodigo: 'SEM_CONTATO' }
      : driver.enviar(mensagem)),
  };
}

const escolhido = drivers[env.EMAIL_DRIVER] ?? mockDriver;
export const emailDriver = escolhido === mockDriver ? mockDriver : comTravaDeEnderecoDeTeste(escolhido);

export default emailDriver;
