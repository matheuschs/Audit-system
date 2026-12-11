/**
 * Validação das variáveis de ambiente no boot.
 *
 * Princípio: falhar rápido e alto. Um segredo ausente derruba a aplicação na
 * inicialização em vez de gerar um valor aleatório silencioso — que invalidaria
 * todas as sessões a cada restart e seria descoberto só em produção.
 */
import { z } from 'zod';

const bool = (padrao) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined ? padrao : v === 'true' || v === '1'));

const inteiro = (padrao, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? padrao : Number(v)))
    .pipe(z.number().int().min(min).max(max));

const segredo = z
  .string({ required_error: 'obrigatório' })
  .min(32, 'precisa de no mínimo 32 caracteres');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: inteiro(3000, { min: 1, max: 65535 }),
  API_BASE_URL: z.string().url().default('http://localhost:3000'),
  FRONTEND_URL: z.string().url().default('http://localhost:8080'),
  // URL pública usada nos links dos e-mails. Tem precedência sobre FRONTEND_URL
  // (que em desenvolvimento aponta para localhost).
  APP_PUBLIC_URL: z.string().url().optional(),
  TZ: z.string().default('America/Sao_Paulo'),

  DATABASE_HOST: z.string().min(1),
  DATABASE_PORT: inteiro(5432, { min: 1, max: 65535 }),
  DATABASE_NAME: z.string().min(1),
  DATABASE_USER: z.string().min(1),
  DATABASE_PASSWORD: z.string().min(1),
  DATABASE_SSL: bool(false),
  DATABASE_POOL_MAX: inteiro(20, { min: 1, max: 200 }),
  DATABASE_STATEMENT_TIMEOUT_MS: inteiro(30000, { min: 1000 }),

  JWT_SECRET: segredo,
  JWT_REFRESH_SECRET: segredo,
  JWT_ACCESS_EXPIRES: z.string().default('15m'),
  JWT_REFRESH_EXPIRES: z.string().default('8h'),
  BCRYPT_ROUNDS: inteiro(12, { min: 10, max: 15 }),

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_PATH: z.string().default('/app/uploads'),
  STORAGE_MAX_FILE_MB: inteiro(10, { min: 1, max: 200 }),

  // A confirmação da importação de usuários cria cada linha em sua própria
  // transação, de forma síncrona, dentro da mesma requisição HTTP (seção 44
  // do pedido: um usuário inválido não pode custar os demais, mas também não
  // há job/fila nesta primeira versão). 1000 linhas cobrem qualquer remessa
  // razoável de RH e mantêm a requisição dentro de segundos, não minutos.
  USUARIO_IMPORTACAO_MAX_LINHAS: inteiro(1000, { min: 10, max: 5000 }),

  // Mesmo raciocínio de USUARIO_IMPORTACAO_MAX_LINHAS: a confirmação cria
  // cada loja em sua própria transação, de forma síncrona, dentro da mesma
  // requisição HTTP. 1000 linhas cobrem qualquer remessa razoável de
  // expansão/abertura de lojas e mantêm a requisição em segundos, não minutos.
  LOJA_IMPORTACAO_MAX_LINHAS: inteiro(1000, { min: 10, max: 5000 }),

  // Tetos das importações de planilha (saldo, produtos, lojas, usuários): linhas
  // de dados por arquivo e tamanho do .xlsx DESCOMPACTADO. Ver utils/limitesImportacao.js.
  IMPORTACAO_MAX_LINHAS: inteiro(200000, { min: 100, max: 5000000 }),
  IMPORTACAO_XLSX_MAX_DESCOMPACTADO_MB: inteiro(200, { min: 1, max: 2048 }),

  // 'silent' desliga o logger — usado na execução de testes.
  LOG_LEVEL: z.enum(['silent', 'fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  RATE_LIMIT_WINDOW_MS: inteiro(60000, { min: 1000 }),
  RATE_LIMIT_MAX: inteiro(300, { min: 1 }),
  // Quantos proxies reversos há na frente da API. Dev: 1 (só o nginx do
  // frontend). Produção atrás do proxy de borda (stocklens_proxy): 2. Com valor
  // errado, req.ip vira o IP do proxy e o rate limit por IP passa a valer para todos.
  TRUST_PROXY_HOPS: inteiro(1, { min: 0, max: 5 }),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:8080')
    .transform((v) => v.split(',').map((o) => o.trim()).filter(Boolean)),

  // --- integração ERP (Fase 8+, seções 7 e 38) ------------------------------
  // 'mock' simula um ERP (dados de demonstração); 'http' fala com um ERP real
  // via REST. Trocar um pelo outro não muda nenhum service — só o driver.
  ERP_DRIVER: z.enum(['mock', 'http']).default('mock'),
  ERP_BASE_URL: z.string().url().optional(),
  ERP_API_KEY: z.string().optional(),
  ERP_TIMEOUT_MS: inteiro(10000, { min: 1000, max: 60000 }),
  ERP_SALDO_ENDPOINT: z.string().default('/saldo'),
  ERP_MOVIMENTACOES_ENDPOINT: z.string().default('/movimentacoes'),
  // O polling em si é sempre "ligado" no código; isto é o interruptor de
  // ambiente (não sobe processo nenhum em teste/CI). Já o "esta loja
  // participa?" é parâmetro de negócio (CHAVES.ERP_MOVIMENTACAO_TEMPO_REAL_HABILITADA),
  // resolvido por loja/regional como qualquer outro parâmetro do sistema.
  ERP_POLL_ENABLED: bool(false),
  ERP_POLL_INTERVAL_MS: inteiro(300000, { min: 30000 }),

  // --- notificações (Fase 8+, motor de eventos) -----------------------------
  // 'mock' registra a notificação e loga, sem enviar de verdade; 'http' fala
  // com um provedor de e-mail transacional genérico via REST (SendGrid,
  // Postmark, Mailgun...); 'smtp' fala com um servidor de e-mail comum, que é
  // o que uma empresa com domínio próprio já tem. Mesmo desenho do driver de
  // ERP: trocar não muda nenhum service, só este arquivo de configuração.
  EMAIL_DRIVER: z.enum(['mock', 'http', 'smtp']).default('mock'),
  EMAIL_HTTP_URL: z.string().url().optional(),
  EMAIL_HTTP_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default('StockLens <nao-responda@example.com>'),
  EMAIL_TIMEOUT_MS: inteiro(10000, { min: 1000, max: 60000 }),

  // SMTP (usadas só quando EMAIL_DRIVER=smtp).
  MAIL_HOST: z.string().optional(),
  MAIL_PORT: inteiro(587, { min: 1, max: 65535 }),
  // Ausente: assume TLS implícito só na porta 465 (o padrão do protocolo).
  // Alguns provedores expõem TLS implícito em porta não-padrão — por isso
  // esta variável existe para forçar o comportamento sem depender da porta.
  MAIL_SECURE: z.string().optional().transform((v) => (v === undefined ? undefined : v === 'true' || v === '1')),
  MAIL_USER: z.string().optional(),
  MAIL_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  MAIL_REPLY_TO: z.string().optional(),
  // Nome de exibição do remetente ("StockLens").
  // O endereço continua vindo só de MAIL_FROM — nenhum remetente no código.
  MAIL_FROM_NAME: z.string().optional(),

  // WhatsApp: mesma estrutura do e-mail, um provedor oficial atrás de um
  // contrato genérico. 'mock' por padrão — nenhuma mensagem paga sai de um
  // ambiente que não foi configurado de propósito para isso. 'evolution' é o
  // provedor oficial da empresa (Evolution API v2 — ver
  // drivers/whatsappEvolutionDriver.js e docs/notificacoes/evolution-api.md).
  WHATSAPP_DRIVER: z.enum(['mock', 'http', 'evolution']).default('mock'),
  WHATSAPP_HTTP_URL: z.string().url().optional(),
  WHATSAPP_HTTP_API_KEY: z.string().optional(),
  WHATSAPP_FROM: z.string().optional(),
  WHATSAPP_TIMEOUT_MS: inteiro(10000, { min: 1000, max: 60000 }),

  // Evolution API v2 (usadas só quando WHATSAPP_DRIVER=evolution).
  EVOLUTION_API_URL: z.string().url().optional(),
  EVOLUTION_API_KEY: z.string().optional(),
  EVOLUTION_INSTANCE: z.string().optional(),
  EVOLUTION_TIMEOUT_MS: inteiro(15000, { min: 1000, max: 60000 }),
  // Intervalo mínimo entre dois envios de WhatsApp, para não estourar o rate
  // limit do provedor (seção 111 do pedido) — usado pelo canalWorker.
  EVOLUTION_INTERVALO_MS: inteiro(1000, { min: 0, max: 60000 }),

  // Verificação de pendências roda de hora em hora por padrão: os gatilhos são
  // medidos em dias (ver CHAVES.NOTIFICACAO_DIAS_*), não faz sentido nenhum
  // checar com frequência de tempo real como o poller de ERP.
  NOTIFICACAO_POLL_ENABLED: bool(false),
  NOTIFICACAO_POLL_INTERVAL_MS: inteiro(3600000, { min: 60000 }),
  // A drenagem da fila é outra história: um evento emitido agora (auditoria
  // finalizada, divergência crítica) precisa sair por e-mail/WhatsApp em
  // segundos, não na próxima varredura horária. Por isso um intervalo próprio,
  // muito mais curto — ele só varre um índice parcial de linhas pendentes.
  NOTIFICACAO_ENVIO_INTERVAL_MS: inteiro(30000, { min: 5000 }),

  // --- cache de dashboards (Fase 8+, seção 52) -------------------------------
  // 'memory' (padrão) é um Map por processo — funciona sozinho, sem infra
  // nenhuma, mas não é compartilhado entre réplicas nem sobrevive a um
  // restart. 'redis' é para quando o cliente tiver Redis de verdade
  // (múltiplas réplicas do backend atrás de um load balancer, por exemplo);
  // até lá, 'memory' já entrega o ganho real (menos carga no Postgres a cada
  // reload do dashboard). O TTL é técnico, não de negócio — por isso fica
  // aqui e não em `configuracoes` (ver CHAVES.NOTIFICACAO_* para o contraste
  // com um parâmetro que É de negócio).
  CACHE_DRIVER: z.enum(['memory', 'redis']).default('memory'),
  REDIS_URL: z.string().url().optional(),
  CACHE_TTL_DASHBOARD_SEGUNDOS: inteiro(60, { min: 5, max: 3600 }),

  // --- contagem visual por IA (câmera + OpenAI Vision) -----------------------
  // Ver docs/10-contagem-visual-ia.md. Desligada por padrão: sem
  // OPENAI_API_KEY configurada, o botão "Contar por foto" não aparece no
  // frontend e a rota de análise recusa a chamada — mesmo padrão de
  // desligado-por-ausência-de-credencial de ERP/e-mail/push.
  // Modelo configurável de propósito (regra 19 do briefing): nunca hardcode
  // de um nome de modelo específico em código de aplicação.
  VISUAL_COUNT_ENABLED: bool(false),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_VISION_MODEL: z.string().default('gpt-6-luna'),
  OPENAI_TIMEOUT_MS: inteiro(20000, { min: 2000, max: 60000 }),
  // Teto técnico do multer (ver upload.js) — o limite de NEGÓCIO congelável
  // por auditoria é CHAVES.VISUAL_COUNT_MAX_IMAGE_MB em parametros.js.
  VISUAL_COUNT_MAX_IMAGE_MB: inteiro(8, { min: 1, max: 50 }),

  // --- push web / VAPID (Fase 8+) --------------------------------------------
  // Sem driver mock/http: ao contrário de ERP/e-mail/Redis, o Push API fala
  // direto com o serviço do navegador (Chrome → FCM, Firefox → Mozilla…), não
  // com infraestrutura da empresa — dá para testar de ponta a ponta
  // em qualquer ambiente com internet. Ausente = push desligado (a inscrição
  // fica indisponível no front, a notificação continua indo só por e-mail).
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:ti@example.com'),
  // Hosts ADICIONAIS aceitos como endpoint de push (separados por vírgula). Os
  // serviços dos navegadores já vêm de fábrica (ver utils/pushEndpoint.js);
  // isto existe para ambientes de teste, nunca para abrir o backend a URLs
  // arbitrárias.
  PUSH_ENDPOINT_HOSTS_EXTRA: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean) : [])),

  // --- limites de taxa específicos (ver middlewares/rateLimit.js) -------------
  // Login: tentativas FALHAS por IP, somando todos os e-mails. O limite por
  // IP+e-mail já existia; sem este, um mesmo IP testava uma senha em milhares
  // de contas sem nunca repetir a chave.
  RATE_LIMIT_LOGIN_IP_MAX: inteiro(40, { min: 1 }),
  RATE_LIMIT_REFRESH_MAX: inteiro(120, { min: 1 }),
  // Login: atraso progressivo por E-MAIL (somando todos os IPs) contra força bruta distribuída — ver
  // services/auth/bloqueioLogin.js. Passadas LIMIAR falhas em 15 min, cada tentativa para aquele
  // e-mail espera 1 s, 2 s, 4 s... até MAX_MS; ninguém é bloqueado.
  LOGIN_ATRASO_LIMIAR_FALHAS: inteiro(30, { min: 1 }),
  LOGIN_ATRASO_MAX_MS: inteiro(5000, { min: 0, max: 30000 }),
  // Revalidação do access token (services/auth/sessaoService.js): por quanto tempo cada processo
  // confia no estado do usuário/sessão que leu do banco. É a janela máxima, em segundos, para
  // desativação, remoção de vínculo ou logout valerem em OUTRO processo (no que fez a escrita é
  // imediato). 0 = consulta a cada requisição.
  SESSAO_REVALIDACAO_TTL_SEGUNDOS: inteiro(15, { min: 0, max: 300 }),
  // Cada análise de foto custa uma chamada paga à OpenAI.
  RATE_LIMIT_IA_MAX: inteiro(20, { min: 1 }),
  RATE_LIMIT_UPLOAD_MAX: inteiro(40, { min: 1 }),
});

