# E-mails transacionais

O e-mail é um **canal** do motor de notificações, não um sistema à parte. A aba
**Notificações → Regras de envio** continua sendo a fonte de verdade de
"evento → quem recebe → por qual canal". O Nodemailer só executa:
*enviar este e-mail para este destinatário*.

```
Evento de negócio (statusMachine, services…)
   └─ eventoService.emitir()            dentro da transação do fato, em SAVEPOINT
        ├─ destinatarioService          quem pode receber (catálogo)
        ├─ regraService                 o canal que a aba Regras de envio concede (+ kill switch)
        └─ notificacao_envios           outbox: uma linha por canal, com HTML + texto prontos
   (resposta ao usuário)
canalWorker (poller, a cada 30 s)       fora da transação
   └─ emailDriver → smtpDriver → Nodemailer → SMTP
```

O frontend nunca dispara e-mail. Se o SMTP estiver fora do ar, a ação de negócio
(finalizar, atribuir, devolver…) já está confirmada e o envio fica `PENDENTE`
com nova tentativa agendada.

## Configuração (somente ambiente)

| Variável | Para quê |
|---|---|
| `EMAIL_DRIVER` | `mock` (padrão; só loga metadados), `smtp` ou `http` |
| `MAIL_HOST`, `MAIL_PORT`, `MAIL_SECURE` | Servidor SMTP (`MAIL_SECURE` ausente ⇒ TLS implícito só na 465) |
| `MAIL_USER`, `MAIL_PASSWORD` | Credenciais — nunca no código, no frontend, em API ou em log |
| `MAIL_FROM` | Endereço do remetente. **Obrigatório** com `smtp`; sem fallback |
| `MAIL_FROM_NAME` | Nome de exibição (usado quando `MAIL_FROM` é só o endereço) |
| `MAIL_REPLY_TO` | Opcional |
| `APP_PUBLIC_URL` | Base dos links dos e-mails; precede `FRONTEND_URL`. Obrigatória em produção com `smtp` |
| `NOTIFICACAO_POLL_ENABLED` | Liga o poller que drena o outbox e detecta atrasos |
| parâmetro `notificacao.email_habilitado` | Kill switch por loja/regional/rede (nasce `false`) |

Com `smtp` o processo recusa subir sem `MAIL_HOST` e `MAIL_FROM`.

### Google Workspace

O primeiro SMTP é o do Google Workspace, mas nada no código é específico dele:
`MAIL_HOST=smtp.gmail.com`, `MAIL_PORT=587`, `MAIL_SECURE=false` (STARTTLS),
`MAIL_USER` e `MAIL_PASSWORD` da conta de envio. A autenticação concreta
(senha de app, relay SMTP do Workspace por IP, conta dedicada) depende de como o
administrador do Workspace da empresa a disponibilizar — o sistema só
recebe os valores por ambiente. O remetente (`MAIL_FROM`) precisa ser um
endereço que a conta autenticada pode usar, senão o Google reescreve o `From`.

## Quais eventos têm e-mail por padrão

Só os que pedem ação, responsabilidade, aprovação, devolução, prazo ou marco
(`EVENTOS_COM_EMAIL_PADRAO` em `catalogo/comuns.js`). A decisão real é da aba de
regras; esta lista só define o padrão inicial (seed 06).

| Grupo | Evento |
|---|---|
| Auditor atribuído | `AUDITORIA_PARTICIPANTE_ADICIONADO` |
| Recontagem solicitada | `AUDITORIA_RECONTAGEM_GERADA` |
| Divergência crítica | `ESTOQUE_DIVERGENCIA_CRITICA` |
| Justificativa solicitada | `AUDITORIA_JUSTIFICATIVA_SOLICITADA` |
| Justificativa enviada p/ avaliação | `AUDITORIA_JUSTIFICATIVA_REGISTRADA` |
| Justificativa devolvida/reprovada | `AUDITORIA_JUSTIFICATIVA_REPROVADA` |
| Pendência vencida (adaptação de "plano vencido") | `AUDITORIA_JUSTIFICATIVA_PENDENTE`, `AUDITORIA_APROVACAO_PENDENTE` |
| Auditoria atrasada | `AUDITORIA_AGENDADA_VENCIDA` |
| Encerramento solicitado | `AUDITORIA_APROVACAO_SOLICITADA` |
| Etapa devolvida | `AUDITORIA_DEVOLVIDA`, `AUDITORIA_REPROVADA` |
| Auditoria finalizada | `AUDITORIA_FINALIZADA` |
| Auditoria reaberta | `AUDITORIA_REABERTA` |

Continuam só na central/push (e-mail pode ser ligado na aba, mas não nasce
ligado): auditoria criada/agendada/reagendada, equipe alterada, contagem
iniciada/pausada/retomada/concluída/reaberta, setor iniciado/concluído, todos os
setores concluídos, em análise, justificativa aprovada, etapa aprovada,
importações, auditoria cancelada, prazo próximo, contagem parada, divergência
relevante e índice de divergência alto (este último, mesmo sendo obrigatório).
"Produto sem SKU bipado" (`AUDITORIA_CODIGO_NAO_IDENTIFICADO`) também nasce
sem e-mail; por ser Importante, sai por central, push e WhatsApp.
Eventos de usuário e de sistema seguem a prioridade do evento (avisos ao
administrador).

