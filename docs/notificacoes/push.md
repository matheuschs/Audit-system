# Push web

Sem mudanças nesta entrega — documentado aqui só para completar o
panorama dos três canais.

## Como funciona

`backend/src/services/push/pushService.js`, Web Push / VAPID. Diferente de
e-mail e WhatsApp, não fala com um provedor da empresa — fala
direto com o serviço do navegador (Chrome → FCM, Firefox → Mozilla...).
Não tem driver `mock`/`http`/outro: ausência de `VAPID_PUBLIC_KEY` /
`VAPID_PRIVATE_KEY` desliga o canal (o passo 1 do pipeline de decisão, em
`arquitetura.md`).

```env
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:ti@example.com
# PUSH_ENDPOINT_HOSTS_EXTRA=   # hosts extras aceitos como endpoint (só para testes)
```

`config/env.js` recusa subir com só uma das duas chaves VAPID. O endpoint de
cada inscrição é conferido contra a lista de serviços de push dos navegadores
(`utils/pushEndpoint.js`); `PUSH_ENDPOINT_HOSTS_EXTRA` só acrescenta hosts
para ambiente de teste.

## Opt-in

Cada usuário ativa a própria inscrição pelo menu (`AppShell.js`, via
`frontend/src/services/push.js`), que registra a inscrição do navegador em
`push_subscricoes` (uma linha por navegador/dispositivo, não por usuário;
migration `1700000016_push_web.js`).

| Rota | O que faz |
|---|---|
| `GET /push/chave-publica` | Diz se o push está habilitado e devolve a chave VAPID pública |
| `POST /push/subscricoes` | Grava a inscrição do navegador para o usuário autenticado (upsert por endpoint) |
| `DELETE /push/subscricoes` | Remove a inscrição — só a do próprio usuário |

Quem nunca ativou simplesmente não tem para onde receber — o envio é
`DESCARTADA` com `motivo_codigo = SEM_CONTATO`, sem retry.

## Relação com as regras de envio

O pipeline é o mesmo dos outros dois canais: ambiente (VAPID configurado) →
empresa (`notificacao.push_habilitado`) → regra administrativa concede o
canal a este destinatário. A diferença é só o passo 1: os outros dois
canais "existem" sempre (via driver `mock`), Push não.
