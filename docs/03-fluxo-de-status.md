# 03 — Máquina de Estados da Auditoria

## 3.1 Diagrama de transições

```
                    ┌───────────┐
                    │ RASCUNHO  │◄─────────── (criação sem equipe)
                    └─────┬─────┘─────────────────────┐
             (loja+data+equipe definidos;             │ (importar saldo
              acontece na própria criação             │  antes da equipe)
              quando `auditores` vem no POST)         │
                          ▼                           │
                    ┌───────────┐                     │
              ┌─────│ AGENDADA  │                     │
              │     └─────┬─────┘                     │
              │      (importar saldo)                 │
              │           ▼                           ▼
              │     ┌────────────┐
              │     │ PREPARANDO │──┐ (reimportar / corrigir mapeamento)
              │     └─────┬──────┘◄─┘
              │      (iniciar auditoria → CONGELA SNAPSHOT)
              │           ▼
              │     ┌──────────────┐
              │     │ EM_CONTAGEM  │◄──┐
              │     └──────┬───────┘   │ (reabrir contagem — perm. específica)
              │    (finalizar contagem 1)
              │            ▼           │
              │  ┌──────────────────┐  │
              │  │CONTAGEM_FINALIZADA├─┘──────────────────────┐
              │  └────────┬─────────┘                         │
              │      (cálculo automático de divergências)     │ (Finalizar auditoria,
              │           │                                   │  com saldo importado)
              │    ┌──────┴───────┐                           │
              │    │              │                           │
              │  há divergentes?  │ nenhum divergente         │
              │    │ sim          │                           │
              │    ▼              │                           │
              │ ┌───────────────┐ │                           │
              │ │EM_RECONTAGEM  │ │  ◄── contagens 2 e 3      │
              │ └───────┬───────┘ │      (nunca com setores livres)
              │  (finalizar recontagem → recalcula)           │
              │         │◄────────┘                           │
              │         ▼                                     │
              │   ┌────────────┐                              │
              │   │ EM_ANALISE │                              │
              │   └─────┬──────┘                              │
              │   (Finalizar auditoria — 18/11/2026)          │
              │         ▼                                     │
              │  ┌─────────────┐                              │
              │  │ FINALIZADA  │◄─────────────────────────────┘
              │  └──────┬──────┘
              │  (reabertura autorizada)
              │         └──────────► EM_ANALISE
              ▼
        ┌───────────┐
        │ CANCELADA │  ◄── (de qualquer status anterior a FINALIZADA)
        └───────────┘
```

**Desde 18/11/2026 (RN-57) o fluxo não passa mais por justificativa nem aprovação:** contagem →
recontagem (quantas forem precisas) → **Finalizar auditoria** (`POST /auditorias/:id/finalizar`,
Auditor ou Gestor de Auditoria) → `FINALIZADA`. A finalização vale a partir de `CONTAGEM_FINALIZADA`
(com saldo importado) ou de `EM_ANALISE`. Os status `AGUARDANDO_JUSTIFICATIVA` e
`AGUARDANDO_APROVACAO` continuam na máquina **só como legado**, para auditorias antigas: a migration
`1700000058_fluxo_sem_justificativa` moveu as que estavam neles para `EM_ANALISE`, com registro no
histórico, e nenhuma rota leva mais a eles. Por isso saíram do diagrama acima; as transições antigas
estão marcadas na tabela 3.2.

Depois de fechar a contagem, o encaminhamento (`cicloVidaService.decidirEncaminhamento`) segue
três caminhos: há itens a recontar e `contagem.recontagem_automatica` está ligada → abre a próxima
contagem e vai para `EM_RECONTAGEM`; nenhum item divergente → `EM_ANALISE`; há divergência mas
nenhuma recontagem foi aberta → **para** em `CONTAGEM_FINALIZADA` até o gestor escolher entre
recontar e aceitar o apurado (`POST /:id/analisar`). Vindo de uma recontagem sem nova contagem a
abrir, segue sempre para `EM_ANALISE`. Desde 18/11/2026 a auditoria parada em `CONTAGEM_FINALIZADA`
também pode ser finalizada direto (`POST /:id/finalizar`), sem passar por `EM_ANALISE`.

