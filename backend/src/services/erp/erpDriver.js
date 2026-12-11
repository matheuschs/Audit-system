import env from '../../config/env.js';
import mockDriver from './drivers/mockDriver.js';
import httpDriver from './drivers/httpDriver.js';

/**
 * Seleção do driver de ERP por ambiente — mesmo desenho de `config/storage.js`
 * (driver local/S3): o chamador (erpSaldoService/erpMovimentacaoService) não
 * conhece o driver concreto, só o contrato `buscarSaldo`/`buscarMovimentacoes`.
 * Trocar `mock` por `http` quando o ERP real chegar não muda nenhum service.
 */
const drivers = { mock: mockDriver, http: httpDriver };

export const erpDriver = drivers[env.ERP_DRIVER] ?? mockDriver;

export default erpDriver;
