# 10 — Contagem Visual por IA (câmera + OpenAI Vision)

## 10.1 Escopo deste documento

> **Estado atual (out/2026): implementada.** As seções 10.2–10.7 são a análise feita antes do
> código e ficam como registro do raciocínio; o que foi de fato construído — e onde a
> implementação se afastou da análise — está em **§10.8**. Na dúvida, vale a §10.8.

Análise do que já existe no sistema, feita **antes de qualquer código real** da funcionalidade,
conforme processo acordado: mockups (VC01–VC06, aprovados) → esta análise → implementação.

Objetivo: listar exatamente o que a nova funcionalidade **reaproveita sem tocar**, o que
**reaproveita com extensão** (migration/coluna nova, sem mudar o mecanismo) e o único ponto que
exige **decisão de desenho** antes de escrever código. Não é uma proposta de solução — é o
inventário que a proposta vai citar.

Perfil: **AUDITOR**, mobile, dentro de `/auditorias/:id/contagem`. Regra central que atravessa
tudo abaixo: **contagem cega (RN-07)** — nenhuma resposta a este fluxo pode carregar saldo
esperado, divergência, custo ou preço, em nenhuma camada.

## 10.2 O que já existe e se reaproveita sem nenhuma mudança

### Motor de contagem

`POST /auditorias/:id/contagem/scans` (`backend/src/services/contagem/scanService.js`,
`registrarLote`) já é agnóstico à origem da leitura. O único metadado de proveniência é
`tipo_entrada`, e **`'CAMERA'` já é um valor aceito**:

- `auditoria_scans.tipo_entrada` — `CHECK scan_tipo_valido IN ('SCANNER','MANUAL','CAMERA','AJUSTE')`
  (migration `1700000008_contagem.js`).
- `backend/src/validators/contagem.schema.js` — `TIPOS_ENTRADA = ['SCANNER','MANUAL','CAMERA']`. Os
  dois conjuntos não são idênticos de propósito: o CHECK do banco aceita um quarto valor
  (`AJUSTE`), que o enum de entrada do cliente nunca expõe — `AJUSTE` só é gerado internamente por
  `scanService`/`scanRepo` no fluxo de estorno, nunca vem do body de uma requisição.

Ou seja: uma vez que o Auditor confirma a quantidade (VC04), lançar a SKU (VC05 → "Finalizar SKU")
é literalmente um `POST` no mesmo endpoint que a bipagem manual já usa, com
`tipo_entrada: 'CAMERA'` e `quantidade` = `confirmed_quantity` acumulado. **Nenhuma migration é
necessária para isto.** Idempotência (`client_uuid`), agregação em `auditoria_contagem_itens`,
contagem cega nos serializers e no `blindCountGuard` — tudo herdado de graça.

Não criar um segundo caminho de escrita. O VC05/VC06 dos mockups já assumem isso (comentário
explícito no código: "aqui a tela real chamaria o mesmo motor de contagem").

### Setores e rodadas

`auditoria_areas` (setor) e `auditoria_contagens` (rodada) já resolvem "onde" e "quando" um scan
acontece — `contagemService.resolverArea()` e `contagemRepo.ativaDaAuditoria()`. A tela de câmera
herda o mesmo contexto (`area_id`, `contagem_id`) que a tela de contagem atual já resolve antes de
abrir a câmera; não precisa de lógica própria de "setor atual"/"rodada atual".

### Permissão

`auditoria.contar` (`PERM.AUDITORIA_CONTAR`) — já concedida ao perfil `AUDITOR`, já é a permissão
que guarda `/contagem/scans`. Nenhuma permissão nova.

### Barreira de contagem cega

`blindCountGuard` (`backend/src/middlewares/blindCountGuard.js`) varre toda resposta de rota de
contagem e derruba (em não-produção) ou remove (em produção) qualquer campo de saldo/custo/preço/
divergência. Se a análise por IA um dia devolver algo ao front além de `count`/`quality`/
`confidence` (regra 25 do briefing), essa resposta passa pelo mesmo guard — não é preciso reescrever
a barreira, só não vazar nada de resultado apurado nela.

### Storage de arquivo

