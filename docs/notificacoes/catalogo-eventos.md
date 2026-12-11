# Catálogo de eventos de notificação

Fonte da verdade: `backend/src/services/notificacao/catalogo/*.js`. Estas
tabelas são mantidas à mão a partir dele — se divergir, o código manda. São **38
eventos** (o número que `test/unit/notificacao/catalogoEventos.test.js`
confere).

> **18/11/2026 (RN-57):** a justificativa da loja e a aprovação saíram do sistema.
> Nove eventos listados abaixo estão **descontinuados** (`EVENTOS_DESCONTINUADOS` em
> `catalogoEventos.js`): AUDITORIA_JUSTIFICATIVA_SOLICITADA, _REGISTRADA, _APROVADA,
> _REPROVADA, _PENDENTE, AUDITORIA_APROVACAO_SOLICITADA, AUDITORIA_APROVACAO_PENDENTE,
> AUDITORIA_DEVOLVIDA e AUDITORIA_REPROVADA. Saem do catálogo (o seed 05 desativa o
> tipo, sem apagar o histórico), nada os dispara e `eventoService.emitir` os ignora.
> As linhas ficam nas tabelas só como registro.

A tradução para os nomes em inglês do pedido original está na coluna
"correspondência", só para referência de quem comparar com aquele texto; o
sistema usa os códigos em português, mantendo consistência com o resto do
domínio (`AUDITORIA_FINALIZADA`, não `AUDIT_FINALIZED`).

## Auditorias

| Código | Nome | Prioridade | Modo | Correspondência |
|---|---|---|---|---|
| `AUDITORIA_CRIADA` | Auditoria criada | Informativa | SYNC | AUDIT_CREATED |
| `AUDITORIA_AGENDADA` | Auditoria agendada | Informativa | SYNC | AUDIT_SCHEDULED |
| `AUDITORIA_REAGENDADA` | Auditoria reagendada | Atenção | SYNC | AUDIT_RESCHEDULED |
| `AUDITORIA_PARTICIPANTE_ADICIONADO` | Participante adicionado | Importante | SYNC | AUDIT_ASSIGNED / AUDIT_TEAM_UPDATED |
| `AUDITORIA_PARTICIPANTE_REMOVIDO` | Participante removido | Atenção | SYNC | AUDIT_TEAM_UPDATED |
| `AUDITORIA_CANCELADA` | Auditoria cancelada | Atenção | SYNC | — |

## Contagem

| Código | Nome | Prioridade | Modo |
|---|---|---|---|
| `AUDITORIA_INICIADA` | Contagem iniciada | Atenção | SYNC |
| `AUDITORIA_CONTAGEM_PAUSADA` | Contagem pausada | Informativa | SYNC |
| `AUDITORIA_CONTAGEM_RETOMADA` | Contagem retomada | Informativa | SYNC |
| `AUDITORIA_CONTAGEM_FINALIZADA` | Contagem finalizada | Atenção | SYNC |
| `AUDITORIA_CONTAGEM_REABERTA` | Contagem reaberta | Atenção | SYNC |
| `AUDITORIA_RECONTAGEM_GERADA` | Recontagem gerada | Atenção | SYNC |

## Setores

| Código | Nome | Prioridade | Modo | Contagem cega |
|---|---|---|---|---|
| `AUDITORIA_SETOR_INICIADO` | Setor iniciado | Informativa | SYNC | — |
| `AUDITORIA_CODIGO_NAO_IDENTIFICADO` | Produto sem SKU bipado | Importante | SYNC | Só o código lido, o auditor, a foto e a observação dele — nada de saldo nem divergência (RN-07) |
| `AUDITORIA_SETOR_CONCLUIDO` | Setor concluído | Informativa | SYNC | Texto nunca cita número de divergência |
| `AUDITORIA_SETORES_CONCLUIDOS` | Todos os setores concluídos | Atenção | SYNC | — |

## Divergências

