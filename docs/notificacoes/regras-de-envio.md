# Regras de envio — a fonte de verdade administrativa

## O que mudou

Até esta entrega, "quem recebe um evento e por qual canal" era decidido em
código: `destinatarios` no catálogo (`services/notificacao/catalogo/*.js`)
dizia QUEM, e a prioridade do evento (`CANAIS_POR_PRIORIDADE`) dizia POR
ONDE. Não havia tela nenhuma para isso — a aba de Notificações que já
existia era só a caixa de entrada e o opt-out pessoal.

Agora existe **Notificações → Regras de envio**
(`/notificacoes/regras`, permissão `notificacao.regras_gerenciar`, só ADMIN
por padrão), e ela é a fonte de verdade dos **canais externos**. O catálogo
fornece o padrão inicial dessas regras, usado uma vez por evento, e a partir
daí quem manda nos canais é a tabela `notificacao_regras`, editável pela tela.
A lista de quem pode receber o evento continua vindo do catálogo: ver "A regra
concede canal, não cria destinatário", abaixo.

## O modelo

Uma regra é: **evento + alvo + três canais** (Push, E-mail, WhatsApp — a
central nunca aparece aqui, porque continua incondicional, como sempre foi).

```text
notificacao_regras
  tipo_codigo     -- o evento, ex. 'AUDITORIA_FINALIZADA'
  alvo_tipo       -- PERFIL | USUARIO | PARTICIPANTE | RELACAO
  alvo_valor      -- depende do tipo (ver abaixo)
  canal_push      -- boolean
  canal_email     -- boolean
  canal_whatsapp  -- boolean
  ativo           -- soft delete
```

### Os quatro tipos de alvo

| `alvo_tipo` | `alvo_valor` | Resolvido como | Exemplo |
|---|---|---|---|
| `PERFIL` | um código de perfil | Todo usuário com esse perfil, em escopo compatível com a loja do evento (RN-35) | `ADMIN`, `GESTOR_LOJA` |
| `USUARIO` | um id de usuário | Essa pessoa específica — só se o escopo dela alcançar a loja do evento | `4201` |
| `PARTICIPANTE` | um papel de `auditoria_participantes` | Quem tem esse papel NA auditoria do evento | `GESTOR`, `AUDITOR`, `RESPONSAVEL_LOJA`, `OBSERVADOR` |
| `RELACAO` | uma chave declarada pelo evento | Um vínculo dinâmico só daquele evento — ex. o autor da justificativa que está sendo aprovada | `autorId` |

`RELACAO` é o mesmo mecanismo de `usuarioDoContexto` que já existia no
catálogo, agora exposto e configurável em vez de fixo. Nem todo evento
declara relações — a tela só oferece essa opção quando o evento tem alguma
(`GET /notificacoes/regras` devolve `relacoes: []` por evento).

### Como os canais se somam

Várias regras podem atingir o mesmo usuário (é ADMIN por perfil **e**
também está listado como PARTICIPANTE, por exemplo). Os canais se somam —
OU lógico: se qualquer regra que o atinge liga WhatsApp, ele recebe
WhatsApp.

### Link não é autorização

Uma regra `USUARIO` para um evento de loja só produz destinatário se o
escopo desse usuário (RN-35) alcançar a loja daquela ocorrência —
`usuarioRepo.escopoAlcancaLoja`. Apontar alguém na tela não fura o controle
de acesso do resto do sistema.

### A regra concede canal, não cria destinatário

`eventoService.gravar` percorre só os destinatários que
`destinatarioService.resolver` tira do `destinatarios` do **catálogo**. As
regras dizem por quais canais externos cada um deles recebe. As consequências:

- Uma regra (`PERFIL`, `USUARIO`, `PARTICIPANTE` ou `RELACAO`) que aponta para
  alguém fora dessa lista **não tem efeito**: a pessoa não recebe nada, nem na
  central. A tela aceita a regra e não avisa.
- Remover todas as regras de alguém que está na lista não tira o aviso da
  central dessa pessoa, só os canais externos.
- O mesmo vale para eventos obrigatórios: a trava de "ao menos uma regra" não
  garante canal externo a ninguém se a regra restante apontar para fora da lista.