const resultado = schema.safeParse(process.env);

if (!resultado.success) {
  const problemas = resultado.error.issues
    .map((i) => `  · ${i.path.join('.')}: ${i.message}`)
    .join('\n');
  console.error(`\nConfiguração de ambiente inválida:\n${problemas}\n`);
  console.error('Verifique o arquivo .env (use .env.example como referência).\n');
  process.exit(1);
}

const env = Object.freeze({
  ...resultado.data,
  isProducao: resultado.data.NODE_ENV === 'production',
  isTeste: resultado.data.NODE_ENV === 'test',
  isDesenvolvimento: resultado.data.NODE_ENV === 'development',
});

// Reforço em produção: segredos de exemplo nunca podem chegar ao ar.
if (env.isProducao) {
  const suspeitos = [env.JWT_SECRET, env.JWT_REFRESH_SECRET];
  if (suspeitos.some((s) => s.includes('<') || s.includes('exemplo') || s.includes('change'))) {
    console.error('\nJWT_SECRET/JWT_REFRESH_SECRET ainda contêm valores de exemplo.\n');
    process.exit(1);
  }
  if (env.JWT_SECRET === env.JWT_REFRESH_SECRET) {
    console.error('\nJWT_SECRET e JWT_REFRESH_SECRET precisam ser diferentes.\n');
    process.exit(1);
  }
}