### Não implementados: não conformidade e plano de ação

"Não conformidade atribuída", "plano de ação atribuído" e "plano de ação
vencido" **não existem como eventos**: não conformidade é uma visão derivada do
resultado da auditoria, sem responsável, atribuição nem prazo próprios, e plano
de ação foi removido do sistema em out/2026 (ver `catalogo-eventos.md`, seção
"deliberadamente fora do catálogo"). O mais próximo de "vencido" que existe hoje
são `AUDITORIA_JUSTIFICATIVA_PENDENTE` e `AUDITORIA_APROVACAO_PENDENTE`, que têm
e-mail. Implementar os três exige criar a entidade (responsável + prazo) antes.

## Templates

Um layout único (`templates/layoutEmail.js`: tabelas, estilos inline, Arial —
nada de CSS externo, JS ou fonte remota) alimentado pelos blocos que cada evento
declara em `emailBlocos(ctx)`: `intro`, `campos`, `itens`, `destaque`,
`proximosPassos`, `acao`. Nenhum evento escreve HTML.

- Todo e-mail sai `multipart/alternative` (HTML + texto); o texto é gravado em
  `notificacao_envios.corpo_texto`.
- Campo sem dado é **omitido** (nada de `null`, `undefined` ou `—`).
- Todo texto de usuário (parecer, motivo, descrição) é escapado.
- Assunto: quebras de linha são removidas antes do envio (sem injeção de header).
- Datas `01/10/2026 às 13:32`, moeda `R$ 2.845,90`, percentual `96,40%` (fuso `TZ`).
- Sem anexos: o e-mail leva o link (`APP_PUBLIC_URL` + rota real do frontend).
  O link não concede acesso; sem sessão, o usuário cai no login.
- A logo branca vem de `APP_PUBLIC_URL` + `/assets/brand/email/logo-branca.png`: o
  frontend precisa estar publicado nessa URL para a imagem abrir no e-mail.
- **Código da loja, não número da auditoria (03/12/2026):** assunto, faixa de resumo,
  títulos do WhatsApp e frases dos avisos identificam a auditoria pelo código da loja
  ("Auditoria da loja 17908 agendada — Loja Centro"; campo "Código da loja"). O número
  interno (`auditorias.numero`) continua nas telas, mas não vai mais nos avisos. O
  código viaja em `ctx.loja.codigo` (montado em `contextoAuditoria.js`, nos avisos
  detectados pelo worker em `eventoService.js` e na consulta de
  `notificacao.repository.js`); os templates usam `codLoja(ctx)` de `catalogo/comuns.js`.
  Uma loja com duas auditorias abertas ao mesmo tempo não se distingue só pelo código.

## E-mail "auditoria finalizada" = relatório do resultado (03/12/2026)

Para quem pode ver divergência (`auditoria.recalcular`), o e-mail de `AUDITORIA_FINALIZADA` é um
relatório: três números em destaque (acuracidade em unidades, SKUs divergentes, impacto
financeiro), resultado da contagem (SKUs e unidades: esperado, contado, conformes, faltas, sobras,
críticas), impacto financeiro de faltas e sobras, as 5 categorias com mais divergência, os 5 itens
de maior impacto e a execução (auditores, setores, tempo ativo, ajustes na recontagem, quem
finalizou). O **PDF das divergências por categoria** vai anexado.

- Os dados são montados uma vez, no encerramento (`relatorioFinal.js` + `relatorioFinal.repository.js`),
  dentro da mesma transação, e viajam no contexto como `relatorio`. O texto está em
  `catalogo/relatorioFinal.js`; as tabelas usam o bloco `secoes` do `layoutEmail.js`.
- Quem tem o contexto podado (contagem cega) recebe o e-mail simples de sempre, **sem anexo**;
  a mesma regra vale para auditoria finalizada antes desta mudança (sem `relatorio`).
- Os destinatários são os do evento (participantes, Gestor de Loja, Diretoria e Admin), conforme
  a tela de Regras de envio; nada mudou aí.
- **Anexo:** o evento declara `anexoEmail(ctx)`; o outbox guarda só a descrição em
  `notificacao_envios.anexo` e o worker gera o PDF a cada tentativa (`canalWorker.js`,
  `relatorioDivergenciasPdf.js`). Se o PDF falhar, o e-mail sai sem anexo e o erro vai para o log
  (`notification.attachment_failed`). O PDF não traz valores em dinheiro, só SKU, descrição e quantidades.
- Só o driver `smtp` leva anexo; `http` e `mock` ignoram.

## Contagem cega

O contexto é podado **antes** de chegar ao template (`contextoSeguro.js`), e
os templates que citam quantidade/valor/índice ainda checam `ctx.restrito`:

- Recontagem solicitada **nunca** inclui quantidade anterior, resultado,
  divergência, saldo esperado ou custo — para ninguém.