| Código | Nome | Prioridade | Modo | Obrigatório |
|---|---|---|---|---|
| `AUDITORIA_EM_ANALISE` | Auditoria em análise | Informativa | SYNC | — |
| `ESTOQUE_DIVERGENCIA_RELEVANTE` | Divergência relevante | Importante | SYNC | — |
| `ESTOQUE_DIVERGENCIA_CRITICA` | Divergência crítica | Crítica | SYNC | Sim |
| `ESTOQUE_INDICE_DIVERGENCIA_ALTO` | Índice de divergência alto | Crítica | SYNC | Sim |

## Justificativas

| Código | Nome | Prioridade | Modo | Destinatário dinâmico |
|---|---|---|---|---|
| `AUDITORIA_JUSTIFICATIVA_SOLICITADA` | Justificativa solicitada | Importante | SYNC | — |
| `AUDITORIA_JUSTIFICATIVA_REGISTRADA` | Justificativa registrada | Informativa | SYNC | — |
| `AUDITORIA_JUSTIFICATIVA_APROVADA` | Justificativa aprovada | Informativa | SYNC | `autorId` — o autor da justificativa |
| `AUDITORIA_JUSTIFICATIVA_REPROVADA` | Justificativa reprovada | Importante | SYNC | `autorId` — o autor da justificativa |

## Encerramento

| Código | Nome | Prioridade | Modo | Obrigatório |
|---|---|---|---|---|
| `AUDITORIA_APROVACAO_SOLICITADA` | Aprovação solicitada | Importante | SYNC | — |
| `AUDITORIA_ETAPA_APROVADA` | Etapa de aprovação concluída | Informativa | SYNC | — |
| `AUDITORIA_DEVOLVIDA` | Auditoria devolvida | Importante | SYNC | — |
| `AUDITORIA_REPROVADA` | Auditoria reprovada | Importante | SYNC | — |
| `AUDITORIA_FINALIZADA` | Auditoria finalizada | Importante | SYNC | — |
| `AUDITORIA_REABERTA` | Auditoria reaberta | **Crítica** | SYNC | **Sim** |

## Prazos (POLLED — detectados pelo worker, não por uma ação)

| Código | Nome | Prioridade | Detecção |
|---|---|---|---|
| `AUDITORIA_PRAZO_PROXIMO` | Prazo da auditoria próximo | Informativa | `data_prevista` a até N dias (`notificacao.dias_antecedencia_prazo`, padrão 1) |
| `AUDITORIA_AGENDADA_VENCIDA` | Auditoria atrasada | Atenção | `data_prevista` já passou sem iniciar (`dias_agendada_vencida`, padrão 1) |
| `AUDITORIA_CONTAGEM_PARADA` | Contagem parada | Atenção | Em `EM_CONTAGEM` há mais de N dias (`dias_contagem_parada`, padrão 3) |
| `AUDITORIA_APROVACAO_PENDENTE` | Aprovação pendente há dias | Importante | Em `AGUARDANDO_APROVACAO` há mais de N dias (`dias_aprovacao_pendente`, padrão 2) |
| `AUDITORIA_JUSTIFICATIVA_PENDENTE` | Justificativa pendente há dias | Atenção | Em `AGUARDANDO_JUSTIFICATIVA` há mais de N dias (`dias_justificativa_pendente`, padrão 2) |

## Estoque e importação

| Código | Nome | Prioridade | Modo |
|---|---|---|---|
| `ESTOQUE_IMPORTACAO_CONCLUIDA` | Importação concluída | Informativa | SYNC |
| `ESTOQUE_IMPORTACAO_REJEITADA` | Importação rejeitada | Importante | SYNC |
| `ESTOQUE_PRODUTOS_NAO_IDENTIFICADOS` | Produtos não identificados | Atenção | SYNC |

## Usuários

| Código | Nome | Prioridade | Modo |
|---|---|---|---|
| `USUARIO_CRIADO` | Usuário criado | Informativa | SYNC |
| `USUARIO_ATIVADO` | Usuário reativado | Informativa | SYNC |
| `USUARIO_DESATIVADO` | Usuário desativado | Atenção | SYNC |
| `USUARIO_IMPORTACAO_CONCLUIDA` | Usuários importados em massa | Informativa | SYNC |
| `USUARIO_PERFIL_ALTERADO` | Permissões alteradas | Importante | SYNC |

## Sistema