Com `setores_livres` (RN-49), nenhuma recontagem é aberta, seja qual for o parâmetro: sem divergência a
auditoria vai a `EM_ANALISE`; com divergência, para em `CONTAGEM_FINALIZADA`, onde a quantidade é editada
na tela de divergências, até o gestor aceitar o apurado. `POST /:id/recontagem` devolve
`422 RECONTAGEM_POR_EDICAO`.

## 3.2 Tabela de transições permitidas

| De | Para | Permissão | Guarda (pré-condição validada no service) |
|---|---|---|---|
| — | `RASCUNHO` | `auditoria.criar` | Loja ativa; nenhuma auditoria aberta na loja |
| `RASCUNHO` | `AGENDADA` | `auditoria.editar` | Loja, data prevista e ≥1 pessoa que conte (participante ativo com papel `AUDITOR`, que pode ser quem conduz: RN-71) definidos (`guards.podeAgendar`, pendência `SEM_AUDITOR`). Acontece na própria criação quando `POST /auditorias` traz `auditores[]` ou `conduzir_sozinho` — cada auditor passa antes pelas regras de equipe (ativo, RN-36); com a guarda satisfeita a auditoria já nasce `AGENDADA` |
| `RASCUNHO` | `PREPARANDO` | `auditoria.importar` | Importação aplicada com 0 erros bloqueantes — o saldo não depende da equipe; quem exige auditor é `EM_CONTAGEM` |
| `AGENDADA` | `RASCUNHO` | `auditoria.editar` | Volta administrativa (`cicloVidaService.voltarParaRascunho`); prevista na máquina, **sem rota exposta hoje** |
| `AGENDADA` | `PREPARANDO` | `auditoria.importar` | Importação aplicada com 0 erros bloqueantes, ou saldo sincronizado do ERP (`erp.sincronizar`) |
| `PREPARANDO` | `PREPARANDO` | `auditoria.importar` | Reimportação ou nova sincronização do ERP — gera nova versão do snapshot; a anterior é preservada (RN-05) |
| `PREPARANDO` | `AGENDADA` | — | **Não existe.** Com saldo importado a auditoria não volta a `AGENDADA`; `POST /auditorias/:id/agendar` fora de `RASCUNHO` responde 409 `TRANSICAO_INVALIDA` |
| `PREPARANDO` | `EM_CONTAGEM` | `auditoria.iniciar` | Snapshot existe e tem ≥1 item; ≥1 auditor ativo; ao menos uma área (e áreas cadastradas se `usa_areas` sem setores atribuídos; com setores livres, nenhum setor é exigido); **congela snapshot e parâmetros** e abre a contagem nº 1 |
| `EM_CONTAGEM` | `CONTAGEM_FINALIZADA` | `auditoria.finalizar_contagem` | Fila de sync vazia (0 scans pendentes reportados); nenhuma leitura `PRODUTO_NAO_ENCONTRADO` sem tratativa (se `contagem.bloquear_finalizacao_com_pendencias`; com setores livres, não bloqueia, RN-14); todas as áreas concluídas se `usa_areas`; nenhuma leitura recusada pelo aparelho aberta (`LEITURAS_RECUSADAS`, RN-70) |
| `CONTAGEM_FINALIZADA` | `EM_RECONTAGEM` | automático ou `auditoria.recontagem` | Existe ≥1 item a recontar e nº de contagens < máximo configurado. Automático no mesmo COMMIT do encerramento quando `contagem.recontagem_automatica = true`. Não existe com setores livres (RN-49) |
| `CONTAGEM_FINALIZADA` | `EM_ANALISE` | automático ou `auditoria.analisar` | Automático quando nenhum item diverge; manual (`POST /:id/analisar`) quando há divergência mas nenhuma recontagem foi aberta (recontagem automática desligada, ou setores livres) — o gestor aceita o apurado |
| `CONTAGEM_FINALIZADA` | `FINALIZADA` | `auditoria.finalizar` | **Nova em 18/11/2026 (RN-57).** "Finalizar auditoria" (`POST /:id/finalizar`), Auditor ou Gestor de Auditoria. Exige saldo importado (`422 SEM_SALDO`) e o checklist da RN-30 sem pendência, inclusive sem leitura recusada pelo aparelho aberta (`422 PENDENCIAS` com `LEITURAS_RECUSADAS`, RN-70); **congela tudo + materializa indicadores** (RN-31). Evento `AUDITORIA_FINALIZADA` |
| `CONTAGEM_FINALIZADA` | `EM_CONTAGEM` | `auditoria.finalizar_contagem` | Reabrir a contagem, motivo obrigatório (≥20 caracteres). Prevista na máquina (gera `AUDITORIA_CONTAGEM_REABERTA`), **sem rota exposta hoje** |
| `EM_RECONTAGEM` | `EM_RECONTAGEM` | `auditoria.recontagem` | Gera contagem N+1 (3ª contagem) conforme RN-18/RN-19, ao encerrar a recontagem com itens a recontar ou a pedido do gestor com a contagem anterior já fechada |
| `EM_RECONTAGEM` | `EM_ANALISE` | `auditoria.finalizar_contagem` | Contagem atual finalizada e resultado recalculado |
| `EM_ANALISE` | `FINALIZADA` | `auditoria.finalizar` | **Nova em 18/11/2026 (RN-57).** "Finalizar auditoria" (`POST /:id/finalizar`), mesmas guardas e mesmo encerramento da linha `CONTAGEM_FINALIZADA → FINALIZADA`. Evento `AUDITORIA_FINALIZADA` |
| ~~`EM_ANALISE`~~ | ~~`AGUARDANDO_JUSTIFICATIVA`~~ | ~~`auditoria.solicitar_justificativa`~~ | **Removida em 18/11/2026 (RN-57).** Antes: existe ≥1 item com `exige_justificativa` sem justificativa aprovada; com zero pendências, a mesma ação (`POST /:id/solicitar-justificativa`) leva direto a `AGUARDANDO_APROVACAO` |
| ~~`EM_ANALISE`~~ | ~~`AGUARDANDO_APROVACAO`~~ | ~~`auditoria.analisar`~~ | **Removida em 18/11/2026 (RN-57).** Antes: 100% dos itens com `exige_justificativa` têm justificativa **aprovada** (`POST /:id/encaminhar-aprovacao`; senão `422 JUSTIFICATIVAS_PENDENTES`) |
| `EM_ANALISE` | `EM_RECONTAGEM` | `auditoria.recontagem` | Recontagem pedida pelo gestor (`POST /:id/recontagem`), com lista explícita de itens ou os pendentes do cálculo. Não existe com setores livres (RN-49) |
| `AGUARDANDO_JUSTIFICATIVA` | `AGUARDANDO_APROVACAO` | `auditoria.analisar` | **Legado desde 18/11/2026 (RN-57)**: sem rota que a dispare. Antes: 100% dos itens com `exige_justificativa` têm justificativa **aprovada**, não só preenchida. A evidência é opcional (RN-28) |
| `AGUARDANDO_JUSTIFICATIVA` | `EM_ANALISE` | `auditoria.analisar` | **Legado (RN-57)**: a migration `1700000058` levou as auditorias deste status a `EM_ANALISE` por fora do service, com registro no histórico. Prevista na máquina, **sem rota/service que a dispare hoje** |
| `AGUARDANDO_APROVACAO` | `AGUARDANDO_JUSTIFICATIVA` | `auditoria.aprovar` | **Legado desde 18/11/2026 (RN-57)**: `POST /:id/aprovacoes` removida, e `auditoria.aprovar` não existe mais em nenhum perfil. Antes: devolução: parecer (≥20 caracteres) e motivo de devolução obrigatórios; reinicia as etapas de aprovação |
| `AGUARDANDO_APROVACAO` | `EM_ANALISE` | `auditoria.aprovar` | **Legado desde 18/11/2026 (RN-57)**: sem rota. Antes: reprovação: parecer (≥20 caracteres) e motivo obrigatórios; reinicia as etapas de aprovação |
| `AGUARDANDO_APROVACAO` | `FINALIZADA` | `auditoria.aprovar` | **Legado desde 18/11/2026 (RN-57)**: substituída por `CONTAGEM_FINALIZADA`/`EM_ANALISE → FINALIZADA`. Antes: todas as etapas de aprovação configuradas concluídas ⇒ **congela tudo + materializa indicadores** |
| `EM_CONTAGEM` ou `EM_RECONTAGEM` | o mesmo | `auditoria.pausar` | Pausa não muda status nem passa pela máquina; muda `auditoria_contagens.status` para `PAUSADA`. Esta é a pausa **geral**, só do Gestor (o Auditor não tem mais `auditoria.pausar`); a pausa pessoal do auditor não passa por aqui (ver 3.6) |
| `RASCUNHO`/`AGENDADA`/`PREPARANDO`/`EM_CONTAGEM`/`CONTAGEM_FINALIZADA`/`EM_RECONTAGEM`/`EM_ANALISE`/`AGUARDANDO_JUSTIFICATIVA`/`AGUARDANDO_APROVACAO` | `CANCELADA` | `auditoria.cancelar` | Motivo obrigatório (mín. 20 caracteres) |
| `FINALIZADA` | `EM_ANALISE` | `auditoria.reabrir` | Motivo obrigatório + registro em `auditoria_reaberturas` + cópia congelada do resultado anterior; reinicia as etapas de aprovação (sem efeito desde 18/11/2026: não há mais aprovação). De `EM_ANALISE` volta a ser finalizada pelo botão "Finalizar auditoria" |