- Divergência crítica, encerramento solicitado e finalizada só trazem números
  para quem tem `auditoria.recalcular` (analisa divergência). Os demais recebem
  o aviso e a lista de produtos, sem quantidade, valor ou índice.

## Outbox, idempotência, retry

- Uma linha por canal em `notificacao_envios`; `UNIQUE (notificacao_id, canal)`
  e `chave_dedupe` em `notificacoes` ⇒ a mesma ocorrência nunca gera dois
  e-mails para o mesmo destinatário. Finalizada → reaberta → finalizada são três
  ocorrências (cada transição tem seu `evento_id`).
- Estados: `PENDENTE`, `ENVIANDO`, `ENVIADA`, `FALHOU`, `DESCARTADA`
  (`motivo_codigo`: `SEM_CONTATO`, `CANAL_DESLIGADO`, `ERRO_PERMANENTE`…).
  Destinatário sem e-mail ⇒ `DESCARTADA/SEM_CONTATO`; os outros canais seguem.
- **Silenciar uma pessoa num canal:** uma linha em `notificacao_preferencias_canal`
  com `habilitado = false` retira o canal só dela, mesmo que a regra do admin o
  conceda. O envio fica `DESCARTADA/CANAL_DESLIGADO` (a central continua
  entregando). Não há tela para isso: é definido direto no banco.
- Retry em escada: 1, 5, 15 e 60 min (depois, 60 min); 5 tentativas ⇒ `FALHOU`
  e aviso ao administrador (`SISTEMA_ENVIO_FALHOU`). **No máximo um aviso por canal a
  cada hora** (`avisoDeFalhaRecente`): com o provedor fora do ar, centenas de envios
  esgotam as tentativas juntos e um e-mail por envio inundava a caixa dos
  administradores. A janela é `janelaAvisoFalhaMin` do worker (60; `0` desliga).
- **Endereço de teste nunca sai (trava):** com driver real (`smtp`/`http`), e-mail de
  domínio reservado (`@exemplo.local`, `@local.test`, `.invalid`, `.example`, `localhost`,
  `example.com/net/org`) é `DESCARTADA/SEM_CONTATO`, sem falar com o provedor
  (`enderecoDeTeste.js`, aplicada em `emailDriver.js`). O `mock` entrega a todos, que é o
  que os testes de integração observam. O teste de configuração (`POST
  /notificacoes/testes/email`) devolve `enviado: false` e `aviso` nesse caso.
- **Autor do fato:** quem provocou o fato (agendou, finalizou…) não recebe o próprio
  aviso quando há outro destinatário. O parâmetro global `notificacao.avisar_autor`
  (nasce `false`) inverte isso, útil para ver o e-mail das próprias ações em teste.
- Erro permanente (SMTP 5xx de destinatário, remetente ausente) ⇒ `FALHOU` na
  primeira tentativa.

## Anti-spam

Eventos de atraso são `POLLED`: a chave de idempotência inclui a **janela de
repetição** (`notificacao.intervalo_repeticao_horas`, padrão 24 h). Rodar a
varredura várias vezes no mesmo dia gera um e-mail por auditoria/destinatário
por janela (`AUDITORIA_AGENDADA_VENCIDA`, `AUDITORIA_JUSTIFICATIVA_PENDENTE`,
`AUDITORIA_APROVACAO_PENDENTE`).

## Modo mock e testes

`EMAIL_DRIVER=mock` não envia nada e registra só o assunto
(`[EMAIL MOCK]`), sem endereço nem corpo. `test/setup.js` força `mock` (e
WhatsApp `mock`) mesmo que o `.env` traga SMTP real. Os testes de SMTP mockam o
transporte do Nodemailer.

Verificação manual com SMTP real (somente em ambiente controlado):
`npm run notificacao:testar-email -- --para voce@example.com`.

## Troubleshooting

| Sintoma | Causa provável |
|---|---|
| Nenhum e-mail sai | `notificacao.email_habilitado` desligado, regra sem canal e-mail, `EMAIL_DRIVER=mock` ou `NOTIFICACAO_POLL_ENABLED=false` (o outbox não é drenado) |
| Envio `PENDENTE` com `mensagem_erro` | SMTP indisponível/credencial inválida; há retry automático |
| `FALHOU` + `ERRO_PERMANENTE` | Caixa inexistente/recusada pelo servidor, ou `MAIL_FROM` ausente |
| `DESCARTADA` + `SEM_CONTATO` | Usuário sem e-mail cadastrado |
| Link aponta para localhost | `APP_PUBLIC_URL`/`FRONTEND_URL` não configurada |
| Chegou e-mail de teste na minha caixa | A suíte de integração e o worker do container usam o mesmo banco: o worker envia o que os testes criam. Ver "Rodando" em `testing.md` |
| `DESCARTADA` para endereço `@…local`/`.test` | Trava de endereço de teste (esperado) |
| Logo não aparece no e-mail | O frontend não está publicado em `APP_PUBLIC_URL` (a imagem é buscada de lá) |
| O Google reescreve o remetente | `MAIL_FROM` não pertence à conta autenticada |