| Código | Nome | Prioridade | Modo | Obrigatório |
|---|---|---|---|---|
| `SISTEMA_INTEGRACAO_FALHOU` | Falha de integração | Importante | SYNC | — |
| `SISTEMA_IMPORTACAO_FALHOU` | Falha técnica de importação | Importante | SYNC | — |
| `SISTEMA_ENVIO_FALHOU` | Falha de envio de notificação | Atenção | SYNC | — |
| `SISTEMA_ERRO_CRITICO` | Erro crítico do sistema | Crítica | SYNC | Sim |

`SISTEMA_INTEGRACAO_FALHOU` e `SISTEMA_ERRO_CRITICO` estão no catálogo (com
regras, templates e testes), mas hoje **nenhum service os emite** — só
aparecem em `catalogo/sistema.js` e nos testes. Quem ligar um emissor real
não precisa mexer no catálogo nem nas regras.

## Eventos deliberadamente fora do catálogo

Cada um destes tinha correspondente direto no pedido original, e não entrou
porque não existe uma transição real no domínio para ele — ver
`docs/09-plano-de-fases.md` e os services de cada módulo antes de
reconsiderar.

| Não implementado | Motivo |
|---|---|
| `NONCONFORMITY_*` | Não conformidade é uma **view derivada** de `auditoria_itens_resultado` (`naoConformidadeService.js`), sem tabela nem ciclo de vida próprios — não existe "criar", "atribuir" ou "resolver" uma não conformidade como ação isolada. |
| `ACTION_PLAN_*` | Não existe plano de ação no sistema: a leitura agregada que levava esse nome foi removida em out/2026 (commit `da351c6`) e nunca teve entidade própria. `AUDITORIA_JUSTIFICATIVA_*` cobre o ciclo de tratativa. |
| `RECOUNT_STARTED` / `RECOUNT_COMPLETED` | Cobertos por `AUDITORIA_RECONTAGEM_GERADA` (a abertura) e `AUDITORIA_CONTAGEM_FINALIZADA` (o fechamento de qualquer contagem, incluindo uma recontagem). |

## Obrigatoriedade

Um evento `obrigatorio: true` não pode ficar **sem nenhuma regra ativa** — a
tela recusa remover a última. O admin pode trocar quem recebe, nunca zerar.
São os quatro eventos mais graves do catálogo: `AUDITORIA_REABERTA`,
`ESTOQUE_DIVERGENCIA_CRITICA`, `ESTOQUE_INDICE_DIVERGENCIA_ALTO`,
`SISTEMA_ERRO_CRITICO`.

### Produto sem SKU bipado

`AUDITORIA_CODIGO_NAO_IDENTIFICADO` é emitido por
`services/contagem/scanService.js` quando o auditor bipa um código sem
cadastro na loja e envia a foto do produto (`anexarFotoPendencia`) ou uma
observação/sugestão de produto, com ou sem foto (`registrarNotaPendencia`).
Os dois caminhos usam a mesma ocorrência: é um aviso por código em cada
auditoria, e o que chegar depois do primeiro não gera outro. Vai para os
participantes com papel `GESTOR`, com link para
`/auditorias/:id/contagem/pendencias` (vincular, cadastrar o SKU ou
descartar). A observação aparece no e-mail; o produto sugerido, não. Ver
`docs/04-regras-de-negocio.md`.

## Destinatários padrão

É o campo `destinatarios` de cada evento. `P(...)` são participantes da
auditoria com aqueles papéis; os demais são perfis, resolvidos pelo escopo da
loja do evento; `autorId` e `participanteUsuarioId` vêm do contexto da emissão.
O autor do fato é retirado da lista quando há mais de um destinatário, a menos que o
parâmetro `notificacao.avisar_autor` esteja ligado (nasce desligado).

Os textos dos avisos identificam a auditoria pelo código da loja (`ctx.loja.codigo`), não
pelo número da auditoria.

Esta lista **continua valendo em produção**, não só no primeiro deploy: ver
"A regra concede canal, não cria destinatário" em `regras-de-envio.md`.

