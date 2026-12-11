# Testes do motor de notificações

## Unitários (`backend/test/unit/notificacao/`)

| Arquivo | Cobre |
|---|---|
| `catalogoEventos.test.js` | Integridade do catálogo (38 eventos), templates renderizam com contexto completo e com contexto vazio, WhatsApp curto, prioridade → canais |
| `regraService.test.js` | `concedeCanal` — a função pura que decide, a partir do mapa já resolvido de concessões, se um usuário recebe um canal |
| `contextoSeguro.test.js` | Poda de campos sensíveis, `podeVerDivergencia` por perfil, e o teste mais crítico: **nenhum dos 38 eventos do catálogo vaza valor sensível em modo restrito** (push, e-mail, WhatsApp, `dados_evento`) |
| `chaveDedupe.test.js` | Idempotência — mesma chave para o mesmo fato, chave diferente por destinatário/ocorrência |
| `preferencia.test.js` | Só o layout de e-mail agora (a decisão de canal por preferência pessoal foi removida — ver `regras-de-envio.md`) |
| `emailTransacional.test.js` | Quais eventos têm e-mail por padrão, conteúdo dos templates, contagem cega no e-mail e anti-spam dos eventos de atraso (janela de repetição) |
| `smtpDriver.test.js` | Driver SMTP com o transporte do Nodemailer mockado — nenhum e-mail real sai |

A normalização E.164 (`services/notificacao/telefone.js`) não tem arquivo de
teste próprio hoje.

## Integração (`backend/test/integration/`)

| Arquivo | Cobre |
|---|---|
| `notificacaoInbox.test.js` | Emissão SYNC → caixa de entrada, contadores/abas, leitura ("O que você recebe" — agora leitura, PUT recusado com 410), fila WhatsApp/e-mail, retry e falha definitiva do worker |
| `notificacaoRegras.test.js` | CRUD da API `/notificacoes/regras`, permissão, audit log, evento obrigatório não fica sem regra, **o critério de aceite do pedido** (Paulo com 3 canais / Maria só Push, via regras `USUARIO`), `/notificacoes/envios` mascarado, testes de configuração de e-mail/WhatsApp |
| `notificacaoWorkflows.test.js` | Os workflows novos: reagendamento, pausar/retomar contagem, setores (iniciado/concluído/todos concluídos, com a checagem de contagem cega no texto), justificativa registrada/aprovada/reprovada (destinatário dinâmico = autor), e reabertura com `evento_id` distintos por ocorrência |
| `notificacao.test.js` | Herdado da Fase 8: autorização do ciclo manual (`POST /notificacoes/verificar`), gatilho `AUDITORIA_AGENDADA_VENCIDA` com kill switch e janela de repetição, canal PUSH (envio e descarte sem inscrição) e detecção por status parado no repositório |
| `push.test.js` | Rotas `/push/*`: chave pública, inscrição (com transferência de posse do endpoint) e remoção só da própria inscrição |
| `emailTransacional.test.js` | E-mail transacional gerado pelo fluxo real, começando pelo auditor atribuído |

## O teste mais importante: contagem cega no conteúdo

`contextoSeguro.test.js`, suíte "nenhum evento do catálogo vaza dado
sensível em modo restrito": monta um contexto com valores sentinela
(`999999.99`, `12345`, `77.7`...) em todos os campos que algum template do
catálogo poderia usar, renderiza os 38 eventos em modo restrito, e falha
se qualquer um desses valores aparecer no título, resumo, WhatsApp, assunto
de e-mail ou blocos de e-mail.

Complementado, no lado de integração, por
`notificacaoWorkflows.test.js` — "o conteúdo do setor concluído nunca cita
número de divergência" — que confirma que o texto de verdade, gerado pelo
fluxo HTTP real, também respeita a régua.

## Retry e falha permanente

`notificacaoInbox.test.js`, suíte "worker — retry e falha definitiva":
provedor falha → o envio volta para `PENDENTE` com `proxima_tentativa_em`
no futuro, sem duplicar a notificação; esgotadas as tentativas
(`max_tentativas`), vira `FALHOU` e o ADMIN é avisado na central
(`SISTEMA_ENVIO_FALHOU`).

## Duplicidade e reabertura

`notificacaoWorkflows.test.js`, suíte "reabertura": leva uma auditoria a
`FINALIZADA`, reabre, fecha de novo — confirma duas notificações
`AUDITORIA_FINALIZADA` com `evento_id` diferentes (não uma só, silenciada
pela deduplicação da primeira).

## Rodando

```bash
cd backend
npm test                 # suíte inteira (unit + integração), banco real
npm run test:unit        # só unitários, sem banco
npm run test:integracao  # só integração
```

> **Atenção — e-mail de teste na caixa de verdade.** A suíte de integração cria
> notificações no mesmo banco que o `stocklens_backend` usa. Se o container estiver de pé com
> `EMAIL_DRIVER=smtp` e `NOTIFICACAO_POLL_ENABLED=true`, o worker dele entrega o que os
> testes criaram (o `setup.js` só força `mock` no processo dos testes). Pare o
> `stocklens_backend` (ou use `EMAIL_DRIVER=mock`) antes de rodar a integração. Endereços de
> domínio reservado são descartados pela trava (`enderecoDeTeste.js`), mas qualquer
> usuário de teste com e-mail real sairia.

Roda contra o mesmo Postgres de desenvolvimento — sufixo aleatório por
execução, teardown via `test/limpeza.js`. Ver `docs/notificacoes/` e a nota
de ambiente em `docs/09-plano-de-fases.md` sobre múltiplas sessões usando o
mesmo banco.