**Qualquer transição fora desta tabela retorna `409 Conflict` com código `TRANSICAO_INVALIDA`.**

A coluna Permissão repete o que `TRANSICOES` declara, mas `transicionar()` não confere esse campo: quem
barra é o `authorize()` de cada rota. Por isso `POST /:id/solicitar-justificativa` exigia só
`auditoria.solicitar_justificativa`, mesmo quando levava a `AGUARDANDO_APROVACAO` (rota removida em
18/11/2026). Hoje `POST /:id/finalizar` exige `auditoria.finalizar`, de qualquer um dos dois status de
origem.

## 3.3 Implementação

Um único módulo `services/auditoria/statusMachine.js` exporta:

```js
// Cada destino declara a permissão exigida e se exige motivo (≥20 caracteres)
const TRANSICOES = {
  RASCUNHO: {
    AGENDADA:   { permissao: PERM.AUDITORIA_EDITAR },
    PREPARANDO: { permissao: PERM.AUDITORIA_IMPORTAR },
    CANCELADA:  { permissao: PERM.AUDITORIA_CANCELAR, exigeMotivo: true },
  },
  /* ... */
};

// Retorna { statusAnterior, statusNovo } ou lança TransicaoInvalidaError (409)
async function transicionar(client, {
  auditoria,            // linha já travada com SELECT ... FOR UPDATE
  statusNovo, autor, motivo, metadados,
  camposExtras,         // colunas extras gravadas no mesmo UPDATE
  contextoNotificacao,  // dados para os templates do aviso
})
```