`backend/src/config/storage.js` (driver `local`, `salvar/abrirLeitura/caminhoAbsoluto/remover`,
hash SHA-256 automático) e `backend/src/middlewares/upload.js` (multer em memória,
`EVIDENCIA_MIMES = {jpeg,png,webp,pdf}`) são a única abstração de arquivo do projeto. A foto da
contagem por IA usa esse mesmo driver — não um segundo storage.

### Parâmetros configuráveis

Padrão de 2 passos, sem exceção, em `backend/src/config/parametros.js` (`CHAVES` +
`CONFIGURACOES_PADRAO`) para limites de negócio (congelados por auditoria via RN-06), e
`backend/src/config/env.js` (schema `zod`, helper `inteiro(padrao, {min,max})`) para variáveis
técnicas de ambiente. `STORAGE_MAX_FILE_MB` + `EVIDENCIA_TAMANHO_MAX_MB` já são o exemplo de
"teto técnico no multer + limite de negócio congelável" — os limites da foto de IA (10 unidades,
3 tentativas, MB máximo) seguem exatamente esse desenho de duas camadas, não um terceiro padrão.

### Offline

`frontend/src/services/offline/scanQueue.js`/`syncEngine.js` já aceitam qualquer `tipo_entrada`
em texto livre — nada no mecanismo de fila precisa mudar. O bloqueio "sem internet não faz análise
por IA" (regra 60 do briefing) se resolve **no ponto de chamada**, não na fila: o serviço da câmera
simplesmente não invoca `scanQueue.enfileirar()` quando offline e mostra o aviso já validado no
mockup VC01, em vez de tentar montar uma decisão sintética.

### OpenAI

Na época desta análise não existia nenhuma integração de IA (`grep` por `openai`/`gpt-`/`vision`
no projeto inteiro: zero ocorrências). Era integração nova, greenfield — sem nada a herdar nem a
desmontar. Hoje ela vive em `backend/src/services/ia/AIVisualCountProvider.js` (§10.8).

## 10.3 O que se reaproveita, mas com extensão de schema

### Evidência da fotografia

`auditoria_evidencias` (migration `1700000010_tratativa.js`) é o único mecanismo de anexo do
projeto: `arquivo_path`, `mime_type`, `tamanho_bytes`, `hash_sha256`, `enviado_por`, soft delete,
imutável pós-encerramento. **Mas ela só se vincula a três escopos hoje** (CHECK
`evidencia_vinculo_coerente`): `AUDITORIA` (solta, sem apontar produto/leitura nenhum), `ITEM`
(exige `item_resultado_id`, que só existe a partir de `CONTAGEM_FINALIZADA` — muito tarde para uma
foto tirada durante a contagem) e `JUSTIFICATIVA`.

**Não existe hoje um jeito de gravar "esta foto gerou este scan".** Para persistir a evidência com
rastreabilidade até a leitura específica (regra 54-55 do briefing: `scan`/leitura, não só
auditoria), é necessária uma migration nova:

- Nova coluna `scan_id BIGINT REFERENCES auditoria_scans(id)` em `auditoria_evidencias` (nullable,
  como `item_resultado_id`/`justificativa_id` já são).
- Novo valor de `escopo` (ex. `'SCAN'`) e ajuste do CHECK `evidencia_vinculo_coerente` para exigir
  `scan_id` quando `escopo='SCAN'`.
- Ajuste equivalente em `evidenciaService`/`evidencia.repository.js` (a função que hoje resolve
  `garantirJanela` por escopo precisa aceitar `SCAN` com a mesma janela de `AUDITORIA`, já que a
  foto acontece durante `EM_CONTAGEM`/`EM_RECONTAGEM`).

Isso é a única migration estrutural que a funcionalidade exige. Tudo o resto do §10.2 já suporta o
fluxo sem mudança de schema.

### Campos específicos da análise por IA

Nenhuma coluna hoje guarda `ai_detected_quantity`, `confirmed_quantity`, `ai_confidence`,
`ai_quality`, `ai_estimated` nem `attempt_number` (regras 55, 42-43, 33 do briefing). Duas opções
de desenho, a decidir na proposta de implementação (não neste documento):

