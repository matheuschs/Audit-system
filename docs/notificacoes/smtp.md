# E-mail — SMTP

## Drivers disponíveis

`EMAIL_DRIVER` seleciona o driver (`backend/src/services/notificacao/emailDriver.js`):

| Valor | Quando usar |
|---|---|
| `mock` (padrão) | Desenvolvimento — registra em log, não envia de verdade |
| `http` | Provedor transacional com API REST genérica (SendGrid, Postmark, Mailgun, Resend...) |
| `smtp` | Um servidor SMTP comum — o caso da empresa |

Trocar de driver não muda nenhum service: `canalWorker.js` só conhece o
contrato `enviar({destinatario, assunto, corpo, texto})`.

## Configuração (`smtp`)

Variáveis (mesmo nome que o projeto já usava desde a Fase 8 — `MAIL_*`, não
um `SMTP_*` duplicado):

```env
EMAIL_DRIVER=smtp

MAIL_HOST=smtp.example.com.br
MAIL_PORT=587
MAIL_SECURE=false          # true só para porta 465 (TLS implícito)
MAIL_USER=usuario-smtp
MAIL_PASSWORD=senha-smtp
MAIL_FROM=StockLens <nao-responda@example.com>
MAIL_FROM_NAME=StockLens   # opcional; usado quando MAIL_FROM é só o endereço
MAIL_REPLY_TO=suporte@example.com   # opcional
```

`config/env.js` recusa subir com `EMAIL_DRIVER=smtp` sem `MAIL_HOST` e sem
`MAIL_FROM` (não há remetente de fallback), e, em produção, sem
`APP_PUBLIC_URL` quando `FRONTEND_URL` aponta para localhost (o link do
e-mail não abriria para ninguém). `EMAIL_FROM` só vale para
o driver `http`.

## Checklist para produção

1. `npm run migrate` (aplica as migrations pendentes; hoje até a 066) e `npm run seed`
   (tipos de evento e permissões).
2. Variáveis do backend: `EMAIL_DRIVER=smtp`, `MAIL_HOST`, `MAIL_PORT`, `MAIL_SECURE`,
   `MAIL_USER`, `MAIL_PASSWORD`, `MAIL_FROM` (endereço que a conta autenticada pode usar),
   `APP_PUBLIC_URL` (https público do frontend) e `NOTIFICACAO_POLL_ENABLED=true`.
3. Publicar o frontend na `APP_PUBLIC_URL` (a logo do e-mail é buscada de lá) e
   reconstruir a imagem do frontend quando a logo mudar.
4. Ligar `notificacao.email_habilitado` (nasce `false`) no escopo desejado e conferir em
   "Regras de envio" quais perfis recebem cada evento.
5. Validar: `npm run notificacao:testar-email -- --para voce@dominio.com` (ou a API de
   teste) e uma ação real que dispare um evento. Conferir a fila em Notificações → Envios.
6. SPF/DKIM/DMARC do domínio do remetente configurados, senão cai em spam.
7. **Nunca** rodar a suíte de integração apontando para o banco de produção: ela cria
   usuários e eventos de teste e o worker os entregaria.

## O que "enviado" significa

SMTP garante que a mensagem foi **aceita pelo servidor**, nada além disso.
O sistema nunca afirma "lido" nem "entregue" — não há mecanismo que
forneça esse dado. `notificacao_envios.status = 'ENVIADA'` é exatamente
isso: aceito pelo servidor SMTP.

## Implementação

`backend/src/services/notificacao/drivers/smtpDriver.js` — nodemailer, com
pool de conexões (até 3 simultâneas), reaproveitando o transporte entre
envios (recriar a cada mensagem faria handshake TLS completo por e-mail).
Envia `html` (o corpo renderizado) e `text` (`corpo_texto`, quando houver) — o
domínio nunca conhece nodemailer diretamente, só o contrato `enviar()`.

## Testando

Nunca dispara para uma lista de usuários — o destinatário é sempre
explícito.

**CLI:**

```bash
npm run notificacao:testar-email -- --para alguem@example.com
```

**API administrativa** (`notificacao.regras_gerenciar`):

```bash
POST /notificacoes/testes/email
{ "para": "alguem@example.com" }
```

Mensagem enviada: "Teste de configuração de e-mail — Sistema de Auditoria —
Empresa Exemplo". Para endereço de domínio reservado a resposta traz `enviado: false`
e `aviso` (a trava de endereço de teste descarta, ver `email.md`).

## Validando o protocolo sem credencial real

`docker compose --profile dev-mail up -d` sobe o **Mailpit** — um SMTP de
mentira com UI web (porta 8025) que captura qualquer e-mail enviado para
`MAIL_HOST=mailpit MAIL_PORT=1025`. Serve para confirmar que o protocolo
SMTP real está funcionando de ponta a ponta, sem gastar credencial nenhuma.
Nunca usar em produção.