Lista de cada evento: `catalogo-eventos.md`, seção "Destinatários padrão".

## O que ela NÃO decide mais

A preferência pessoal (`/preferencias-notificacoes`) deixou de controlar
canal externo — decisão do usuário, registrada como definitiva. A tela
pessoal virou **"O que você recebe"**: leitura, mostrando o que as regras
administrativas concedem a cada evento, sem nenhum controle próprio. `PUT
/notificacoes/preferencias/*` responde `410 PREFERENCIA_GERIDA_PELO_ADMIN`.

Sobrou um veto: uma linha em `notificacao_preferencias_canal` com
`habilitado = false` retira o canal daquela pessoa mesmo que a regra o conceda,
e o envio fica `DESCARTADA/CANAL_DESLIGADO`. Não há tela: é definido direto no
banco. `notificacao_preferencias_evento` não é mais consultada na emissão.

## Eventos obrigatórios

Um evento `obrigatorio: true` (os quatro mais graves: auditoria reaberta,
divergência crítica, índice de divergência alto, erro crítico do sistema)
não pode ficar sem **nenhuma** regra ativa. A tela recusa remover a última
(`422 NOTIFICACAO_OBRIGATORIA`). O admin pode trocar quem recebe, nunca
zerar.

## API

Todas exigem `notificacao.regras_gerenciar`.

| Rota | O que faz |
|---|---|
| `GET /notificacoes/regras` | O catálogo inteiro, agrupado, com as regras de cada evento e o estado de disponibilidade de cada canal no ambiente |
| `POST /notificacoes/regras` | Cria (ou reativa) uma regra: `{tipoCodigo, alvoTipo, alvoValor, canalPush, canalEmail, canalWhatsapp}` |
| `PATCH /notificacoes/regras/:id` | Altera só os canais de uma regra existente |
| `DELETE /notificacoes/regras/:id` | Soft delete (`ativo = false`) |
| `GET /notificacoes/envios` | Histórico administrativo, com destino mascarado (`?tipo=` filtra por evento) |
| `POST /notificacoes/testes/email` | Testa o driver de e-mail contra um destino explícito |
| `POST /notificacoes/testes/whatsapp` | Testa o driver de WhatsApp contra um destino explícito |

Toda criação/alteração/remoção de regra grava em `audit_logs`
(`entidade = 'notificacao_regras'`), com o estado anterior e o novo — quem
recebe mensagem corporativa em nome da empresa é decisão auditável.

## O backfill (seed 06)

`db/seeds/06_notificacao_regras.js` roda dentro de `npm run seed`. Para
cada evento com `notificacao_tipos.regras_inicializadas_em IS NULL`,
converte o `destinatarios` do catálogo em linhas de `notificacao_regras`
(preservando o comportamento anterior) e marca o evento como inicializado.

Duas garantias importantes:

- **Roda só uma vez por evento.** Depois disso o seed não toca mais nas regras
  desse evento. Uma regra que o admin apagar **nunca** é recriada por ele.
- **Um evento novo do catálogo (sem `regras_inicializadas_em`) ainda ganha
  o backfill normalmente** — para nascer funcional em vez de silencioso.
  Evento que nasce sem nenhum canal externo (`canaisPadraoDe` devolve só
  `CENTRAL`, o caso dos Informativos) é marcado como inicializado sem regra —
  não faria sentido criar uma regra com os três canais desligados (a constraint
  `notificacao_regra_algum_canal` recusaria). A exceção Informativa é
  `AUDITORIA_JUSTIFICATIVA_REGISTRADA`: está em `EVENTOS_COM_EMAIL_PADRAO` e
  nasce com regra só de e-mail.

Os canais que o seed usa vêm de `canaisPadraoDe` (`catalogo/comuns.js`): a
prioridade define a base, e nos eventos de auditoria e estoque o e-mail só entra
se o evento estiver em `EVENTOS_COM_EMAIL_PADRAO`.

A migration `1700000029` aplicou esse padrão de e-mail às bases já
inicializadas: desligou o e-mail das regras nunca editadas (`updated_at =
created_at`) de 13 eventos, preservando as editadas por administrador.