As guardas (pendências de negócio) **não** ficam dentro de `transicionar()`: vivem em
`services/auditoria/guards.js` e são avaliadas pelo service chamador, depois de travar a linha e
antes de transicionar. Falha de guarda devolve `422 PENDENCIAS` com a lista completa (RN-30);
transição fora da tabela, ou sem o motivo mínimo quando exigido, devolve `409 TRANSICAO_INVALIDA`.

Além do status e do histórico, `transicionar()` preenche o marco temporal do destino
(`iniciada_em`, `contagem_finalizada_em`, `analise_iniciada_em`, `finalizada_em`, `cancelada_em`,
sempre com `COALESCE` — reabrir e finalizar de novo não apaga a primeira data), grava `audit_logs`
e emite a notificação mapeada para o par `DE->PARA` (`EVENTO_POR_TRANSICAO`). Transição sem
entrada nesse mapa (voltar para `RASCUNHO`, reimportar o saldo) não notifica ninguém, de propósito.

Regras invioláveis da implementação:

1. **Ninguém escreve `UPDATE auditorias SET status = ...` fora deste módulo.** Enforced por code review e por um teste que faz grep no repositório.
2. Toda transição roda **dentro de uma transação** e grava `auditoria_status_historico` na mesma transação. Status e histórico nunca divergem.
3. A linha da auditoria é travada com `SELECT ... FOR UPDATE` antes da verificação de guarda (evita corrida entre dois gestores).
4. Os guards são funções puras testáveis, separadas do SQL (`guards.js`).