1. Colunas novas em `auditoria_evidencias` (a evidência já é 1:1 com a foto usada).
2. Tabela nova dedicada (`auditoria_contagem_ia_analises` ou nome equivalente), com FK para
   `scan_id` e para a evidência — separa "metadado de análise de IA" de "arquivo genérico".

**Correção pós-revisão**: a primeira versão deste documento recomendava a opção 1 (colunas em
`auditoria_evidencias`) sem examinar o precedente mais próximo do próprio projeto. Existe: migration
`1700000013_erp_integracao.js` criou `auditoria_erp_sincronizacoes` — tabela **dedicada** para o
resultado estruturado de cada chamada a um serviço externo (ERP), em vez de colunas soltas em
`auditorias`. O paralelo é direto: `ai_detected_quantity`/`confirmed_quantity`/`ai_confidence`/
`ai_quality`/`ai_estimated`/`attempt_number` são, igualmente, o resultado estruturado de uma
chamada a um serviço externo (OpenAI), com múltiplas tentativas possíveis por SKU — exatamente o
formato que motivou o projeto a preferir tabela nova da última vez que resolveu esse mesmo problema.
Nenhuma das extensões por `ALTER TABLE` existentes no repositório (`1700000013`, `1700000014`,
`1700000024`) adiciona mais que 1-4 colunas atômicas do domínio central da própria tabela; nenhuma
estende uma tabela genérica reutilizada por múltiplos fluxos (como `auditoria_evidencias`, já
compartilhada por AUDITORIA/ITEM/JUSTIFICATIVA) com um bloco de colunas específicas de um único
subtipo de uso — que é exatamente o cheiro que levou o ERP a virar tabela separada.

**Recomendação revisada: opção 2**, tabela nova (`auditoria_contagem_ia_analises` ou equivalente),
com FK para `scan_id` (nullable até o scan ser de fato registrado — a análise acontece **antes** da
confirmação, regra 78 do briefing: IA sugere, Auditor confirma depois) e para a evidência da foto.
Isso também resolve de graça o rastreio das tentativas rejeitadas (regra 58 do briefing — distinguir
foto aceita, foto que exigiu nova tentativa, foto final estimada) sem forçar `auditoria_evidencias`
a carregar um `attempt_number`/estado que não faz sentido para evidências de outros escopos.

## 10.4 Decisão de desenho pendente (única)

**Onde o auditor confirma/corrige a quantidade decide o formato do POST final para
`/contagem/scans`:**

- Se a confirmação (VC04) é o único ponto de verdade, o front acumula localmente (VC05) e só
  registra 1 scan por SKU no "Finalizar SKU" (VC05→VC06), com `quantidade` = soma de
  `confirmed_quantity` das fotos. É o que os mockups já assumem.
- Alternativa (não escolhida nos mockups, citada aqui por completude): 1 scan por foto confirmada,
  em vez de 1 por SKU. Mudaria a granularidade da auditoria (mais linhas em `auditoria_scans`, uma
  por foto) sem mudar nada de schema.

Os mockups aprovados (VC01-VC06) já resolvem essa dúvida na prática: **1 scan por SKU**, no
"Finalizar SKU". Este documento só registra que a decisão existe e onde ela foi tomada.

## 10.5 Rota nova necessária: análise da imagem

Não existe endpoint de análise por IA. É rota nova, não extensão de rota existente — porque o
briefing exige que a análise aconteça **no backend** (Mobile → Backend → OpenAI → Mobile, nunca
Mobile → OpenAI direto, regra 17), e nenhuma rota atual tem esse formato (upload de imagem +
resposta estruturada síncrona).

Desenho sugerido (a confirmar na proposta de implementação, não decidido aqui). *Implementado
assim, com três rotas a mais — confirmar, acumulado e finalizar-sku; ver §10.8.*

