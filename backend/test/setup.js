/**
 * Carregado com `--import` antes de qualquer teste.
 *
 * Duas responsabilidades:
 *
 * 1. Silenciar o logger. A saída estruturada do pino a cada requisição
 *    afogaria o relatório e esconderia a falha real. Defina LOG_LEVEL_TESTE
 *    para investigar um teste específico.
 *
 * 2. Preencher variáveis de ambiente ausentes com valores de espaço
 *    reservado. Testes unitários são de funções puras, mas a cadeia de
 *    imports chega em `config/env.js`, que derruba o processo sem
 *    configuração. Com isto, `npm run test:unit` roda em qualquer máquina —
 *    inclusive em CI sem banco — sem precisar de um .env.
 *
 * Os valores reais, quando existem, vêm do --env-file e têm precedência:
 * `??=` só preenche o que estiver faltando.
 */

process.env.LOG_LEVEL = process.env.LOG_LEVEL_TESTE ?? 'silent';

process.env.NODE_ENV ??= 'test';

// Teste nunca envia mensagem de verdade. O .env de desenvolvimento pode trazer
// EMAIL_DRIVER=smtp com credencial real (e `--env-file` tem precedência sobre o
// `??=` abaixo), e o worker do outbox usa o driver do ambiente: sem isto, um
// teste que processe a fila mandaria e-mail para o endereço que estiver no banco.
process.env.EMAIL_DRIVER = 'mock';
process.env.WHATSAPP_DRIVER = 'mock';
// O limite geral (300 req/min por usuário no .env) não é o que os testes
// exercitam, e arquivos que fazem centenas de chamadas com o mesmo admin —
// `desempenho.test.js` — passavam a receber 429 conforme a máquina fica mais
// rápida. Os limites específicos (login, scans, export) continuam valendo.
process.env.RATE_LIMIT_MAX = '1000000';
// push.test.js usa endpoints fictícios; os hosts reais dos navegadores já são aceitos.
process.env.PUSH_ENDPOINT_HOSTS_EXTRA = 'push.exemplo.local';
process.env.DATABASE_HOST ??= '127.0.0.1';
process.env.DATABASE_NAME ??= 'stocklens_teste';
process.env.DATABASE_USER ??= 'teste';
process.env.DATABASE_PASSWORD ??= 'teste';
// Comprimento mínimo exigido pelo schema; não é segredo real e não conecta
// a lugar nenhum — testes de integração usam os valores do .env.
process.env.JWT_SECRET ??= 'apenas-para-testes-unitarios-nao-e-um-segredo-real-1';
process.env.JWT_REFRESH_SECRET ??= 'apenas-para-testes-unitarios-nao-e-um-segredo-real-2';
