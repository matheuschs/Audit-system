# Arquitetura do motor de notificações

## Visão geral

```text
AÇÃO DE NEGÓCIO (ex.: finalizar auditoria)
      │
      ▼
TRANSAÇÃO DE NEGÓCIO (statusMachine.transicionar, dentro de withTransaction)
      │
      ├─ alteração no domínio (UPDATE auditorias SET status = ...)
      │
      └─ eventoService.emitir(client, {tipoCodigo, contexto, ocorrencia})
            │  (protegido por SAVEPOINT — falha aqui nunca derruba a transação)
            │
            ├─ destinatarioService.resolver()      → quem, a partir do catálogo
            ├─ regraService.resolverConcessoes()    → quais canais, a partir das
            │                                          regras administrativas
            ├─ contextoSeguro.podarContexto()       → versão restrita (contagem
            │                                          cega) para quem não pode
            │                                          ver divergência
            └─ INSERT em notificacoes + notificacao_envios (status PENDENTE)
      │
      ▼
COMMIT (o fato de negócio está garantido, independente de qualquer canal)
      │
      ▼
canalWorker.processarPendentes()  (setInterval separado, jobs/notificacaoPoller.js)
      │
      ├─ EMAIL     → emailDriver (mock | http | smtp)
      ├─ WHATSAPP  → whatsappDriver (mock | http | evolution)
      └─ PUSH      → pushService (Web Push / VAPID)
```

A separação em duas fases — **registrar a intenção** (dentro da transação de
negócio) e **entregar** (depois, fora dela, por um worker) — é o que garante
que finalizar uma auditoria nunca fica mais lento nem mais frágil por causa
de um provedor de e-mail ou WhatsApp fora do ar.

## Peças e onde ficam

| Peça | Arquivo | Papel |
|---|---|---|
| Catálogo de eventos | `backend/src/services/notificacao/catalogo/*.js` | O que cada evento é: nome, grupo, prioridade, templates, destinatários padrão |
| Regras administrativas | `backend/src/services/notificacao/regraService.js` + tabela `notificacao_regras` | A fonte de verdade de "por qual canal externo cada destinatário recebe" — o que a aba **Regras de envio** edita. Não acrescenta destinatário: ver `regras-de-envio.md` |
| Resolução de destinatários | `backend/src/services/notificacao/destinatarioService.js` | Traduz as regras declarativas do catálogo (PARTICIPANTES, PERFIL...) em usuários de verdade |
| Motor de emissão | `backend/src/services/notificacao/eventoService.js` | `emitir()` — grava a notificação e os envios, dentro da transação do chamador |
| Contagem cega no conteúdo | `backend/src/services/notificacao/contextoSeguro.js` | Poda campos sensíveis do contexto para quem não tem `auditoria.recalcular` |
| Contexto de auditoria | `backend/src/services/notificacao/contextoAuditoria.js` | Consulta mínima (loja, regional…) que os hooks de auditoria usam para montar o contexto dos templates |
| Layout de e-mail | `backend/src/services/notificacao/templates/layoutEmail.js` + `urlPublica.js` | Layout HTML único (estilos inline) e a base dos links (`APP_PUBLIC_URL`, com `FRONTEND_URL` de fallback) |
| Outbox / fila | Tabela `notificacao_envios` | Uma linha por canal por notificação; `status = 'PENDENTE'` é o que o worker procura |
| Worker de entrega | `backend/src/services/notificacao/canalWorker.js` | Drena a fila, fala com os drivers, aplica retry |
| Poller | `backend/src/jobs/notificacaoPoller.js` | Dois `setInterval`: detecção de eventos POLLED (`NOTIFICACAO_POLL_INTERVAL_MS`, 1h) e drenagem da fila (`NOTIFICACAO_ENVIO_INTERVAL_MS`, 30s). Só sobe com `NOTIFICACAO_POLL_ENABLED=true` (padrão `false`) |
| Drivers de e-mail | `backend/src/services/notificacao/drivers/{mockDriver,httpDriver,smtpDriver}.js` | mock (log), http (provedor REST genérico), smtp (nodemailer) |
| Drivers de WhatsApp | `backend/src/services/notificacao/drivers/{whatsappMockDriver,whatsappHttpDriver,whatsappEvolutionDriver}.js` | mock (log), http (genérico), evolution (Evolution API v2 — o provedor oficial) |
| Push web | `backend/src/services/push/pushService.js` | Web Push / VAPID, fala direto com o navegador |
| Central (caixa de entrada) | `backend/src/services/notificacao/notificacaoService.js` + `pages/notificacoes/NotificacoesPage.js` | O que cada pessoa vê, marca como lida |
| Histórico por auditoria | `GET /auditorias/:id/notificacoes` (`auditorias.routes.js`) | As notificações geradas por uma auditoria |
| "O que você recebe" | `pages/notificacoes/PreferenciasNotificacaoPage.js` | Leitura — mostra os canais que as regras administrativas concedem a cada evento |
| Regras de envio (tela) | `pages/notificacoes/RegrasNotificacaoPage.js` | A tela administrativa — CRUD de `notificacao_regras` |