- `POST /auditorias/:id/contagem/foto/analisar` — recebe a imagem (multipart, reaproveitando
  `upload.js`) + `sku_id`/`codigo_produto`, `area_id`, `contagem_id`, `capture_uuid` (regra 59,
  idempotência de captura). Autorização: **só** `auditoria.contar`, mesma permissão do resto do
  módulo — decisão confirmada com o usuário: `PERMISSOES_POR_PERFIL[PERFIS.AUDITOR]`
  (`backend/src/config/constants.js`) hoje **não inclui** `evidencia.enviar` (só
  GESTOR_AUDITORIA/GESTOR_LOJA têm); a foto de contagem grava em `auditoria_evidencias` (escopo
  novo `SCAN`, §10.3) sem checar essa permissão, para não ampliar o que o Auditor pode fazer em
  evidência de tratativa em geral (RN-28), fora deste fluxo específico. Nunca confia no
  `sku_id`/`codigo_produto` do cliente sem revalidar contra o catálogo (regra 75).
- Chama um `VisualCountingService` novo (`backend/src/services/contagem/` — mesma pasta dos outros
  services de contagem, não uma pasta separada), que por sua vez chama um `AIVisualCountProvider`
  novo (`backend/src/services/ia/` ou equivalente) — único ponto que fala com o SDK oficial da
  OpenAI (regra 20-22). Envia só o mínimo necessário (foto + SKU + nome do produto), nunca saldo/
  contagem anterior/divergência (regra 23).
- Resposta passa pelo mesmo whitelist/serializer discipline do resto do módulo — nunca devolve
  JSON bruto do modelo, prompt, tokens ou status HTTP cru ao frontend (regra 38).
- **Atenção ao registrar a rota**: `blindCountGuard` não é global — é aplicado rota a rota em
  `auditorias.routes.js` (cada `router.post`/`.get` de contagem inclui o middleware explicitamente).
  A rota nova de análise precisa incluí-lo manualmente; esquecer não quebra nada em teste (a análise
  não tem por que vazar saldo), mas remove a última linha de defesa caso o `VisualCountingService`
  um dia componha a resposta com algum campo que não devia sair.

## 10.6 Variáveis de ambiente novas

Seguindo o padrão de `env.js` (§10.2), candidatas (nomes exatos a confirmar na implementação).
*Implementadas com estes nomes, mais `OPENAI_TIMEOUT_MS` (padrão 20000); padrões atuais:
`VISUAL_COUNT_ENABLED=false`, `OPENAI_VISION_MODEL=gpt-6-luna`, `VISUAL_COUNT_MAX_IMAGE_MB=8`.*

```
OPENAI_API_KEY               (segredo, nunca logado)
OPENAI_VISION_MODEL          (string, configurável — não hardcode de modelo)
VISUAL_COUNT_ENABLED         (bool(false))
VISUAL_COUNT_MAX_IMAGE_MB    (inteiro, mesmo padrão de STORAGE_MAX_FILE_MB)
```

Limites de negócio (10 unidades/foto, 3 tentativas) vão em `parametros.js` (`CHAVES` +
`CONFIGURACOES_PADRAO`), congeláveis por auditoria — não em `env.js`, que é só para o técnico
(mesma distinção que já existe entre `EVIDENCIA_TAMANHO_MAX_MB` e `STORAGE_MAX_FILE_MB`).

## 10.7 Resumo executivo

| Peça | Reaproveita sem mudar | Exige extensão |
|---|---|---|
| Motor de contagem (`scanService`, `auditoria_scans`) | ✅ `tipo_entrada='CAMERA'` já existe | — |
| Setor/rodada | ✅ | — |
| Permissão | ✅ `auditoria.contar` | — |
| Contagem cega (`blindCountGuard`) | ✅ | — |
| Storage de arquivo | ✅ driver local | — |
| Parâmetros configuráveis | ✅ padrão de 2 passos | — |
| Fila offline | ✅ (bloqueio fica no ponto de chamada) | — |
| Evidência da foto | parcial | migration: `scan_id` + `escopo='SCAN'` em `auditoria_evidencias` |
| Metadado de IA (`ai_detected_quantity` etc.) | — | tabela nova (`auditoria_contagem_ia_analises`, precedente: `auditoria_erp_sincronizacoes`) |
| Rota de análise por IA | — | endpoint novo + `blindCountGuard` explícito, `VisualCountingService` + `AIVisualCountProvider` novos |
| Integração OpenAI | — | greenfield, sem nada a herdar |