## 3.4 Status das entidades filhas

Não confundir com o status da auditoria:

| Entidade | Estados |
|---|---|
| `auditoria_contagens.status` | `ABERTA` ⇄ `PAUSADA`; `ABERTA` ou `PAUSADA` → `FINALIZADA`. `CANCELADA` existe no CHECK, mas nenhum código a grava: cancelar a auditoria não fecha a contagem ativa |
| `auditoria_areas.status` | `PENDENTE` → `EM_CONTAGEM` → `CONCLUIDA`; com setores livres, "Revisar" volta de `CONCLUIDA` a `EM_CONTAGEM` (RN-48) |
| `auditoria_area_auditores.status` (parte de cada auditor no setor, migration 41) | `PENDENTE` → `EM_CONTAGEM` → `CONCLUIDA`; a recontagem devolve a `PENDENTE` só as partes dos setores que receberam itens; com setores livres, bipar de novo ou "Revisar" volta de `CONCLUIDA` a `EM_CONTAGEM` |
| `auditoria_itens_resultado.status_tratativa` | `NAO_APLICAVEL` → `JUSTIFICADA` → `APROVADA` \| `REPROVADA`; `REPROVADA` → `JUSTIFICADA` no reenvio. Item que exige justificativa e ainda não a tem fica `NAO_APLICAVEL`: `PENDENTE` existe no CHECK e nos filtros, mas nenhum código o grava (RN-27). **Desde 18/11/2026 (RN-57)** nenhum item novo sai de `NAO_APLICAVEL`: não há justificativa; a migration `1700000059` voltou para `NAO_APLICAVEL` os itens das auditorias abertas |
| `auditoria_justificativas.status` | `PENDENTE` → `APROVADA` \| `REPROVADA`. Só em dado antigo desde 18/11/2026 (RN-57): não se registra nem se avalia mais justificativa |
| `auditoria_importacoes.status` | `PENDENTE` → `VALIDANDO` → `VALIDADA` → `APLICADA` \| `REJEITADA` |
| `auditoria_scans.status` | `APLICADO` \| `PRODUTO_NAO_ENCONTRADO` \| `ESTORNADO` \| `DESCARTADO` |
| `auditoria_contagem_ia_analises.status` | `ANALISADA` \| `REJEITADA_QUALIDADE` → `CONFIRMADA`; `FALHOU` (falha técnica, terminal) — ver doc 10 |

## 3.5 `situacao` da Agenda de Auditorias (RN-42) — não é status novo

