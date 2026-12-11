/**
 * Encaminha rejeições de handlers async para o errorHandler.
 *
 * O Express 4 não captura promises rejeitadas: sem este wrapper, um `await`
 * que falha derruba a requisição em timeout silencioso em vez de retornar erro.
 */
export function asyncHandler(fn) {
  return function handler(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export default asyncHandler;