Conclusão: a funcionalidade é, na maior parte, **uma nova forma de entrada alimentando o motor
já existente** (exatamente como o briefing pede, regra 51) — não uma arquitetura paralela. O único
ponto genuinamente novo é a análise por IA em si (rota, service, provider, integração OpenAI) e a
extensão pontual de `auditoria_evidencias` para rastrear a foto até o scan que ela gerou.

## 10.8 Implementação (estado atual)

> **Atualização (03/11/2026) — migration 044.** O limite de itens por foto subiu de 10 para 50 e
> passou a vir do parâmetro `visual_count.max_itens_por_foto`, que já existia (com padrão 10) e já
> aparecia em Configurações, mas que **nenhuma linha do backend lia** — mudar o valor na tela não
> surtia efeito. O 10 estava fixo em seis pontos: os dois CHECKs da tabela, o schema da resposta da
> IA, o texto do prompt, o validador `confirmarFotoSchema` e duas validações do serviço.
>
> Agora: o CHECK aceita 0–100 e é só sanidade de coluna; `confirmarFotoSchema` valida o mesmo teto
> absoluto (um schema estático não conhece o parâmetro congelado da auditoria); e o limite de
> NEGÓCIO é o parâmetro, por rede/regional/loja/auditoria, congelado no início (RN-06) e aplicado
> pelo `VisualCountingService`, com a mensagem de erro citando o valor vigente. O schema enviado à
> OpenAI e o prompt também passam a usá-lo, então o modelo nem consegue devolver acima do teto e é
> instruído a pedir nova foto em vez de chutar quando a cena tem mais do que cabe.
>
> Acima de 100 o caminho não é um número maior, e sim fotografar em partes — o fluxo já soma várias
> capturas na mesma SKU. Contar muitos itens idênticos é onde um modelo de visão mais erra, e erra
> com confiança alta; o valor confirmado pelo auditor continua gravado ao lado do da IA, e é essa
> diferença que mostra se 50 é realista para cada tipo de produto.
>
> **O que esta atualização não alcançou:** a tela de confirmação continua limitada a 10 — ver
> "Divergências conhecidas", no fim desta seção.

O desenho da análise foi seguido, com a opção 2 do §10.3 (tabela dedicada) e 1 scan por SKU
(§10.4).

### Modelo de dados — migration `1700000028_contagem_visual_ia.js`

- `auditoria_evidencias` ganhou `scan_id` (FK para `auditoria_scans`) e o escopo `SCAN`, com o
  CHECK `evidencia_vinculo_coerente` exigindo `scan_id` só nesse escopo. O mesmo escopo também é
  usado pela foto do código bipado sem cadastro, quando o auditor a envia (RN-10,
  `scanService.anexarFotoPendencia`).
- Tabela nova `auditoria_contagem_ia_analises`: uma linha por foto analisada, com `capture_uuid`
  único (idempotência), `tentativa` (1–3), `ai_detected_quantity` e `confirmed_quantity` (0–100 desde a migration
  044), `ai_quality` (`good|acceptable|poor`), `ai_confidence` (`high|medium|low`), `ai_estimated`,
  `retry_recommended`/`retry_reason`, `modelo`, `status`, e os dados do arquivo (preenchidos só
  na confirmação). `scan_id` e `evidencia_id` ficam nulos até "Finalizar SKU".
- Status: `ANALISADA` ou `REJEITADA_QUALIDADE` → `CONFIRMADA`; `FALHOU` para falha técnica.
- Trigger `ia_analises_imutaveis`: proíbe `DELETE`, proíbe alterar o resultado bruto da IA, e
  deixa a confirmação e o vínculo com o scan acontecerem uma única vez cada.

### Rotas (`auditorias.routes.js`)

Todas exigem só `auditoria.contar` (o Auditor continua sem `evidencia.enviar`) e todas passam por
`blindCountGuard` explicitamente:

| Rota | O que faz |
|---|---|
| `POST /auditorias/:id/contagem/foto/analisar` | multipart (`arquivo`) + código do produto, área, `capture_uuid`; limite `limiteIA` (`RATE_LIMIT_IA_MAX` por usuário/minuto) |
| `POST /auditorias/:id/contagem/foto/:analiseId/confirmar` | quantidade confirmada (schema: 0–100; serviço: até `visual_count.max_itens_por_foto`) + a foto; grava o arquivo no `storage` |
| `GET /auditorias/:id/contagem/foto/acumulado` | fotos confirmadas da SKU e `total_confirmado` (VC05) |
| `POST /auditorias/:id/contagem/foto/finalizar-sku` | registra o scan e cria as evidências (VC05→VC06) |