if (env.ERP_DRIVER === 'http' && !env.ERP_BASE_URL) {
  console.error('\nERP_DRIVER=http exige ERP_BASE_URL configurada.\n');
  process.exit(1);
}

if (env.EMAIL_DRIVER === 'http' && !env.EMAIL_HTTP_URL) {
  console.error('\nEMAIL_DRIVER=http exige EMAIL_HTTP_URL configurada.\n');
  process.exit(1);
}

if (env.EMAIL_DRIVER === 'smtp' && !env.MAIL_HOST) {
  console.error('\nEMAIL_DRIVER=smtp exige MAIL_HOST configurado.\n');
  process.exit(1);
}

// Sem remetente padrão: o endereço é decisão do ambiente, não do código.
if (env.EMAIL_DRIVER === 'smtp' && !env.MAIL_FROM) {
  console.error('\nEMAIL_DRIVER=smtp exige MAIL_FROM configurado (endereço do remetente).\n');
  process.exit(1);
}

// Link de e-mail apontando para localhost não abre para ninguém.
if (env.NODE_ENV === 'production' && env.EMAIL_DRIVER === 'smtp' && !env.APP_PUBLIC_URL
  && /localhost|127\.0\.0\.1/.test(env.FRONTEND_URL)) {
  console.error('\nEMAIL_DRIVER=smtp exige APP_PUBLIC_URL (URL pública do sistema para os links).\n');
  process.exit(1);
}