`GET /agenda` devolve `situacao` (`AGENDADA|EM_ANDAMENTO|ATRASADA|CONCLUIDA|CANCELADA`) para cada
evento. Não é uma coluna, não é gravado em lugar nenhum e não passa por `statusMachine.js`: é uma
LEITURA DERIVADA de `status` + `data_prevista`, calculada na hora tanto em JS
(`services/calculo/agenda.js:situacaoDaAgenda`) quanto em SQL (`agenda.repository.js:SITUACAO_SQL`,
montada a partir das mesmas listas). Nenhuma das regras de transição acima muda — a Agenda só lê.

## 3.6 Setores atribuídos — pausa pessoal e finalização com setor aberto (não são status novos)

Nenhuma transição da tabela 3.2 muda. O modelo de setores atribuídos (RN-46, só em auditorias
com `auditorias.setores_atribuidos`) mexe apenas nas entidades filhas de 3.4:

- **Setor × parte.** Cada auditor tem a sua parte (`auditoria_area_auditores`) em cada setor dele.
  O setor (`auditoria_areas.status`) fica `EM_CONTAGEM` quando a primeira parte começa e só vira
  `CONCLUIDA` quando a **última** parte ativa termina. Não há sequência entre setores, e setor
  `CONCLUIDA` nunca volta a abrir, exceto pela recontagem, que reabre (setor e partes ativas →
  `PENDENTE`) só os setores que receberam itens, e, com setores livres, por "Revisar" (RN-48).
- **Finalizar a contagem com setor aberto.** `POST /auditorias/:id/finalizar-contagem` aceita
  `fechar_setores_abertos: true` (o Gestor confirma na tela). Os setores e partes ainda abertos
  passam a `CONCLUIDA` como estão, na mesma transação da finalização, e o fato (setores fechados
  pelo Gestor) é registrado na trilha. Sem a confirmação, setor aberto continua sendo pendência
  (`422 PENDENCIAS`); a área padrão oculta não conta como pendência.
- **Pausa.** Há duas, independentes: a **geral** (`auditoria_contagens.status = PAUSADA`, só o
  Gestor; bloqueia a bipagem de todos, e a fila de leituras fica guardada nos aparelhos) e a
  **pessoal** (`auditoria_pausas_pessoais`, uma aberta por auditor e auditoria; não bloqueia os
  colegas). Pausar de forma pessoal com a contagem já pausada pelo Gestor devolve `409 CONTAGEM_PAUSADA`.
- **Iniciar contagem** exige auditor em todo setor (`SETOR_SEM_AUDITOR` na lista de pendências), exceto
  com setores livres, que iniciam sem setor nenhum (RN-47).
- **Setores livres.** Criar, editar e remover setor vale de `RASCUNHO` a `EM_ANALISE` (RN-48). Encerrar a
  contagem com leitura de código não reconhecido não bloqueia; a pendência continua valendo para
  `FINALIZADA` (RN-14, RN-30).

## 3.7 O que voltar no fluxo não desfaz

> Desde 18/11/2026 (RN-57) não há aprovação nem justificativa nova: a primeira linha só descreve o
> passado, e nas outras a parte de justificativas vale apenas para auditorias antigas.

| Ação | Desfaz | Não desfaz |
|---|---|---|
| Devolver ou reprovar a aprovação | Decisões de `auditoria_aprovacoes` (zeradas) | Justificativas aprovadas: continuam contando, e a auditoria pode ser reencaminhada sem mudança |
| Reabrir auditoria finalizada | Decisões de `auditoria_aprovacoes` (zeradas) | Justificativas aprovadas, que também não ficam editáveis (RN-29) |
| Editar quantidade (`ajustarQuantidade`, só setores livres, até `EM_ANALISE`) | Apuração do item: classificação, criticidade, exigências | Justificativas aprovadas e `status_tratativa`: não são revistas, mesmo que a divergência mude (RN-49) |