### Serviços

- `services/contagem/VisualCountingService.js` orquestra: `analisar`, `confirmar`,
  `acumuladoDaSku`, `finalizarSku`.
- `services/ia/AIVisualCountProvider.js` é o único ponto que importa o SDK `openai`
  (`responses.parse` com saída estruturada validada por zod). Envia só a imagem, o código e o
  nome do produto — nunca saldo, contagem anterior ou divergência. Erro da OpenAI vira
  `ServicoExternoError` genérico, sem corpo bruto.
- `serializers/visualCount.serializer.js` devolve apenas `id`, `status`, `tentativa`, `count`,
  `confirmed_quantity`, `quality`, `confidence`, `estimated`, `retry_recommended`, `retry_reason`
  — o nome do modelo fica de fora.

### Regras aplicadas no servidor

- Com `VISUAL_COUNT_ENABLED=false` a análise é recusada (`CONTAGEM_VISUAL_DESABILITADA`); ligar a
  flag sem `OPENAI_API_KEY` impede o servidor de subir.
- Imagem aceita: JPEG, PNG ou WEBP (sem PDF). Tamanho: teto técnico no upload
  (`VISUAL_COUNT_MAX_IMAGE_MB`, env) e limite de negócio congelado na auditoria
  (`visual_count.tamanho_maximo_mb`, padrão 8 MB).
- O código do produto é sempre resolvido contra o catálogo da loja, como na bipagem.
- A tentativa é calculada no servidor, nunca recebida do cliente: conta as análises da mesma
  contagem/área/produto desde a última foto confirmada. Até `visual_count.max_tentativas_captura`
  (padrão 3), uma foto com nova tentativa recomendada fica `REJEITADA_QUALIDADE`; na última
  tentativa ela é aceita como **estimativa** (`ai_estimated = true`).
- Resposta da IA fora de 0 a `visual_count.max_itens_por_foto` (padrão 50, congelado na auditoria) é
  tratada como inválida e não é gravada.
- Só quem capturou a foto pode confirmá-la; a confirmação grava `confirmed_quantity` ao lado do
  valor da IA (corrigir a IA fica na trilha, não é erro do auditor).
- "Finalizar SKU" roda sob trava consultiva por (contagem, área, produto), confere que o total
  enviado é igual à soma das confirmadas no banco (senão `ACUMULADO_DESATUALIZADO`), grava **um**
  scan `tipo_entrada = 'CAMERA'` por `scanService.registrarLote` e cria uma evidência `SCAN` por
  foto, todas no mesmo scan (descrição "Estimativa por IA" quando estimada).

### Frontend

Telas em `frontend/src/pages/contagem/foto/` (Identificar, Captura, Analisando, Resultado,
Acumulado, Sucesso). O botão "Contar por foto" aparece na tela de contagem só no celular e com a
contagem não pausada. Sem rede, a identificação da SKU continua (catálogo local) mas o botão de
análise fica desabilitado — nada vai para a fila offline.

### Divergências conhecidas entre parâmetro e código

- `visual_count.max_itens_por_foto` vale no backend (padrão 50), mas `ContagemFotoResultadoPage.js`
  mantém `MAX_POR_FOTO = 10`: a tela reduz a 10 a quantidade vinda da IA e não deixa confirmar mais
  do que isso. Pela tela, o limite real por foto continua 10, e uma foto com 18 unidades é
  apresentada como 10.
- `visual_count.max_tentativas_captura` é lido pelo serviço, mas o CHECK `ia_analise_tentativa_valida`
  só aceita 1–3 e `ContagemFotoAnalisandoPage.js` escreve "de 3" fixo. Um valor acima de 3 esbarra no
  banco, e um valor menor fica errado na tela.
- O comentário de `env.js` diz que, sem chave, o botão "Contar por foto" não aparece; na tela de
  contagem a condição é só celular + contagem não pausada. Quem bloqueia de fato é o servidor.