if (env.WHATSAPP_DRIVER === 'http' && !env.WHATSAPP_HTTP_URL) {
  console.error('\nWHATSAPP_DRIVER=http exige WHATSAPP_HTTP_URL configurada.\n');
  process.exit(1);
}

if (env.WHATSAPP_DRIVER === 'evolution'
  && (!env.EVOLUTION_API_URL || !env.EVOLUTION_API_KEY || !env.EVOLUTION_INSTANCE)) {
  console.error(
    '\nWHATSAPP_DRIVER=evolution exige EVOLUTION_API_URL, EVOLUTION_API_KEY e '
    + 'EVOLUTION_INSTANCE configuradas.\n',
  );
  process.exit(1);
}

if (env.CACHE_DRIVER === 'redis' && !env.REDIS_URL) {
  console.error('\nCACHE_DRIVER=redis exige REDIS_URL configurada.\n');
  process.exit(1);
}

if (Boolean(env.VAPID_PUBLIC_KEY) !== Boolean(env.VAPID_PRIVATE_KEY)) {
  console.error('\nVAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY precisam ser configuradas juntas.\n');
  process.exit(1);
}

if (env.VISUAL_COUNT_ENABLED && !env.OPENAI_API_KEY) {
  console.error('\nVISUAL_COUNT_ENABLED=true exige OPENAI_API_KEY configurada.\n');
  process.exit(1);
}

export default env;
