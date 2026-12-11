import http from '../http.js';

export function chavePublica() {
  return http.get('/push/chave-publica');
}

export function inscrever(subscription) {
  return http.post('/push/subscricoes', subscription);
}

export function cancelar(endpoint) {
  return http.delete('/push/subscricoes', { corpo: { endpoint } });
}

export default { chavePublica, inscrever, cancelar };
