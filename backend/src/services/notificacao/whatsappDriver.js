import env from '../../config/env.js';
import whatsappMockDriver from './drivers/whatsappMockDriver.js';
import whatsappHttpDriver from './drivers/whatsappHttpDriver.js';
import whatsappEvolutionDriver from './drivers/whatsappEvolutionDriver.js';

/**
 * Seleção do driver de WhatsApp por ambiente — mesmo desenho de `emailDriver.js`
 * e `services/erp/erpDriver.js`: quem envia (`canalWorker`) só conhece o
 * contrato `enviar({ destinatario, corpo })`, nunca o driver concreto. Trocar
 * `mock` por `http`/`evolution` quando o provedor for contratado não muda
 * service nenhum. `evolution` é o provedor oficial da empresa.
 */
const drivers = {
  mock: whatsappMockDriver,
  http: whatsappHttpDriver,
  evolution: whatsappEvolutionDriver,
};

export const whatsappDriver = drivers[env.WHATSAPP_DRIVER] ?? whatsappMockDriver;

export default whatsappDriver;