## O pipeline de decisão de canal

Para cada destinatário resolvido a partir do catálogo e cada canal (EMAIL,
WHATSAPP, PUSH — CENTRAL é sempre incondicional):

1. **O canal existe neste ambiente?** (`regraService.canaisLiberadosPelaEmpresa`,
   passo 1) — PUSH exige VAPID configurado; EMAIL/WHATSAPP sempre "existem"
   porque têm driver `mock` por padrão.
2. **A empresa ligou este canal (para esta loja/regional)?** (passo 2) — os
   parâmetros `notificacao.email_habilitado` / `_whatsapp_habilitado` /
   `_push_habilitado`, editáveis em Configurações, nascem `false`. É o
   *kill switch* operacional: nenhuma mensagem externa sai só porque uma
   regra foi criada.
3. **Alguma regra administrativa concede este canal a este destinatário?**
   (`regraService.resolverConcessoes` + `concedeCanal`, passo 3) — a fonte de
   verdade da tela **Regras de envio**.

Se alguma resposta for "não", o canal não gera linha nenhuma. Com as três em
"sim", ele gera uma linha em `notificacao_envios`: `PENDENTE` se há para onde
entregar, ou `DESCARTADA` com `motivo_codigo` (`CANAL_DESLIGADO` pelo veto em
`notificacao_preferencias_canal`, `SEM_CONTATO`, `TELEFONE_INVALIDO`).
Preferência pessoal não participa mais dessa decisão — ver `regras-de-envio.md`.

A chave do passo 2 é resolvida por loja/regional nos eventos `AUDITORIA` e
`ESTOQUE`; nos de `USUARIO` e `SISTEMA`, só o valor global vale.

## Idempotência

Duas camadas, cada uma resolvendo um problema diferente:

- **`chave_dedupe`** (`UNIQUE` em `notificacoes`) — "este FATO já foi
  notificado a esta PESSOA?". A chave é
  `tipo:entidadeTipo:entidadeId:usuarioId:ocorrencia`. Para eventos SYNC,
  `ocorrencia` é o id da linha que prova que o fato aconteceu uma vez (ex.:
  `hist123` de `auditoria_status_historico`). Para eventos POLLED, é uma
  janela de tempo (`ocorrenciaDeJanela`).
- **`notificacao_envio_unico`** (`UNIQUE (notificacao_id, canal)` em
  `notificacao_envios`) — "este canal já foi enfileirado para esta
  notificação?". Explícito no schema desde a migration `1700000026`.

`notificacoes.evento_id` (UUID) identifica a *ocorrência* do evento: uma
emissão de `eventoService.emitir()` gera N linhas (uma por destinatário) que
compartilham o mesmo `evento_id`. Uma auditoria que é finalizada, reaberta e
finalizada de novo gera três `evento_id` diferentes — a prova de que a
reabertura não foi silenciada pela deduplicação da finalização anterior.

## Retry

Escada fixa: 1, 5, 15, 60 minutos, depois `FALHOU` (`max_tentativas = 5`).
Erros que retry nenhum resolveria (`ErroPermanenteEnvioError` — número sem
WhatsApp, payload rejeitado) pulam direto para `FALHOU` na primeira
tentativa. Ver `testing.md` para os cenários cobertos.

## Concorrência e proteção do worker

- `FOR UPDATE SKIP LOCKED` ao reservar um lote — seguro rodar duas réplicas
  do worker ao mesmo tempo.
- Lote de 25 por canal a cada ciclo. E-mail processa até 3 em paralelo e Push
  até 5; WhatsApp processa um de cada vez, com um intervalo mínimo
  (`EVOLUTION_INTERVALO_MS`) entre envios, para respeitar o rate limit do
  provedor.
- `liberarTravados()` devolve para `PENDENTE` qualquer envio preso em
  `ENVIANDO` há mais de 15 minutos — cobre o caso do processo morrer no meio
  de um envio.

## Tabelas e migrations

| Migration | O que trouxe |
|---|---|
| `1700000015` | `auditoria_notificacoes`, a tabela da Fase 8. O código não escreve mais nela; continua na base como prova do que foi enviado antes do motor |
| `1700000016` | `push_subscricoes`, uma linha por navegador/dispositivo inscrito |
| `1700000022` | O motor: `notificacao_tipos`, `notificacoes` (uma por destinatário), `notificacao_envios` (uma por canal, é a fila) e `notificacao_preferencias_canal`/`_evento` |
| `1700000023` | Backfill de `auditoria_notificacoes` para o motor, com `dados_evento.origem = 'backfill-fase-8'`; tudo entra como não lido |
| `1700000026` | `notificacao_regras`, `notificacoes.evento_id`, `notificacao_envios.motivo_codigo` e `notificacao_envio_unico` |
| `1700000067` | `notificacao_envios.anexo` (JSONB): o anexo do e-mail é descrito aqui e o PDF é gerado pelo worker na hora do envio |
| `1700000029` | `notificacao_envios.corpo_texto` e o desligamento do e-mail nas regras nunca editadas (ver `regras-de-envio.md`) |
