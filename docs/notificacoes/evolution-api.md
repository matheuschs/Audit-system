# WhatsApp — Evolution API v2

## Por que a Evolution API

Provedor oficial escolhido pelo cliente. Antes desta entrega o
repositório não tinha nenhuma referência a ela — o driver `http` genérico
existia, mas não implementava o contrato específico da Evolution.

## Drivers disponíveis

`WHATSAPP_DRIVER` seleciona o driver (`backend/src/services/notificacao/whatsappDriver.js`):

| Valor | Quando usar |
|---|---|
| `mock` (padrão) | Desenvolvimento — registra em log, não envia de verdade |
| `http` | Qualquer outro provedor, atrás de um contrato genérico `{to, from, message}` |
| `evolution` | Evolution API v2 — o provedor oficial |

## Configuração (`evolution`)

```env
WHATSAPP_DRIVER=evolution

EVOLUTION_API_URL=http://localhost:8081     # nativo; http://evolution:8080 dentro do Docker
EVOLUTION_API_KEY=<AUTHENTICATION_API_KEY da instância>
EVOLUTION_INSTANCE=stocklens
EVOLUTION_TIMEOUT_MS=15000
EVOLUTION_INTERVALO_MS=1000    # intervalo mínimo entre dois envios (rate limit)
```

`config/env.js` recusa subir com `WHATSAPP_DRIVER=evolution` sem as três
primeiras configuradas juntas.

## O contrato usado

Implementado a partir da documentação pública da Evolution API v2 — **sem
uma instância real disponível para confirmar respostas de erro palavra por
palavra** nesta entrega. Antes de apontar produção para uma instância de
verdade, rode o teste de configuração (abaixo) e confira o formato de
resposta contra a instância real; se divergir, o ajuste fica isolado em
`classificarErro` dentro de `whatsappEvolutionDriver.js` — nenhum outro
arquivo depende do formato exato.

```text
POST {EVOLUTION_API_URL}/message/sendText/{EVOLUTION_INSTANCE}
header: apikey: {EVOLUTION_API_KEY}
body:   { "number": "5585999998888", "text": "mensagem" }

200/201: { "key": { "id": "..." }, "message": {...}, "status": "..." }
```

O número já chega normalizado em E.164 sem o `+` (mesma normalização que o
driver `http` já usava — `services/notificacao/telefone.js`).

## Classificação de erro

- **Permanente** (número sem WhatsApp, 400/401/403/404, ou o corpo cita
  "not on whatsapp"/"invalid number") → `FALHOU` direto, sem retry.
- **Transitório** (5xx, timeout, 429) → segue a escada de retry normal (1,
  5, 15, 60 minutos).

## Instalação (Docker)

Serviço `evolution` em `docker-compose.yml`, atrás do profile `whatsapp`
(não sobe no `docker compose up` padrão — exige um passo manual depois):

```bash
docker compose --profile whatsapp up -d
```

Usa o **mesmo Postgres** do app (`stocklens_postgres`), num banco `evolution`
separado, criado automaticamente pelo serviço auxiliar
`evolution-db-init`. Porta publicada: `127.0.0.1:8081` (a 8080 já é do
frontend). Manager web: `http://localhost:8081/manager`.

O bind em `127.0.0.1` só vale para container criado depois dessa mudança no
compose. O `stocklens_evolution` da máquina de desenvolvimento é de 24/09/2026 e segue
em `0.0.0.0:8081`, até ser recriado (ver `docs/security/security-review.md`).

## Conectar o WhatsApp (passo manual, inevitável)

```bash
npm run evolution:instancia
```

Cria a instância (se não existir) e salva o QR code em
`backend/evolution-qrcode.png`. Abra o WhatsApp no celular corporativo →
**Aparelhos conectados** → **Conectar um aparelho** → escaneie o QR. Sem
isso, nenhuma mensagem sai — não é algo que código resolve. O PNG não está no
`.gitignore`: apague-o depois de conectar e não o inclua em commit.

## Testando

Nunca dispara para uma lista de usuários — o destinatário é sempre
explícito.

**CLI:**

```bash
npm run notificacao:testar-whatsapp -- --numero "(85) 99999-8888"
```

**API administrativa** (`notificacao.regras_gerenciar`):

```bash
POST /notificacoes/testes/whatsapp
{ "numero": "(85) 99999-8888" }
```

Mensagem enviada:

```text
✅ Teste de integração

A integração da Evolution API com o Sistema de Auditoria do Grupo
Exemplo está funcionando corretamente.
```