| Destinatários | Eventos |
|---|---|
| `P(GESTOR)` | `AUDITORIA_CONTAGEM_PAUSADA`, `AUDITORIA_CONTAGEM_RETOMADA`, `AUDITORIA_SETOR_INICIADO`, `AUDITORIA_CODIGO_NAO_IDENTIFICADO`, `AUDITORIA_SETOR_CONCLUIDO`, `AUDITORIA_SETORES_CONCLUIDOS`, `AUDITORIA_EM_ANALISE`, `AUDITORIA_JUSTIFICATIVA_REGISTRADA`, `AUDITORIA_PRAZO_PROXIMO`, `AUDITORIA_AGENDADA_VENCIDA`, `AUDITORIA_CONTAGEM_PARADA`, `AUDITORIA_APROVACAO_PENDENTE` |
| `P(GESTOR)` + `GESTOR_LOJA` | `AUDITORIA_CRIADA`, `AUDITORIA_INICIADA`, `AUDITORIA_CONTAGEM_FINALIZADA`, `AUDITORIA_DEVOLVIDA`, `AUDITORIA_JUSTIFICATIVA_PENDENTE`, `ESTOQUE_DIVERGENCIA_RELEVANTE` |
| `P(GESTOR)` + `GESTOR_AUDITORIA` | `AUDITORIA_CONTAGEM_REABERTA`, `AUDITORIA_APROVACAO_SOLICITADA`, `AUDITORIA_ETAPA_APROVADA` |
| `P(GESTOR)` + `GESTOR_LOJA` + `GESTOR_AUDITORIA` | `AUDITORIA_REPROVADA` |
| `P(GESTOR)` + `GESTOR_LOJA` + `DIRETORIA` | `ESTOQUE_DIVERGENCIA_CRITICA` |
| `P(GESTOR)` + `GESTOR_LOJA` + `DIRETORIA` + `GESTOR_AUDITORIA` | `ESTOQUE_INDICE_DIVERGENCIA_ALTO` |
| `P(GESTOR, AUDITOR)` | `AUDITORIA_RECONTAGEM_GERADA` |
| `P(GESTOR, AUDITOR)` + `GESTOR_LOJA` | `AUDITORIA_REAGENDADA`, `AUDITORIA_CANCELADA` |
| `P(GESTOR, AUDITOR)` + `GESTOR_LOJA` + `ADMIN` | `AUDITORIA_AGENDADA` |
| `P(GESTOR, AUDITOR)` + `GESTOR_LOJA` + `DIRETORIA` | `AUDITORIA_FINALIZADA` |
| `ADMIN` + `P(GESTOR)` + `DIRETORIA` | `AUDITORIA_REABERTA` |
| `GESTOR_LOJA` + `P(RESPONSAVEL_LOJA)` | `AUDITORIA_JUSTIFICATIVA_SOLICITADA` |
| `participanteUsuarioId` | `AUDITORIA_PARTICIPANTE_ADICIONADO`, `AUDITORIA_PARTICIPANTE_REMOVIDO` |
| `autorId` | `AUDITORIA_JUSTIFICATIVA_APROVADA`, `AUDITORIA_JUSTIFICATIVA_REPROVADA`, `ESTOQUE_IMPORTACAO_CONCLUIDA` |
| `autorId` + `GESTOR_AUDITORIA` | `ESTOQUE_IMPORTACAO_REJEITADA`, `ESTOQUE_PRODUTOS_NAO_IDENTIFICADOS` |
| `ADMIN` | `USUARIO_CRIADO`, `USUARIO_ATIVADO`, `USUARIO_DESATIVADO`, `USUARIO_IMPORTACAO_CONCLUIDA`, `USUARIO_PERFIL_ALTERADO`, `SISTEMA_INTEGRACAO_FALHOU`, `SISTEMA_ENVIO_FALHOU`, `SISTEMA_ERRO_CRITICO` |
| `ADMIN` + `autorId` | `SISTEMA_IMPORTACAO_FALHOU` |

## Grupos, na tela "Regras de envio"

`Auditorias`, `Contagem`, `Setores`, `Divergências`, `Justificativas`,
`Encerramento`, `Prazos`, `Estoque e importação`, `Usuários`, `Sistema`.
