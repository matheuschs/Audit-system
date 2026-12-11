# 02 — Modelo de Dados

PostgreSQL 16. Todas as tabelas principais possuem `created_at`, `updated_at`, `created_by`, `updated_by`.
Exclusão lógica (`deleted_at`) apenas em cadastros; **registros de auditoria nunca são excluídos**.

Fonte da verdade do schema: `db/migrations/` (node-pg-migrate, 47 arquivos, de
`1700000001_extensoes.js` a `1700000047_notas_leitura_sem_cadastro.js`, a última
de 04/11/2026). Os blocos `sql` abaixo resumem cada tabela; em caso de dúvida,
vale a migration. Extensões obrigatórias: `citext`, `btree_gist`, `unaccent`,
`pgcrypto` (migration 01) e `pg_trgm` (migration 18). Funções de apoio comuns:
`set_updated_at()` (trigger de `updated_at`) e `impedir_alteracao()` (recusa
qualquer alteração com `REGISTRO_IMUTAVEL`).

> **Imutabilidade por trigger (migration 069, 08/12/2026):** `auditorias_finalizada_imutavel`,
> `snapshots_cabecalho_congelado`, `snapshot_itens_versao_substituida`, `ajustes_quantidade_so_anexar`,
> `movimentacoes_fato_imutavel` e `contagem_itens_imutaveis_pos_encerramento` fecham as lacunas da RN-32
> (ver RN-32); `impedir_alteracao_scan` passou a exigir também `sl.apagando_auditorias` para apagar leitura
> de auditoria `FINALIZADA`.

---

## 2.1 Mudanças propostas em relação à lista da seção 45

O documento pediu análise crítica da estrutura. Estas são as alterações propostas e o motivo de cada uma:

| Seção 45 propôs | Proposta | Motivo |
|---|---|---|
| `auditoria_equipes` + `auditoria_usuarios` | **Uma só: `auditoria_participantes`** | Duas tabelas para a mesma relação N:N geram ambiguidade sobre qual é a fonte da verdade. O papel (`GESTOR`/`AUDITOR`/`OBSERVADOR`) é atributo do vínculo. |
| `auditoria_recontagens` | **Eliminada** — absorvida por `auditoria_contagens` | Recontagem *é* uma contagem, com `numero = 2` e `escopo = PARCIAL`. Tabela separada duplicaria toda a lógica de scans, itens e finalização. Uma 3ª contagem sai de graça. Vale para as auditorias sem `setores_livres`; nas demais a recontagem é a edição da quantidade, em `auditoria_ajustes_quantidade` (2.9). |
| `auditoria_snapshot` | **`auditoria_snapshots` (cabeçalho) + `auditoria_snapshot_itens`** | Permite reimportar o arquivo enquanto a auditoria está em `PREPARANDO`, versionando as tentativas, e guarda totais/hash para prova de integridade. |
| `auditoria_divergencias` | **`auditoria_itens_resultado`** (todos os itens) + **view** `vw_auditoria_divergencias` | Guardar só divergências obriga a recalcular conformes por JOIN toda vez que alguém abre um relatório. Uma linha por produto auditado torna todo indicador uma agregação simples. A view preserva a semântica pedida. |
| `configuracoes` (chave-valor plana) | **`configuracoes` com escopo hierárquico** | Sem escopo, não é possível ter tolerância diferente por loja ou parâmetro congelado por auditoria — que é exigência das seções 17, 23 e 58. |
| `criticidades` | **`criticidade_faixas` com `EXCLUDE` constraint** | O banco garante que as faixas não se sobreponham nem deixem buracos. Sem isso, um erro de cadastro classifica errado e ninguém percebe. |
| — | **+ `regionais`, `marcas`** | Seção 40 exige filtro por regional/marca e seção 31 exige ranking por regional. Texto livre inviabiliza agregação confiável. |
| — | **+ `refresh_tokens`** | Exigido pela seção 41 (revogação real de sessão). |
| — | **+ `auditoria_importacoes` / `_erros` / `importacao_mapeamentos`** | Seção 7 exige validação e mapeamento de colunas reutilizável. |
| — | **+ `auditoria_indicadores`** | Materialização exigida pela seção 48 (dashboards não podem agregar milhões de scans). |
| — | **+ `auditoria_reaberturas`** | Exigido pela seção 58. |
| `usuarios_perfis` | **+ `escopo_tipo` / `escopo_id`** | Gestor de Loja precisa ser gestor *de uma loja*, não de todas. Sem isso a seção 5 não é implementável com segurança. |

---

## 2.2 Diagrama de relacionamentos (núcleo)

```
regionais ──┐
marcas ─────┼──► lojas ──────────────────► auditorias ◄─── usuarios
            │      │                            │
            │      └──► produtos (catálogo ÚNICO, migration 52)
produtos ───┼──► produtos_codigos_barras        ├──► auditoria_participantes ──► usuarios
            │                                   ├──► auditoria_areas ──► auditoria_area_auditores ──► usuarios
            │                                   ├──► auditoria_pausas_pessoais
            │                                   ├──► auditoria_status_historico
            │                                   ├──► auditoria_importacoes ──► auditoria_importacao_erros
            │                                   │
            │                                   ├──► auditoria_snapshots ──► auditoria_snapshot_itens ──┐
            │                                   │                                                        │
            │                                   ├──► auditoria_contagens ──► auditoria_contagem_itens ──┤
            │                                   │           ├────────────► auditoria_scans ──► auditoria_leitura_notas
            │                                   │           └────────────► auditoria_contagem_ia_analises│
            │                                   │                                                        │
            │                                   ├──► auditoria_ajustes_quantidade ───────────────────────┤
            │                                   ├──► auditoria_movimentacoes ────────────────────────────┤
            │                                   │                                                        ▼
            └───────────────────────────────────┼──────────────────────────► auditoria_itens_resultado
                                                │                                   │
                                                │                                   ├──► auditoria_justificativas ──► motivos_divergencia
                                                │                                   └──► auditoria_evidencias
                                                ├──► auditoria_aprovacoes
                                                ├──► auditoria_reaberturas
                                                ├──► auditoria_indicadores (1:1)
                                                ├──► auditoria_erp_sincronizacoes
                                                ├──► notificacoes ──► notificacao_envios
                                                └──► auditoria_jornada_sessoes ──► auditoria_jornada_etapas
```

---

## 2.3 Identidade e acesso

### `usuarios`
```sql
id                BIGSERIAL PK
nome              VARCHAR(150)  NOT NULL
email             CITEXT        NOT NULL          -- único entre não excluídos (índice abaixo)
senha_hash        VARCHAR(60)   NOT NULL          -- bcrypt cost 12
matricula         VARCHAR(30)                     -- única entre não excluídos, quando preenchida
telefone          VARCHAR(20)
ativo             BOOLEAN       NOT NULL DEFAULT TRUE
deve_trocar_senha BOOLEAN       NOT NULL DEFAULT TRUE
perfil_solicitado VARCHAR(30)   -- legado do autocadastro (RN-55, revogada): conta pendente = inativa + este campo + sem vínculo
ultimo_login_em   TIMESTAMPTZ
tentativas_login  SMALLINT      NOT NULL DEFAULT 0
bloqueado_ate     TIMESTAMPTZ
created_at, updated_at, created_by, updated_by, deleted_at, deleted_by
CHECK (length(btrim(nome)) > 0)
```
Índices: `UNIQUE (email) WHERE deleted_at IS NULL` (um e-mail pode ser
reaproveitado depois de um desligamento), `UNIQUE (matricula) WHERE matricula IS
NOT NULL AND deleted_at IS NULL`, `(ativo) WHERE deleted_at IS NULL`.

### `perfis`
```sql
id BIGSERIAL PK
codigo    VARCHAR(40) NOT NULL UNIQUE   -- ADMIN | GESTOR_AUDITORIA | AUDITOR | GESTOR_LOJA | DIRETORIA | GESTOR_REGIONAL
nome      VARCHAR(80) NOT NULL
descricao TEXT
sistema   BOOLEAN NOT NULL DEFAULT FALSE  -- perfis de sistema não podem ser excluídos
ativo     BOOLEAN NOT NULL DEFAULT TRUE
ordem     SMALLINT NOT NULL DEFAULT 0
created_at, updated_at, created_by, updated_by
```
Trigger `perfis_protege_sistema` (`BEFORE DELETE`) recusa excluir perfil com
`sistema = TRUE`. Os seis perfis de sistema vêm de `PERFIS`/`DESCRICAO_PERFIS`
em `backend/src/config/constants.js`, sincronizados pelo seed 01.

### `permissoes`
```sql
id BIGSERIAL PK
codigo    VARCHAR(60) NOT NULL UNIQUE   -- 'auditoria.aprovar', 'loja.editar', 'auditoria.reabrir'
modulo    VARCHAR(40) NOT NULL
descricao TEXT NOT NULL
ordem     SMALLINT NOT NULL DEFAULT 0
created_at
```
Índice `(modulo)`. Espelho de `CATALOGO_PERMISSOES` (constants.js): o seed 01
cria/atualiza e desvincula dos perfis de sistema o que saiu do catálogo.

### `perfis_permissoes`
```sql
perfil_id     FK perfis ON DELETE CASCADE
permissao_id  FK permissoes ON DELETE CASCADE
created_at, created_by
PRIMARY KEY (perfil_id, permissao_id)
```
Índice `(permissao_id)`. Vínculo dos perfis de sistema = `PERMISSOES_POR_PERFIL`
(editar ali só vale depois de `npm run seed`).

### `usuarios_perfis`
```sql
id BIGSERIAL PK
usuario_id   FK usuarios ON DELETE CASCADE NOT NULL
perfil_id    FK perfis        NOT NULL
escopo_tipo  VARCHAR(10) NOT NULL DEFAULT 'GLOBAL'  -- GLOBAL | REGIONAL | LOJA
escopo_id    BIGINT                                  -- NULL se GLOBAL; SEM FK (polimórfico)
created_at, created_by
CHECK ((escopo_tipo = 'GLOBAL') = (escopo_id IS NULL))
UNIQUE (usuario_id, perfil_id, escopo_tipo, COALESCE(escopo_id, 0))
```
Índices: `(usuario_id)`, `(escopo_tipo, escopo_id)`. Como `escopo_id` não tem FK,
excluir fisicamente uma loja não é barrado pelo banco e pode deixar escopo
"pendurado" — risco registrado na migration 31.
> Este é o coração do controle de acesso multi-loja. Um mesmo usuário pode ser `AUDITOR` global e `GESTOR_LOJA` da loja 17908.

### `refresh_tokens`
```sql
id UUID PK DEFAULT gen_random_uuid()
usuario_id       FK usuarios ON DELETE CASCADE NOT NULL
token_hash       CHAR(64)    NOT NULL UNIQUE     -- SHA-256 do token opaco
familia_id       UUID        NOT NULL            -- detecção de reuso
expira_em        TIMESTAMPTZ NOT NULL
revogado_em      TIMESTAMPTZ
motivo_revogacao VARCHAR(40)
substituido_por  UUID FK refresh_tokens
user_agent TEXT, ip INET, created_at
```
Índices: `(usuario_id) WHERE revogado_em IS NULL`, `(familia_id)`,
`(expira_em) WHERE revogado_em IS NULL`.

---

## 2.4 Cadastros

### `regionais` / `marcas`
```sql
id BIGSERIAL PK, codigo VARCHAR(20) NOT NULL UNIQUE, nome VARCHAR(100) NOT NULL,
ativo BOOLEAN NOT NULL DEFAULT TRUE, created_at, updated_at, created_by, updated_by
-- só regionais:
email             VARCHAR(180)                   -- contato da regional (opcional); CHECK de formato
uf                CHAR(2)                        -- só UFs do Nordeste: MA PI CE RN PB PE AL SE BA (opcional)
gestor_usuario_id FK usuarios ON DELETE SET NULL -- quem gerencia a regional (opcional)
```
Índice `regionais (gestor_usuario_id) WHERE gestor_usuario_id IS NOT NULL`.
Histórico: `email` veio na migration 36; `uf` substituiu `regiao_pais` (5
regiões do país, migration 37, nunca preenchida) na migration 38.

### `lojas`
```sql
id            BIGSERIAL PK
codigo_loja   VARCHAR(20)  NOT NULL             -- ex.: '17908'; único entre não excluídas
nome_loja     VARCHAR(150) NOT NULL
nome_fantasia VARCHAR(150)
cnpj          VARCHAR(14)                       -- CHECK '^[0-9]{14}$'; único entre não excluídas
regional_id   FK regionais
marca_id      FK marcas
-- responsável da loja = lider_responsavel (texto, abaixo); obrigatório na API para loja Ativa.
-- (responsavel_usuario_id existiu de 21 a 22/10/2026 e foi removida pela migration 1700000040)
-- dados comerciais (planilha de lojas), todos opcionais:
cod_cp, canal, classificacao, supervisor, lider_responsavel, telefone, email, novo_email,
gerente_hibrido, multiplicadora                  VARCHAR
gerente, gerente_hub, eh_multicanal, novos_calculos_gerente_hub,
e_multi_lider, e_multi_servicos                  BOOLEAN NOT NULL DEFAULT false
-- dados do PDV (planilha dim_pdv); booleanos NULL = loja fora da planilha de PDVs:
gerente_nome, lider_pab, grupo_pdv               VARCHAR
latitude, longitude                              NUMERIC(9,6)
supervisor_multicanal, gerente_multicanal, e_multi_lider_pdv, e_multi_servicos_pdv, ativo_pdv  BOOLEAN
estado        CHAR(2)      CHECK (estado IS NULL OR estado ~ '^[A-Z]{2}$')
cidade        VARCHAR(100)
tipo_loja     VARCHAR(30) NOT NULL DEFAULT 'PROPRIA'  -- PROPRIA | FRANQUIA | QUIOSQUE | CD | OUTRO
status        VARCHAR(20) NOT NULL DEFAULT 'ATIVA'    -- ATIVA | INATIVA | EM_IMPLANTACAO | ENCERRADA
endereco VARCHAR(200), cep VARCHAR(8)
timezone      VARCHAR(40) NOT NULL DEFAULT 'America/Sao_Paulo'
observacoes   TEXT
prefixos_ean  TEXT[] NOT NULL DEFAULT '{}'      -- migration 35; cada item só dígitos, 4 a 10 (só resolve bip)
created_at, updated_at, created_by, updated_by, deleted_at, deleted_by
```
Índices (todos parciais em `deleted_at IS NULL`): `UNIQUE (codigo_loja)`,
`UNIQUE (cnpj) WHERE cnpj IS NOT NULL`, `(regional_id)`, `(marca_id)`,
`(estado, cidade)`, `(status)`.

> **`prefixos_ean`** é o prefixo de empresa dos EAN-13 que carregam a SKU da loja
> no meio (`7891033 | 51146 | 4`): com ele cadastrado, o bip resolve a SKU 51146
> mesmo sem o EAN cadastrado produto a produto. Lista vazia = regra desligada.
> Fica na loja, e não em `configuracoes`, porque a etiqueta é composta por fabricante/loja,
> não é regra de auditoria — não é congelado por auditoria (RN-06). **Desde a migration 52 o
> prefixo só RESOLVE o bip**: não há mais tela nem rota para editá-lo, e o EAN não é mais
> gerado a partir dele (o catálogo é único e não depende de uma loja).

> **Completude.** Uma loja só opera (ATIVA, disponível em `/auditorias/nova`) com
> Código, Nome e UF (o líder responsável, `lider_responsavel`, é opcional desde 01/12/2026) — regra da aplicação
> (`services/cadastro/lojaValidator.js`), não do banco. Cidade, CNPJ, Marca e Regional
> deixaram de ser obrigatórios em 20/10/2026; informados, continuam validados. A
> migration 31 tratou o legado sob a regra da época, que também exigia CNPJ, Regional,
> Marca e Cidade: relatório em `audit_logs` (`acao = 'LIMPEZA_DADOS_INCOMPLETOS'`),
> soft delete + `ENCERRADA` das incompletas com auditoria, exclusão física das sem.

> A migration 34 (`lojas_formato_csv`) é um **marcador vazio**: ocupa o lugar de
> uma migration rodada só no banco de desenvolvimento em 19/10/2026 que nunca
> entrou no repositório. As colunas comerciais foram formalizadas na migration 39
> (`ADD COLUMN IF NOT EXISTS`). Por isso o banco de desenvolvimento tem três objetos
> em `lojas` que nenhuma migration do repositório cria: as colunas `grvo` e `ativo` e
> o índice `lojas_canal_idx`. Um banco criado do zero não os tem.

### `produtos`
```sql
id                 BIGSERIAL PK
codigo_produto     VARCHAR(50) NOT NULL           -- código do ERP; único na rede (migration 52)
descricao          VARCHAR(255) NOT NULL
descricao_reduzida VARCHAR(60)
unidade_medida     VARCHAR(10) NOT NULL DEFAULT 'UN'
categoria, subcategoria, fabricante VARCHAR(100)
foto_url           TEXT
controla_serial    BOOLEAN NOT NULL DEFAULT FALSE   -- preparação p/ futuro
ativo              BOOLEAN NOT NULL DEFAULT TRUE
marcado_critico    BOOLEAN NOT NULL DEFAULT FALSE   -- flag manual (seção 17)
score_risco        NUMERIC(6,2)                     -- reservada; ver nota
score_risco_em     TIMESTAMPTZ
origem_cadastro    VARCHAR(20) NOT NULL DEFAULT 'MANUAL'  -- MANUAL | IMPORTACAO | ERP | CONTAGEM
created_at, updated_at, created_by, updated_by, deleted_at, deleted_by
```
Índices: `UNIQUE (codigo_produto) WHERE deleted_at IS NULL`,
`(categoria) WHERE deleted_at IS NULL`,
`(marcado_critico) WHERE marcado_critico`, GIN em
`to_tsvector('portuguese', descricao)` para busca textual e
`(lower(descricao) varchar_pattern_ops) WHERE deleted_at IS NULL` para prefixo.

> **Catálogo único (migration 52).** A SKU é o mesmo produto físico em qualquer loja:
> `produtos` e `produtos_codigos_barras` não têm mais `loja_id`, e `codigo_produto` e
> `codigo_barras` (ativo) são únicos na rede. Entre as migrations 32 e 52 o catálogo foi
> por loja; a 52 desfez isso. O que é de uma loja é o **saldo** (`auditoria_snapshot_itens`).
>
> **Como os dados foram unidos.** A migration só muda o esquema e **recusa rodar** se ainda houver
> código ou EAN repetido. A fusão é o script `backend/scripts/catalogo-unico-fase1-unificar.sql`
> (transação única; simula por padrão, `-v executar=1` grava): une as SKUs que eram o próprio
> EAN de outra SKU, escolhe um produto canônico por código (ativo e com descrição real vencem
> o provisório), religa as 8 tabelas das auditorias (os gatilhos de imutável ficam desligados
> só dentro da transação), apaga os repetidos e confere que nenhuma tabela das auditorias
> mudou de tamanho. O rastro fica em `produtos_unificacao` (`antigo_id` → `canonico_id`).
> Relatório prévio, somente leitura: `catalogo-unico-fase0.sql`. A migration é irreversível
> (`down` lança erro): o caminho de volta é o backup tirado antes da fusão.

> **`score_risco`/`score_risco_em`** existem desde a migration 04 e são lidas pelo
> repositório de produtos, mas nenhum código as grava: o score da seção 29 é
> calculado sob demanda sobre `mv_divergencias_confirmadas` (ver 2.11).

### `produtos_codigos_barras`
```sql
id BIGSERIAL PK
produto_id     FK produtos ON DELETE CASCADE NOT NULL
codigo_barras  VARCHAR(60) NOT NULL                   -- CHECK não vazio
tipo           VARCHAR(15) NOT NULL DEFAULT 'EAN13'   -- EAN8|EAN13|DUN14|UPC|GTIN|INTERNO
principal      BOOLEAN NOT NULL DEFAULT FALSE
fator_conversao NUMERIC(12,4) NOT NULL DEFAULT 1      -- caixa com 12 un ⇒ 12; CHECK > 0
ativo          BOOLEAN NOT NULL DEFAULT TRUE
created_at, updated_at, created_by, updated_by
UNIQUE (codigo_barras) WHERE ativo      -- um EAN ativo aponta para um só produto na rede
UNIQUE (produto_id) WHERE principal AND ativo
```
Índice `(produto_id)`.
> Índices de auditoria (migration 70): `idx_produtos_{created_by,updated_by,deleted_by}` e `idx_produtos_codigos_barras_{created_by,updated_by}`, parciais (`WHERE coluna IS NOT NULL`), criados com `CONCURRENTLY`. Existem porque excluir um usuário checa cada FK para `usuarios`, e sem índice isso era varredura sequencial nestas tabelas grandes (~760 ms por usuário; estourava o teardown dos testes). Ver R-25.
> `fator_conversao` permite bipar a caixa fechada e somar 12 unidades — necessidade real de auditoria de estoque, barata de incluir agora e cara de retrofitar depois.

---

## 2.5 Parametrização

### `configuracoes`
```sql
id BIGSERIAL PK
chave        VARCHAR(80) NOT NULL     -- 'auditoria.contagens.maximo'
escopo_tipo  VARCHAR(12) NOT NULL DEFAULT 'GLOBAL'   -- GLOBAL | REGIONAL | LOJA | AUDITORIA
escopo_id    BIGINT
valor        JSONB NOT NULL
tipo_dado    VARCHAR(15) NOT NULL DEFAULT 'string'  -- number|string|boolean|json
descricao    TEXT
editavel     BOOLEAN NOT NULL DEFAULT TRUE
created_at, updated_at, created_by, updated_by
CHECK ((escopo_tipo = 'GLOBAL') = (escopo_id IS NULL))
UNIQUE (chave, escopo_tipo, COALESCE(escopo_id, 0))
```
Índice `(chave)`. Valores padrão das chaves: `backend/src/config/parametros.js`,
gravados pelo seed 03.
**Resolução por precedência:** `AUDITORIA > LOJA > REGIONAL > GLOBAL`. Um único `ConfigService` resolve e cacheia. Nenhum valor de negócio fica hardcoded (exigência da seção 23).

### `criticidade_faixas`
```sql
id BIGSERIAL PK
codigo        VARCHAR(20) NOT NULL   -- BAIXA | MEDIA | ALTA | CRITICA
nome          VARCHAR(50) NOT NULL
cor_hex       CHAR(7) NOT NULL DEFAULT '#6D7F96'    -- CHECK '^#[0-9A-Fa-f]{6}$'
base_calculo  VARCHAR(10) NOT NULL DEFAULT 'CUSTO'  -- CUSTO | VENDA
faixa         NUMRANGE NOT NULL                     -- [0,50) [50,250) [250,1000) [1000,)
ordem         SMALLINT NOT NULL DEFAULT 0
exige_justificativa    BOOLEAN NOT NULL DEFAULT FALSE
exige_evidencia        BOOLEAN NOT NULL DEFAULT FALSE
exige_terceira_contagem BOOLEAN NOT NULL DEFAULT FALSE
escopo_tipo   VARCHAR(12) NOT NULL DEFAULT 'GLOBAL' -- GLOBAL | REGIONAL | LOJA (sem AUDITORIA)
escopo_id     BIGINT                                -- CHECK coerente com escopo_tipo
ativo, created_at, updated_at, created_by, updated_by
EXCLUDE USING gist (
  base_calculo WITH =, escopo_tipo WITH =, COALESCE(escopo_id,0) WITH =, faixa WITH &&
) WHERE (ativo)
UNIQUE (codigo, escopo_tipo, COALESCE(escopo_id,0), base_calculo) WHERE ativo
```
> O `EXCLUDE` impede fisicamente cadastrar duas faixas sobrepostas. Uma classificação de criticidade errada distorce todo o relatório executivo — o banco precisa proteger isso.

### `motivos_divergencia`

> **Legado desde 18/11/2026 (RN-57):** eram os motivos da justificativa; nenhuma tela os usa.

```sql
id BIGSERIAL PK
codigo           VARCHAR(40) NOT NULL UNIQUE
nome             VARCHAR(120) NOT NULL
descricao        TEXT
tipo_aplicavel   VARCHAR(10) NOT NULL DEFAULT 'AMBOS'  -- FALTA | SOBRA | AMBOS
categoria        VARCHAR(30)   -- PERDA | PROCESSO | CADASTRO | LOGISTICA | OUTROS
exige_observacao BOOLEAN NOT NULL DEFAULT FALSE
exige_evidencia  BOOLEAN NOT NULL DEFAULT FALSE
ordem, ativo, timestamps
```
Índice `(ordem) WHERE ativo`. Seed 04 grava os motivos padrão.

### `motivos_devolucao` (migration 25)

> **Legado desde 18/11/2026 (RN-57):** a aprovação saiu do sistema; nenhuma tela os usa.

```sql
id BIGSERIAL PK
codigo      VARCHAR(40) NOT NULL UNIQUE
nome        VARCHAR(120) NOT NULL
descricao   TEXT
aplicavel_a VARCHAR(10) NOT NULL DEFAULT 'AMBOS'  -- DEVOLVIDA | REPROVADA | AMBOS
ordem SMALLINT NOT NULL DEFAULT 0, ativo BOOLEAN NOT NULL DEFAULT TRUE
created_at, updated_at, created_by, updated_by
```
Índice `(ordem) WHERE ativo`. Motivo de uma **etapa** devolvida ou reprovada no
encerramento — domínio diferente de `motivos_divergencia`, que explica a
divergência de um **item**. Não tem FK em `auditoria_aprovacoes`: devolver/reprovar
nunca insere linha ali (só apaga a cadeia), então o motivo escolhido é gravado em
`auditoria_status_historico.metadados` pela transição de status.

---

## 2.6 Auditoria — núcleo

### `auditorias`
```sql
id            BIGSERIAL PK
numero        VARCHAR(20) NOT NULL UNIQUE      -- 'AUD-2026-000134'
loja_id       FK lojas NOT NULL
tipo          VARCHAR(20) NOT NULL DEFAULT 'GERAL'  -- GERAL|PARCIAL|CICLICA|DIRIGIDA
categorias    TEXT[]                            -- só CICLICA; CHECK amarra tipo×categorias nos dois sentidos (Fase 8+)
status        VARCHAR(30) NOT NULL DEFAULT 'RASCUNHO'
      -- RASCUNHO | AGENDADA | PREPARANDO | EM_CONTAGEM | CONTAGEM_FINALIZADA | EM_RECONTAGEM |
      -- EM_ANALISE | AGUARDANDO_JUSTIFICATIVA | AGUARDANDO_APROVACAO | FINALIZADA | CANCELADA
descricao     TEXT        
data_prevista DATE NOT NULL
hora_inicio_prevista, hora_fim_prevista  TIME   -- opcionais (Agenda, migration 24); CHECK fim > início
usa_areas     BOOLEAN NOT NULL DEFAULT FALSE
setores_atribuidos BOOLEAN NOT NULL DEFAULT FALSE  -- migration 41: liga o modelo de setores atribuídos (só auditorias criadas depois)
setores_livres BOOLEAN NOT NULL DEFAULT FALSE      -- migration 43: afrouxa o modelo acima; as auditorias novas nascem com as duas em TRUE
snapshot_id   FK auditoria_snapshots            -- snapshot vigente
parametros_congelados JSONB                     -- cópia dos parâmetros no momento do início
iniciada_em, contagem_finalizada_em, analise_iniciada_em,
finalizada_em, cancelada_em   TIMESTAMPTZ
motivo_cancelamento TEXT                        -- CHECK: ≥ 20 caracteres quando CANCELADA
justificativa_encerramento TEXT                 -- opcional, gravado ao finalizar (RN-57; antes, ao encaminhar p/ aprovação)
observacoes   TEXT
created_at, updated_at, created_by, updated_by
```
Índices:
```sql
UNIQUE (loja_id) WHERE status NOT IN ('FINALIZADA','CANCELADA')   -- 1 auditoria aberta por loja
(loja_id, data_prevista DESC), (status), (data_prevista DESC),
(finalizada_em DESC) WHERE status = 'FINALIZADA'
```
O número vem da sequência `auditoria_numero_seq`. As colunas de horário são um
detalhe somado a `data_prevista` (que continua a única data, usada por prazo,
notificação e Central), não uma segunda data que poderia divergir dela. Desde
04/11/2026 (migration 46) a tela de cadastro não as envia mais: início e término
reais vêm dos marcos da auditoria e de `iniciada_em`/`concluida_em` de setores e
partes. As colunas continuam no banco, a API ainda as aceita e a Agenda as exibe.
> `parametros_congelados` é essencial: se o administrador mudar a faixa de criticidade em setembro, a auditoria de agosto **não pode** mudar de resultado. Auditoria finalizada é fotografia, não consulta ao vivo.

### `auditoria_areas`
```sql
id BIGSERIAL PK
auditoria_id FK NOT NULL
codigo   VARCHAR(20) NOT NULL      -- 'GERAL' (default sempre criada), 'DEPOSITO', 'VITRINE'
nome     TEXT        NOT NULL                      -- com setores livres, é a coluna (o número dela; na caixa, qualquer caractere e sem limite; setor comum: 80, conferido no serviço)
linha    VARCHAR(20)                               -- migration 45: linha opcional do setor
rack     INTEGER CHECK (rack IS NULL OR rack > 0)  -- migration 48: rack do setor, só em loja VD (RN-51)
tipo     VARCHAR(10) NOT NULL DEFAULT 'SETOR'      -- migration 49: SETOR | CAIXA (RN-52); na caixa, `nome` é o número
ordem    SMALLINT NOT NULL DEFAULT 0
status   VARCHAR(15) NOT NULL DEFAULT 'PENDENTE'   -- PENDENTE | EM_CONTAGEM | CONCLUIDA
padrao   BOOLEAN NOT NULL DEFAULT FALSE           -- TRUE na área GERAL criada automaticamente
iniciada_em TIMESTAMPTZ                            -- migration 46: primeira saída de PENDENTE; reabrir não apaga
concluida_em, concluida_por, created_at, created_by
UNIQUE (auditoria_id, codigo)
UNIQUE (auditoria_id) WHERE padrao
```
Índices `(auditoria_id)` e `areas_nome_idx (auditoria_id, nome) WHERE NOT padrao`
(migration 43), que serve à sugestão de setores a partir dos nomes já usados nas
auditorias anteriores da loja: não há tabela de catálogo de setores.

> **Toda auditoria recebe automaticamente uma área `GERAL`.** Isso permite `area_id NOT NULL` em todas as tabelas de contagem, eliminando o problema de `UNIQUE` com `NULL` no PostgreSQL e simplificando toda a lógica de agregação.

> **Setores atribuídos (migration 41).** Em auditoria com `setores_atribuidos = TRUE` a área `GERAL`
> ("Loja (geral)") continua existindo, mas fica **oculta e não contável**: não recebe leitura e só
> guarda o zero da contagem nº 1 (o consenso da RN-18 depende de `contagem_1 = 0`, não de contagem
> ausente, para a SKU do saldo que ninguém bipou). Só os setores (`S01`, `S02`…, código gerado pelo
> sistema) são contáveis, e o total da loja é a soma deles (RN-46). As auditorias
> anteriores seguem no modelo antigo.

> **Setores livres (migration 43).** `setores_livres = TRUE` não cria um terceiro modelo: continua
> valendo tudo o que lê `setores_atribuidos` (a área `GERAL` oculta, o fechamento por partes), e a
> bandeira só afrouxa estas regras: a leitura não exige atribuição prévia, quem é da equipe enxerga
> todos os setores e bipa em qualquer um, iniciar a auditoria não exige auditor em cada setor, e auditor
> e gestor criam setores também durante a contagem. O `created_by` da área passa a indicar quem criou o
> setor. As auditorias anteriores à migration ficam com a bandeira `FALSE` e terminam na regra em que
> começaram.

### `auditoria_participantes`
```sql
id BIGSERIAL PK
auditoria_id FK NOT NULL
usuario_id   FK NOT NULL
papel        VARCHAR(25) NOT NULL   -- GESTOR|AUDITOR|OBSERVADOR|RESPONSAVEL_LOJA
area_id      FK auditoria_areas ON DELETE SET NULL  -- área designada (opcional)
ativo        BOOLEAN NOT NULL DEFAULT TRUE
created_at, created_by
UNIQUE (auditoria_id, usuario_id, papel)
```
Índices `(auditoria_id)` e `(usuario_id)`.

### `auditoria_area_auditores` (migration 41 — setores atribuídos)
A "parte" de cada auditor em cada setor. `auditoria_participantes.area_id` comporta um setor por
pessoa; esta tabela comporta vários auditores por setor **e** vários setores por auditor.
```sql
id BIGSERIAL PK
auditoria_id FK auditorias ON DELETE CASCADE NOT NULL
area_id      FK auditoria_areas ON DELETE CASCADE NOT NULL
usuario_id   FK usuarios NOT NULL
status       VARCHAR(15) NOT NULL DEFAULT 'PENDENTE'   -- PENDENTE | EM_CONTAGEM | CONCLUIDA
ativo        BOOLEAN NOT NULL DEFAULT TRUE             -- FALSE = parte substituída (fica de prova)
iniciada_em  TIMESTAMPTZ                               -- migration 46: quando a pessoa começou o setor; reabrir não apaga
concluida_em TIMESTAMPTZ
substituida_em TIMESTAMPTZ, substituida_por FK usuarios, motivo_substituicao TEXT
created_at, created_by
CHECK (substituida_em IS NULL OR length(trim(motivo_substituicao)) >= 10)   -- troca exige motivo
```
Índices: `UNIQUE (area_id, usuario_id) WHERE ativo` (uma parte **ativa** por pessoa em cada setor;
as substituídas ficam como histórico) e `(auditoria_id, usuario_id) WHERE ativo`. O setor
(`auditoria_areas.status`) só vira `CONCLUIDA` quando **todas** as partes ativas estão
`CONCLUIDA`. Trocar o auditor desativa a parte de quem sai (com motivo) e cria a de quem entra.
Com `setores_livres`, a parte não nasce no planejamento: nasce no primeiro contato da pessoa com o
setor.

### `auditoria_pausas_pessoais` (migration 42)
Pausa do auditor, gravada no servidor — vale em qualquer aparelho e depois de recarregar. O tempo
pausado é descontado do tempo do auditor em "Meu Desempenho".
```sql
id BIGSERIAL PK
auditoria_id FK auditorias ON DELETE CASCADE NOT NULL
usuario_id   FK usuarios NOT NULL
iniciada_em  TIMESTAMPTZ NOT NULL DEFAULT now()
encerrada_em TIMESTAMPTZ                                 -- NULL = pausa aberta
CHECK (encerrada_em IS NULL OR encerrada_em >= iniciada_em)
```
Índices: `UNIQUE (auditoria_id, usuario_id) WHERE encerrada_em IS NULL` (uma pausa aberta por auditor
em cada auditoria) e `(usuario_id, iniciada_em)`. A pausa também entra na trilha no mesmo formato
da pausa geral (`PAUSADA`/`ABERTA` em `auditoria_contagens`, com `pessoal: true`), que a jornada já
sabe ler.

### `auditoria_status_historico`
```sql
id BIGSERIAL PK
auditoria_id FK NOT NULL
status_anterior VARCHAR(30)
status_novo     VARCHAR(30) NOT NULL
usuario_id      FK usuarios
motivo          TEXT
metadados       JSONB
created_at TIMESTAMPTZ NOT NULL DEFAULT now()
```
Índice `(auditoria_id, created_at)`. Imutável: trigger `status_historico_imutavel`
(`impedir_alteracao()`) recusa `UPDATE` e `DELETE`.

---

## 2.7 Importação e snapshot

### `importacao_mapeamentos` (template reutilizável)
```sql
id BIGSERIAL PK
nome        VARCHAR(80) NOT NULL
loja_id     FK lojas          -- NULL = template global
origem      VARCHAR(30)       -- 'ERP_X', 'PLANILHA_PADRAO'
mapa        JSONB NOT NULL    -- {"CODIGO":"codigo_produto","SALDO":"quantidade",...}
delimitador CHAR(1) NOT NULL DEFAULT ';'
encoding    VARCHAR(20) NOT NULL DEFAULT 'utf-8'
decimal_sep CHAR(1) NOT NULL DEFAULT ','      -- ',' | '.'
milhar_sep  CHAR(1) NOT NULL DEFAULT '.'      -- CHECK decimal_sep <> milhar_sep
linha_cabecalho SMALLINT NOT NULL DEFAULT 1
padrao      BOOLEAN NOT NULL DEFAULT FALSE
ativo       BOOLEAN NOT NULL DEFAULT TRUE
created_at, updated_at, created_by, updated_by
```
Índices: `UNIQUE (COALESCE(loja_id,0)) WHERE padrao AND ativo` (um padrão por
loja/global), `(loja_id) WHERE ativo`.
Criada na Fase 2, sem nenhum service consumindo até a Fase 8+: o mapeamento
de arquivo sempre foi ad-hoc, confirmado pelo gestor a cada envio (não há
tela de aprovação de template). O primeiro uso real é a integração ERP —
sem tela de confirmação a cada sincronização automática, o mapa sugerido na
primeira vez (`erpSaldoService.resolverMapa`) é salvo aqui como template
`origem: 'ERP'`, `loja_id: NULL`, `padrao: true`, e reaproveitado dali em
diante.

### `auditoria_importacoes`
```sql
id BIGSERIAL PK
auditoria_id  FK NOT NULL
arquivo_nome  VARCHAR(255) NOT NULL
arquivo_path  TEXT NOT NULL           -- arquivo original preservado (prova)
arquivo_hash  CHAR(64) NOT NULL       -- SHA-256
arquivo_bytes INTEGER NOT NULL DEFAULT 0
formato       VARCHAR(10) NOT NULL    -- CSV | XLSX
mapeamento    JSONB                   -- cópia do mapa efetivamente usado
colunas_detectadas JSONB
total_linhas, linhas_validas, linhas_erro, linhas_aviso  INTEGER NOT NULL DEFAULT 0
status        VARCHAR(15) NOT NULL DEFAULT 'PENDENTE'  -- PENDENTE | VALIDANDO | VALIDADA | APLICADA | REJEITADA
mensagem_erro TEXT
usuario_id FK, created_at, validada_em, aplicada_em
```
Índice `(auditoria_id, created_at DESC)`.

### `auditoria_importacao_erros`
```sql
id BIGSERIAL PK
importacao_id FK NOT NULL
linha_numero  INTEGER NOT NULL
coluna        VARCHAR(80)
valor_original TEXT
erro_codigo   VARCHAR(40) NOT NULL   -- PRODUTO_NAO_CADASTRADO | QTD_INVALIDA | DUPLICADO | CUSTO_NEGATIVO
mensagem      TEXT NOT NULL
severidade    VARCHAR(10) NOT NULL DEFAULT 'ERRO'  -- ERRO | AVISO
dados_linha   JSONB
```
Índice `(importacao_id, severidade, linha_numero)`. Tabela de **ocorrência** (uma
linha do arquivo pode gerar várias), capada em 2000 registros pelo service.


### `auditoria_importacao_linhas` (migration 17 — prévia paginável)
```sql
id BIGSERIAL PK
importacao_id  FK auditoria_importacoes ON DELETE CASCADE NOT NULL
linha_numero   INTEGER NOT NULL
codigo_produto VARCHAR(50), descricao VARCHAR(255)
quantidade NUMERIC(18,4), custo_unitario NUMERIC(18,6), preco_venda NUMERIC(18,6)
situacao       VARCHAR(10) NOT NULL DEFAULT 'OK'   -- OK | AVISO | ERRO (ERRO vence)
mensagens      JSONB      -- [{codigo, mensagem, severidade, coluna}]
dados_extras   JSONB
```
Índices `(importacao_id, linha_numero)`, `(importacao_id, situacao)`. Uma linha
por linha do arquivo, sempre — é o que permite paginar/buscar/filtrar a prévia
inteira antes de confirmar. Sem FK para `produtos`: é a prévia **pré-resolução**,
substituída por inteiro a cada `validar()`.

### `auditoria_snapshots`
```sql
id BIGSERIAL PK
auditoria_id   FK NOT NULL
versao         SMALLINT NOT NULL DEFAULT 1
importacao_id  FK auditoria_importacoes
origem         VARCHAR(20) NOT NULL DEFAULT 'ARQUIVO'  -- ARQUIVO | API | ETL
gerado_em      TIMESTAMPTZ NOT NULL DEFAULT now()
gerado_por     FK usuarios
congelado_em   TIMESTAMPTZ            -- preenchido ao iniciar a auditoria
total_skus     INTEGER NOT NULL DEFAULT 0
total_quantidade      NUMERIC(18,4) NOT NULL DEFAULT 0
total_valor_custo     NUMERIC(18,2) NOT NULL DEFAULT 0
total_valor_venda     NUMERIC(18,2) NOT NULL DEFAULT 0
hash_conteudo  CHAR(64)               -- prova de integridade
UNIQUE (auditoria_id, versao)
```
Índice `(auditoria_id, versao DESC)`. Trigger `snapshots_congelamento_definitivo`:
uma vez preenchido, `congelado_em` não muda mais (descongelar reabriria a porta).

### `auditoria_snapshot_itens` — **IMUTÁVEL após congelamento**
```sql
id BIGSERIAL PK
snapshot_id           FK NOT NULL
produto_id            FK produtos NOT NULL
codigo_produto_origem VARCHAR(50) NOT NULL   -- como veio no arquivo
descricao_origem      VARCHAR(255)
quantidade            NUMERIC(18,4) NOT NULL          -- CHECK >= 0
custo_unitario        NUMERIC(18,6) NOT NULL DEFAULT 0 -- CHECK >= 0
preco_venda           NUMERIC(18,6) NOT NULL DEFAULT 0 -- CHECK >= 0
valor_total_custo     NUMERIC(18,2) GENERATED ALWAYS AS (ROUND(quantidade*custo_unitario,2)) STORED
valor_total_venda     NUMERIC(18,2) GENERATED ALWAYS AS (ROUND(quantidade*preco_venda,2)) STORED
estoque_minimo, estoque_maximo NUMERIC(18,4)
linha_origem          INTEGER
dados_extras          JSONB          -- colunas do arquivo não mapeadas, preservadas
UNIQUE (snapshot_id, produto_id)
```
Índice `(produto_id)`. Proteção: trigger `snapshot_itens_imutaveis`
(`BEFORE INSERT OR UPDATE OR DELETE`) que lança `SNAPSHOT_CONGELADO` se o snapshot
pai tiver `congelado_em IS NOT NULL`.

---

## 2.8 Contagem

### `auditoria_contagens`
```sql
id BIGSERIAL PK
auditoria_id  FK NOT NULL
numero        SMALLINT NOT NULL          -- 1, 2, 3...
escopo        VARCHAR(10) NOT NULL DEFAULT 'TOTAL'  -- TOTAL (nº 1) | PARCIAL (recontagens)
motivo_geracao VARCHAR(40)               -- DIVERGENCIA | CRITICIDADE | SOLICITACAO_GESTOR | DESEMPATE
status        VARCHAR(15) NOT NULL DEFAULT 'ABERTA'  -- ABERTA | PAUSADA | FINALIZADA | CANCELADA
total_itens_previstos INTEGER NOT NULL DEFAULT 0     -- p/ cálculo de progresso
iniciada_em (NOT NULL DEFAULT now()), iniciada_por, finalizada_em, finalizada_por
observacao TEXT
UNIQUE (auditoria_id, numero)
CHECK (numero >= 1)
CHECK ((status = 'FINALIZADA') = (finalizada_em IS NOT NULL))
```
Índice único parcial: `UNIQUE (auditoria_id) WHERE status IN ('ABERTA','PAUSADA')` — só uma contagem ativa por vez. Índice `(auditoria_id, numero)`.

### `auditoria_contagem_itens` (agregado por produto/área)
```sql
id BIGSERIAL PK
contagem_id   FK NOT NULL
produto_id    FK NOT NULL
area_id       FK auditoria_areas NOT NULL
quantidade    NUMERIC(18,4) NOT NULL DEFAULT 0
total_scans   INTEGER NOT NULL DEFAULT 0
esperado_nesta_contagem BOOLEAN NOT NULL DEFAULT TRUE  -- FALSE = produto inesperado
primeira_leitura_em, ultima_leitura_em TIMESTAMPTZ
ultimo_usuario_id FK usuarios
observacao TEXT
UNIQUE (contagem_id, produto_id, area_id)
CHECK (quantidade >= 0)
```
Índices: `(contagem_id) INCLUDE (produto_id, quantidade)`, `(produto_id)`.

### `auditoria_scans` — **IMUTÁVEL** (fato bruto)
```sql
id            BIGSERIAL PK
client_uuid   UUID NOT NULL            -- gerado no dispositivo: IDEMPOTÊNCIA
auditoria_id  FK NOT NULL
contagem_id   FK NOT NULL
area_id       FK auditoria_areas NOT NULL
produto_id    FK produtos              -- NULL se código não reconhecido
codigo_lido   VARCHAR(60) NOT NULL
tipo_entrada  VARCHAR(12) NOT NULL DEFAULT 'SCANNER'  -- SCANNER | MANUAL | CAMERA | AJUSTE
quantidade    NUMERIC(18,4) NOT NULL DEFAULT 1   -- negativa em estorno
fator_conversao NUMERIC(12,4) NOT NULL DEFAULT 1 -- do código bipado, no momento da leitura
quantidade_aplicada NUMERIC(18,4) GENERATED ALWAYS AS (quantidade * fator_conversao) STORED
usuario_id    FK usuarios NOT NULL
dispositivo_id   VARCHAR(64)           -- fingerprint estável do device
dispositivo_info JSONB                 -- {ua, plataforma, modelo}
lido_em       TIMESTAMPTZ NOT NULL     -- relógio do dispositivo (não confiável)
registrado_em TIMESTAMPTZ NOT NULL DEFAULT now()   -- relógio do servidor (confiável)
status        VARCHAR(25) NOT NULL DEFAULT 'APLICADO'
      -- APLICADO | PRODUTO_NAO_ENCONTRADO | ESTORNADO | DESCARTADO
estorna_scan_id FK auditoria_scans
resolvido_em, resolvido_por, resolucao_motivo     -- desfecho da pendência/estorno
ip            INET
UNIQUE (contagem_id, client_uuid)      -- ← a garantia anti-duplicidade
UNIQUE (estorna_scan_id) WHERE NOT NULL -- uma leitura só é estornada uma vez
CHECK (quantidade <> 0)
CHECK (quantidade > 0 OR tipo_entrada = 'AJUSTE')          -- negativa só em estorno
CHECK (estorna_scan_id IS NULL OR tipo_entrada = 'AJUSTE')
CHECK (fator_conversao > 0)
CHECK (status <> 'PRODUTO_NAO_ENCONTRADO' OR produto_id IS NULL)
CHECK (status NOT IN ('APLICADO','ESTORNADO') OR produto_id IS NOT NULL)
```

> `fator_conversao` fica gravado na linha, e não é lido do cadastro na hora do
> cálculo. Bipar a caixa fechada hoje soma 12 unidades; se amanhã alguém corrigir
> o fator do DUN-14 para 6, o que já foi contado não pode mudar. `quantidade_aplicada`
> é coluna gerada para que a soma do agregado seja reconciliável em SQL puro, sem
> depender da aplicação.

> **"Imutável" aqui é preciso.** O QUE foi lido — código, quantidade, fator, autor,
> hora — nunca muda: o trigger `scans_imutaveis` recusa `DELETE` e recusa alteração
> dessas colunas. O que muda, uma única vez, é o DESFECHO: pendência resolvida
> (`produto_id` preenchido, e só quando estava nulo), leitura estornada ou
> descartada. Distinguir os dois é o que permite ter fila de pendências sem abrir
> mão do valor probatório.

> Um segundo trigger, `scans_apenas_em_contagem_aberta`, recusa `INSERT` em contagem
> que não esteja `ABERTA`. O service já valida isso com a linha travada; o trigger
> existe porque um lote atrasado chegando um segundo depois do encerramento é
> cenário realista, não hipótese.
Índices: `(auditoria_id, registrado_em)`, `(contagem_id, produto_id)`, `(usuario_id, registrado_em)`, `(contagem_id) WHERE status='PRODUTO_NAO_ENCONTRADO'`.

> Correção de bipagem errada **não é `DELETE`**. Cria-se um scan de estorno com `quantidade` negativa e `estorna_scan_id` apontando para o original. O histórico de quem errou e quem corrigiu permanece — é isso que torna o sistema auditável.

### `auditoria_contagem_ia_analises` (migration 28 — contagem visual por IA)
```sql
id BIGSERIAL PK
auditoria_id  FK auditorias ON DELETE CASCADE NOT NULL
contagem_id   FK auditoria_contagens ON DELETE CASCADE NOT NULL
area_id       FK auditoria_areas NOT NULL
produto_id    FK produtos NOT NULL
scan_id       FK auditoria_scans ON DELETE SET NULL   -- só depois que o auditor finaliza a SKU
evidencia_id  FK auditoria_evidencias ON DELETE SET NULL
arquivo_nome VARCHAR(255), arquivo_path TEXT, mime_type VARCHAR(100),
tamanho_bytes INTEGER, hash_sha256 CHAR(64)          -- nascem e morrem juntas (CHECK)
capture_uuid  UUID NOT NULL                          -- UNIQUE: idempotência de captura
usuario_id    FK usuarios NOT NULL
tentativa     SMALLINT NOT NULL DEFAULT 1            -- 1 a 3
ai_detected_quantity INTEGER                         -- 0 a 100 (migration 44)
confirmed_quantity   INTEGER                         -- 0 a 100 (migration 44)
ai_quality    VARCHAR(12)                            -- good | acceptable | poor
ai_confidence VARCHAR(10)                            -- high | medium | low
ai_estimated, retry_recommended BOOLEAN NOT NULL DEFAULT FALSE
retry_reason  TEXT
status        VARCHAR(20) NOT NULL DEFAULT 'ANALISADA'
      -- ANALISADA | FALHOU | REJEITADA_QUALIDADE | CONFIRMADA
modelo        VARCHAR(60)
analisada_em  TIMESTAMPTZ NOT NULL DEFAULT now()
confirmada_em TIMESTAMPTZ
ip            INET
CHECK ((status = 'CONFIRMADA') = (confirmed_quantity IS NOT NULL AND confirmada_em IS NOT NULL))
```
Índices: `UNIQUE (capture_uuid)`, `(scan_id) WHERE scan_id IS NOT NULL`,
`(contagem_id, produto_id, area_id)`. Trigger `ia_analises_imutaveis`: recusa
`DELETE` e qualquer alteração do resultado bruto da IA; confirmação e vínculo com
scan/evidência só podem ser preenchidos uma vez (NULL → valor). A IA sugere, o
auditor confirma; o scan só existe depois, gerado por `scanService.registrarLote`.
Os CHECKs de 0 a 100 são só a sanidade da coluna: o limite de negócio é o parâmetro
`visual_count.max_itens_por_foto` (a migration 44 subiu de 10 para 50 quem estava no
valor antigo), congelado na auditoria.
Detalhe em `docs/10-contagem-visual-ia.md`.

### `auditoria_leitura_notas` (migration 47 — produto sem cadastro)
```sql
id BIGSERIAL PK
auditoria_id        FK auditorias ON DELETE CASCADE NOT NULL
scan_id             FK auditoria_scans ON DELETE CASCADE NOT NULL UNIQUE  -- uma nota por leitura
observacao          TEXT
produto_sugerido_id FK produtos ON DELETE SET NULL
usuario_id          FK usuarios ON DELETE SET NULL
created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
```
Índice `(auditoria_id)`. Observação e sugestão de produto do auditor sobre uma leitura
`PRODUTO_NAO_ENCONTRADO`. A linha fica fora de `auditoria_scans` porque o fato bruto é
imutável. O aparelho reenvia enquanto não tiver a resposta, por isso a gravação é um upsert em
`scan_id`, que mantém o valor anterior do campo que vier nulo. Só quem bipou pode escrever, e
só enquanto a leitura estiver pendente. A sugestão não vincula nada: só vale quando o gestor
confirma o vínculo na fila de pendências.

### `auditoria_movimentacoes` (seção 38)
```sql
id BIGSERIAL PK
auditoria_id FK NOT NULL
produto_id   FK NOT NULL
tipo         VARCHAR(10) NOT NULL     -- ENTRADA | SAIDA
origem       VARCHAR(15) NOT NULL DEFAULT 'MANUAL'  -- MANUAL | ERP | NF
quantidade   NUMERIC(18,4) NOT NULL CHECK (quantidade > 0)
documento    VARCHAR(60)              -- nº NF / cupom / transferência
ocorrido_em  TIMESTAMPTZ NOT NULL
considerada  BOOLEAN NOT NULL DEFAULT TRUE
observacao   TEXT
id_externo   VARCHAR(80)              -- id da movimentação no ERP de origem (Fase 8+)
registrado_por FK usuarios, created_at
```
Índices `(auditoria_id, produto_id)` e `(auditoria_id) WHERE considerada`. `id_externo` ganhou índice único parcial
`(auditoria_id, id_externo) WHERE id_externo IS NOT NULL` na Fase 8+
(migration `1700000013_erp_integracao.js`) — é o que torna o poller de
movimentações do ERP idempotente: o mesmo evento entregue duas vezes vira
violação de unicidade tratada como "já processado", nunca duas linhas.

### `auditoria_erp_sincronizacoes` (Fase 8+, seções 7/38)
```sql
id                BIGSERIAL PK
auditoria_id      FK NOT NULL
tipo              VARCHAR(15) NOT NULL     -- SALDO | MOVIMENTACAO
status            VARCHAR(15) NOT NULL DEFAULT 'EXECUTANDO'  -- EXECUTANDO | CONCLUIDA | FALHOU
iniciada_em       TIMESTAMPTZ NOT NULL DEFAULT now()
finalizada_em     TIMESTAMPTZ
itens_recebidos, itens_processados, itens_ignorados INTEGER
cursor_externo    VARCHAR(60)   -- MOVIMENTACAO: `ocorrido_em` mais recente já processado
mensagem_erro     TEXT
snapshot_id       FK auditoria_snapshots  -- preenchido quando tipo=SALDO
iniciada_por      FK usuarios             -- NULL = automático (poller)
```
Índice `(auditoria_id, tipo, iniciada_em DESC)`. Mesmo papel que
`auditoria_importacoes` cumpre para o arquivo: uma linha por tentativa, com o
que entrou e o que falhou — sem ela, uma sincronização automática falhando em
segundo plano não deixaria rastro nenhum.

### `auditoria_notificacoes` (Fase 8+, notificações de auditoria pendente)
```sql
id                      BIGSERIAL PK
auditoria_id            FK NOT NULL
tipo                    VARCHAR(30) NOT NULL  -- AGENDADA_VENCIDA | CONTAGEM_PARADA | APROVACAO_PENDENTE | JUSTIFICATIVA_PENDENTE
canal                   VARCHAR(10) NOT NULL DEFAULT 'EMAIL'  -- EMAIL | PUSH (Fase 8+, migration 1700000016)
destinatario_usuario_id FK usuarios NOT NULL
destinatario_email      VARCHAR(255) NOT NULL
status                  VARCHAR(15) NOT NULL DEFAULT 'ENVIADA'  -- ENVIADA | FALHOU
mensagem_erro           TEXT
enviada_em              TIMESTAMPTZ NOT NULL DEFAULT now()
```
Índice `(auditoria_id, tipo, destinatario_usuario_id, enviada_em DESC)`. Uma
linha por ENVIO, não por condição detectada — mesmo papel que
`auditoria_erp_sincronizacoes` cumpre para a integração ERP, e é o que dá o
cooldown: antes de enviar, o service pergunta se já mandou este tipo de aviso
para este destinatário nesta auditoria (NESTE CANAL — e-mail e push têm
cooldown independente) dentro da janela de repetição
(`notificacao.intervalo_repeticao_horas`). `destinatario_email` é preenchido
mesmo em linhas `canal=PUSH`: vira identificador de QUEM foi avisado, não
mais garantia de COMO.

### Motor de notificações (Fase 8+, generalizado nesta entrega)

`auditoria_notificacoes` acima continua no banco, congelada — o código só
para de escrever nela (migrations 22 e 23; o histórico dela foi copiado para
`notificacoes`/`notificacao_envios` pela migration 23, agrupando por hora os
envios do mesmo disparo, tudo como não lido e com `dados_evento.origem =
'backfill-fase-8'`). As tabelas abaixo são a caixa de entrada + outbox +
regras administrativas que assumiram o papel dela. Detalhe completo em
`docs/notificacoes/`.

### `notificacao_tipos` (catálogo espelhado)
```sql
codigo                  VARCHAR(48) PK   -- ex. 'AUDITORIA_FINALIZADA'
categoria               VARCHAR(12) NOT NULL  -- AUDITORIA | ESTOQUE | USUARIO | SISTEMA
prioridade_padrao       VARCHAR(12) NOT NULL  -- INFORMATIVA | ATENCAO | IMPORTANTE | CRITICA
obrigatorio             BOOLEAN NOT NULL DEFAULT FALSE
descricao               TEXT NOT NULL
grupo                   TEXT             -- agrupamento da tela "Regras de envio"
nome                    VARCHAR(120)     -- nome amigável
descricao_disparo       TEXT             -- "quando dispara", para a tela
regras_inicializadas_em TIMESTAMPTZ      -- controla o backfill do seed 06
ativo                   BOOLEAN NOT NULL DEFAULT TRUE
created_at
```
Espelho em banco de `services/notificacao/catalogoEventos.js` — o arquivo é
a verdade, a tabela existe para servir de FK e alimentar as telas sem o
frontend conhecer o catálogo. Sincronizado pelo seed 05 a cada deploy.

### `notificacoes` (caixa de entrada)
```sql
id                      BIGSERIAL PK
tipo_codigo             FK notificacao_tipos NOT NULL
categoria, prioridade   VARCHAR(12) NOT NULL  -- copiados do tipo na emissão
destinatario_usuario_id FK usuarios NOT NULL ON DELETE CASCADE
titulo                  VARCHAR(255) NOT NULL
resumo                  TEXT NOT NULL
entidade_tipo           VARCHAR(30) NOT NULL
entidade_id             BIGINT
url                     VARCHAR(255)     -- rota do frontend, congelada na emissão
auditoria_id            FK auditorias ON DELETE CASCADE  -- nullable (usuário/sistema não têm)
dados_evento            JSONB
evento_id               UUID             -- identifica a OCORRÊNCIA (N destinatários, mesmo evento_id; migration 26)
chave_dedupe            VARCHAR(160) NOT NULL UNIQUE
lida                    BOOLEAN NOT NULL DEFAULT FALSE
lida_em                 TIMESTAMPTZ      -- CHECK: preenchida se e só se lida
created_at
```
Uma linha por destinatário. `chave_dedupe` é a idempotência por
evento+destinatário — `ON CONFLICT DO NOTHING` no INSERT, sem SELECT prévio.
Índices: `(destinatario_usuario_id, lida, created_at DESC)` (o sino),
`(destinatario_usuario_id, categoria, created_at DESC)` (abas),
`(auditoria_id) WHERE auditoria_id IS NOT NULL`, `(evento_id)`.

### `notificacao_envios` (outbox por canal)
```sql
id                   BIGSERIAL PK
notificacao_id       FK notificacoes NOT NULL ON DELETE CASCADE
canal                VARCHAR(12) NOT NULL  -- CENTRAL | EMAIL | WHATSAPP | PUSH
destinatario         VARCHAR(255)     -- e-mail/telefone, snapshot no momento da emissão
assunto              VARCHAR(255)
corpo                TEXT NOT NULL    -- renderizado na emissão, não no envio
corpo_texto          TEXT             -- versão texto puro do e-mail (multipart; migration 29)
anexo                JSONB            -- descrição do anexo, não o arquivo: {tipo:'RELATORIO_AUDITORIA', auditoria_id}; o PDF é gerado no envio (migration 67)
status               VARCHAR(12) NOT NULL DEFAULT 'PENDENTE'  -- PENDENTE|ENVIANDO|ENVIADA|FALHOU|DESCARTADA
tentativas           SMALLINT NOT NULL DEFAULT 0
max_tentativas       SMALLINT NOT NULL DEFAULT 5
proxima_tentativa_em TIMESTAMPTZ
mensagem_erro        TEXT
motivo_codigo        VARCHAR(24)      -- SEM_CONTATO|TELEFONE_INVALIDO|CANAL_DESLIGADO|ERRO_PERMANENTE
id_externo           VARCHAR(120)
enviada_em           TIMESTAMPTZ
created_at, updated_at
```
`UNIQUE (notificacao_id, canal)` — idempotência por evento+destinatário+canal,
explícita no schema. Índice parcial `(canal, proxima_tentativa_em) WHERE
status='PENDENTE'` é a fila que o worker consulta com `FOR UPDATE SKIP LOCKED`;
mais `(notificacao_id)`. `DESCARTADA` não é falha: é "não havia para onde
mandar", fora do ciclo de retry, com o porquê em `motivo_codigo`.

### `notificacao_regras` (fonte de verdade administrativa — "Regras de envio")
```sql
id            BIGSERIAL PK
tipo_codigo   FK notificacao_tipos NOT NULL
alvo_tipo     VARCHAR(16) NOT NULL  -- PERFIL | USUARIO | PARTICIPANTE | RELACAO
alvo_valor    VARCHAR(64) NOT NULL  -- depende do alvo_tipo
canal_push, canal_email, canal_whatsapp BOOLEAN NOT NULL DEFAULT FALSE
ativo         BOOLEAN NOT NULL DEFAULT TRUE  -- soft delete
created_by, updated_by FK usuarios, created_at, updated_at
```
`UNIQUE (tipo_codigo, alvo_tipo, alvo_valor)`. `CHECK` exige ao menos um
canal ligado. Índice `(tipo_codigo) WHERE ativo`. CENTRAL nunca aparece aqui —
é incondicional. Detalhe completo em `docs/notificacoes/regras-de-envio.md`.

### `notificacao_preferencias_canal` / `notificacao_preferencias_evento`
```sql
-- _canal
id BIGSERIAL PK, usuario_id FK usuarios ON DELETE CASCADE NOT NULL,
canal VARCHAR(12) NOT NULL       -- EMAIL | WHATSAPP | PUSH
habilitado BOOLEAN NOT NULL DEFAULT TRUE, created_at, updated_at
UNIQUE (usuario_id, canal)
-- _evento
id BIGSERIAL PK, usuario_id FK usuarios ON DELETE CASCADE NOT NULL,
tipo_codigo FK notificacao_tipos ON DELETE CASCADE NOT NULL,
canal VARCHAR(12) NOT NULL, habilitado BOOLEAN NOT NULL, created_at, updated_at
UNIQUE (usuario_id, tipo_codigo, canal)
```
Continuam no banco, sem `DROP` — preservam o histórico do que cada usuário
tinha configurado antes das regras administrativas. A preferência pessoal não
decide mais canal externo (decisão do usuário, não reabrir — ver
`docs/notificacoes/regras-de-envio.md`) e nenhuma tela escreve nelas. **Uma
leitura sobrevive:** `eventoService` consulta `notificacao_preferencias_canal`
com `habilitado = false` (`canaisDesligados`) como **veto do administrador**,
definido direto no banco — a regra concede o canal, a linha o retira só daquela
pessoa, e o envio fica `DESCARTADA` com `motivo_codigo = 'CANAL_DESLIGADO'`.
`_evento` não é lida por nenhum fluxo de envio.

### `push_subscricoes` (Fase 8+, push web/VAPID)
```sql
id           BIGSERIAL PK
usuario_id   FK usuarios ON DELETE CASCADE NOT NULL
endpoint     TEXT NOT NULL UNIQUE   -- o que PushManager.subscribe() devolve
chave_p256dh TEXT NOT NULL
chave_auth   TEXT NOT NULL
user_agent   VARCHAR(255)
created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
```
Índice `(usuario_id)`. Uma linha por navegador/dispositivo inscrito, nunca por
usuário — a mesma pessoa pode ter uma inscrição no celular e outra no
desktop, as duas recebem. Reinscrever o mesmo `endpoint` faz upsert
(`ON CONFLICT`), inclusive trocando o `usuario_id` se o mesmo
navegador/dispositivo reinscrever logado como outra pessoa.

---

## 2.9 Resultado, divergências e tratativa · ✅ implementada (Fase 4/5)

### `auditoria_itens_resultado` — uma linha por produto auditado
```sql
id BIGSERIAL PK
auditoria_id FK NOT NULL
produto_id   FK NOT NULL

-- teórico
quantidade_snapshot          NUMERIC(18,4) NOT NULL DEFAULT 0
quantidade_entradas          NUMERIC(18,4) NOT NULL DEFAULT 0
quantidade_saidas            NUMERIC(18,4) NOT NULL DEFAULT 0
quantidade_teorica_ajustada  NUMERIC(18,4) NOT NULL DEFAULT 0

-- contagens
quantidade_contagem_1  NUMERIC(18,4)
quantidade_contagem_2  NUMERIC(18,4)
quantidade_contagem_3  NUMERIC(18,4)
contagens_extras       JSONB              -- 4ª+ contagem, se algum dia existir
quantidade_final       NUMERIC(18,4) NOT NULL DEFAULT 0
quantidade_ajustada    NUMERIC(18,4)      -- migration 45: valor editado que o cálculo usou; NULL = sem edição
contagem_final_numero  SMALLINT
consenso               VARCHAR(20)        -- UNANIME|MAIORIA|SEM_CONSENSO

-- divergência
divergencia_quantidade NUMERIC(18,4) GENERATED ALWAYS AS
                       (quantidade_final - quantidade_teorica_ajustada) STORED
divergencia_percentual NUMERIC(9,4)

-- valores (custo/preço vindos do snapshot congelado)
custo_unitario NUMERIC(18,6) NOT NULL DEFAULT 0
preco_venda    NUMERIC(18,6) NOT NULL DEFAULT 0
valor_divergencia_custo NUMERIC(18,2) NOT NULL DEFAULT 0   -- COM SINAL
valor_divergencia_venda NUMERIC(18,2) NOT NULL DEFAULT 0

-- classificação
classificacao VARCHAR(30) NOT NULL
      -- CONFORME | CONFORME_APOS_RECONTAGEM | FALTA | SOBRA | NAO_LOCALIZADO | INESPERADO
criticidade_codigo  VARCHAR(20)   -- DESNORMALIZADO, não FK: ver nota abaixo
criticidade_nome, criticidade_cor_hex, criticidade_ordem
custo_estimado BOOLEAN NOT NULL DEFAULT FALSE   -- RN-21
exige_justificativa BOOLEAN NOT NULL DEFAULT FALSE
exige_evidencia     BOOLEAN NOT NULL DEFAULT FALSE
exige_recontagem    BOOLEAN NOT NULL DEFAULT FALSE
status_tratativa    VARCHAR(20) NOT NULL DEFAULT 'NAO_APLICAVEL'
      -- NAO_APLICAVEL | PENDENTE | JUSTIFICADA | APROVADA | REPROVADA (PENDENTE nunca é gravado; ver nota)
requer_validacao_manual BOOLEAN NOT NULL DEFAULT FALSE

calculado_em TIMESTAMPTZ NOT NULL DEFAULT now()
versao_calculo SMALLINT NOT NULL DEFAULT 1
UNIQUE (auditoria_id, produto_id)
```
Índices: `(auditoria_id, classificacao)`, `(auditoria_id, valor_divergencia_custo)`,
`(produto_id, auditoria_id)` (para reincidência), `(auditoria_id) WHERE
status_tratativa='PENDENTE'`, `(auditoria_id) WHERE exige_recontagem`,
`(criticidade_codigo) WHERE criticidade_codigo IS NOT NULL` (Fase 6, distribuição
por criticidade) e o índice de cobertura `resultado_historico_categoria_idx
(auditoria_id) INCLUDE (produto_id, classificacao, valor_divergencia_custo)`
(migration 19), que deixa o histórico de conformidade por categoria resolver por
*index-only scan* em vez de materializar um agregado por loja/ano/categoria.

Imutável pós-encerramento: trigger `resultado_imutavel_pos_encerramento` recusa
`UPDATE`/`DELETE` quando a auditoria está `FINALIZADA` (RN-32) — mesma função em
`auditoria_evidencias` e `auditoria_indicadores`; `auditoria_justificativas` tem
uma variante que chega à auditoria via `item_resultado_id`.

```sql
CREATE VIEW vw_auditoria_divergencias AS
SELECT * FROM auditoria_itens_resultado
WHERE classificacao NOT IN ('CONFORME','CONFORME_APOS_RECONTAGEM');
```
O PostgreSQL expande o `*` ao criar a view, e ela nunca foi recriada: tem as colunas da
migration 09 e **não** tem `quantidade_ajustada`. Nenhum código do backend a consulta.

> **`status_tratativa = 'PENDENTE'` existe só no CHECK.** Nenhum código grava esse valor: o
> cálculo não informa a coluna (fica o default `NAO_APLICAVEL`, e o conflito do recálculo não a
> sobrescreve), e `justificativaService` só grava `JUSTIFICADA`, `APROVADA` e `REPROVADA`. Logo, o
> item que exige justificativa e ainda não tem nenhuma fica com `exige_justificativa = TRUE` e
> `status_tratativa = 'NAO_APLICAVEL'`. Quem responde "falta justificar?" é a combinação de
> `exige_justificativa` com a ausência de justificativa `APROVADA`, como faz a guarda de encerramento
> (RN-30); `status_tratativa` sozinho não responde. O índice parcial `resultado_tratativa_idx` filtra
> um valor que nunca aparece e fica vazio.

> **Recontagem por edição (migration 45).** Nas auditorias com `setores_livres`, a quantidade
> corrigida na tela de divergências vale sobre o que as contagens apuraram: vira `quantidade_final` e
> é copiada em `quantidade_ajustada`, para a tela marcar a linha como editada. Ela também tira o item
> da fila de recontagem e da validação manual.

### `auditoria_ajustes_quantidade` (migration 45)
```sql
id BIGSERIAL PK
auditoria_id        FK auditorias ON DELETE CASCADE NOT NULL
produto_id          FK produtos NOT NULL
quantidade_anterior NUMERIC(18,4)
quantidade_nova     NUMERIC(18,4) NOT NULL      -- CHECK >= 0
motivo              TEXT                        -- opcional no banco
usuario_id          FK usuarios NOT NULL
created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
```
Índice `(auditoria_id, produto_id, id DESC)`.

**`auditoria_ajuste_setores`** (migration 54): uma linha por setor onde a recontagem achou o produto
(`ajuste_id` FK ON DELETE CASCADE, `area_id` FK `auditoria_areas`, `quantidade` > 0, único por
`(ajuste_id, area_id)`). `quantidade_nova` do ajuste é a soma das linhas; ajuste sem linhas = produto
não encontrado (0) ou anterior à migration 54. A migration 53 (`area_id` único no ajuste) foi
substituída por esta. Cada edição é uma linha nova e vale a mais recente de
cada produto; as leituras originais não mudam. A API só aceita a edição em auditoria com
`setores_livres` e nos status `CONTAGEM_FINALIZADA`, `EM_RECONTAGEM` e `EM_ANALISE`. O histórico é
preservado por convenção do repositório, que só faz `INSERT`: esta tabela não tem trigger de
imutabilidade.

> **Por que a criticidade não é FK.** O desenho original apontava para
> `criticidade_faixas`. Uma FK deixaria alguém renomear a faixa "Alta" em janeiro
> e mudar o que o relatório de agosto diz — exatamente o que a RN-06 proíbe. A
> faixa aplicada sai da cópia congelada em `auditorias.parametros_congelados`, e é
> ali que ela fica: código, nome, cor e ordem gravados na linha.
>
> Pelo mesmo motivo `exige_justificativa` e `exige_evidencia` são colunas, e não
> consulta à faixa: mudar o parâmetro depois não pode alterar o que já foi exigido
> de alguém (RN-27).

> **`quantidade_contagem_N` nula significa "fora do escopo daquela contagem"**, e
> nunca "contado zero". A recontagem é parcial: o item conforme não volta para a
> 2ª rodada. Tratar a ausência como zero o transformaria em não localizado do
> nada. O escopo fica registrado em `auditoria_contagem_itens`, pré-semeado com
> quantidade zero — tanto na contagem total quanto na parcial, para a regra ser
> uma só.

> **`custo_estimado`** marca o item inesperado cujo custo não veio do saldo desta
> loja, e sim do último snapshot conhecido do produto (RN-21). Sem o aviso, o
> impacto financeiro dele pareceria tão firme quanto o dos demais.

### `auditoria_justificativas`

> **Legado desde 18/11/2026 (RN-57):** nada grava mais justificativas; a tabela guarda só o histórico.

```sql
id BIGSERIAL PK
item_resultado_id FK auditoria_itens_resultado NOT NULL
motivo_id         FK motivos_divergencia NOT NULL
observacao        TEXT
quantidade_justificada NUMERIC(18,4)   -- permite justificar parcialmente
usuario_id        FK NOT NULL
status            VARCHAR(15) NOT NULL DEFAULT 'PENDENTE'   -- PENDENTE | APROVADA | REPROVADA
avaliada_por FK usuarios, avaliada_em TIMESTAMPTZ, parecer TEXT
created_at, updated_at, created_by, updated_by
CHECK ((status = 'PENDENTE') = (avaliada_em IS NULL))
```
Sem `UNIQUE` em `item_resultado_id`: reprovação gera nova justificativa e a antiga
fica como histórico. Índices `(item_resultado_id, created_at DESC)`,
`(item_resultado_id) WHERE status = 'PENDENTE'`, `(motivo_id) WHERE status =
'APROVADA'` (Fase 6).

### `auditoria_evidencias`

> **18/11/2026 (RN-57):** evidência de divergência não é mais enviada; continuam as fotos da contagem visual (escopo SCAN) e o histórico.

```sql
id BIGSERIAL PK
auditoria_id      FK NOT NULL
escopo            VARCHAR(15) NOT NULL   -- AUDITORIA | ITEM | JUSTIFICATIVA | SCAN
item_resultado_id FK, justificativa_id FK
scan_id           FK auditoria_scans ON DELETE SET NULL   -- escopo SCAN (migration 28)
arquivo_nome  VARCHAR(255) NOT NULL
arquivo_path  TEXT NOT NULL
mime_type     VARCHAR(100) NOT NULL
tamanho_bytes INTEGER NOT NULL
hash_sha256   CHAR(64) NOT NULL
descricao     TEXT
enviado_por FK, created_at, deleted_at, deleted_by, motivo_exclusao
CHECK (
  (escopo='AUDITORIA'     AND item_resultado_id IS NULL     AND justificativa_id IS NULL     AND scan_id IS NULL) OR
  (escopo='ITEM'          AND item_resultado_id IS NOT NULL AND justificativa_id IS NULL     AND scan_id IS NULL) OR
  (escopo='JUSTIFICATIVA' AND item_resultado_id IS NOT NULL AND justificativa_id IS NOT NULL AND scan_id IS NULL) OR
  (escopo='SCAN'          AND item_resultado_id IS NULL     AND justificativa_id IS NULL     AND scan_id IS NOT NULL)
)
CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
```
Índices (todos `WHERE deleted_at IS NULL`): `(auditoria_id)`, `(item_resultado_id)`,
`(justificativa_id)`, `(scan_id)`. O escopo `SCAN` existe porque ITEM/JUSTIFICATIVA
exigem resultado apurado, que só nasce em `CONTAGEM_FINALIZADA` — tarde demais
para a foto tirada durante a contagem visual por IA.
> **Nota de implementação.** O CHECK ficou mais estrito que o esboço original:
> evidência de escopo JUSTIFICATIVA também exige `item_resultado_id`, não só
> `justificativa_id`. É o que permite a checagem "este item já tem evidência?"
> da RN-28 filtrar por `item_resultado_id` sozinho, sem se importar se a
> evidência foi anexada direto no item ou dentro de uma justificativa —
> senão a mesma pergunta precisaria de dois caminhos (índice por item e um
> JOIN via justificativa) para a mesma resposta. `auditoria_id` também é
> gravado direto na linha (não só alcançável via item/justificativa): é o
> que permite listar "todas as evidências desta auditoria" e o trigger de
> imutabilidade pós-encerramento sem JOIN.

### `auditoria_aprovacoes`

> **Legado desde 18/11/2026 (RN-57):** a aprovação saiu do fluxo; a tabela guarda só o histórico.

```sql
id BIGSERIAL PK
auditoria_id FK NOT NULL
etapa    VARCHAR(20) NOT NULL     -- ANALISE | GESTOR | DIRETORIA
ordem    SMALLINT NOT NULL
usuario_id FK NOT NULL
decisao  VARCHAR(12) NOT NULL     -- APROVADA | REPROVADA | DEVOLVIDA
observacao TEXT
decidida_em TIMESTAMPTZ NOT NULL DEFAULT now()
ip INET
UNIQUE (auditoria_id, etapa, ordem)
```
Índice `(auditoria_id, ordem)`.
> O trigger de imutabilidade desta tabela (`aprovacoes_sem_edicao`) bloqueia só `UPDATE`, não `DELETE`.
> Quando uma etapa reprova ou devolve, o service apaga a cadeia inteira de
> decisões (`aprovacaoRepo.reiniciar`) para forçar nova decisão sobre o
> estado atual — bloquear `DELETE` também travaria esse fluxo. Quem preserva
> o histórico de verdade é `audit_logs` (append-only, sem exceção).

### `auditoria_reaberturas`
```sql
id BIGSERIAL PK
auditoria_id FK NOT NULL
motivo TEXT NOT NULL CHECK (length(motivo) >= 20)
autorizado_por FK usuarios NOT NULL
status_anterior VARCHAR(30) NOT NULL
resultado_congelado JSONB NOT NULL   -- cópia integral dos indicadores e itens antes da reabertura
reencerrada_em TIMESTAMPTZ
created_at, ip
```
Índice `(auditoria_id, created_at DESC)`. O CHECK real é
`length(btrim(motivo)) >= 20`.

### `auditoria_indicadores` (materializado no encerramento)
```sql
auditoria_id PK FK
-- contadores, quantidades e valores abaixo: NOT NULL DEFAULT 0
total_skus, skus_conformes, skus_conformes_pos_recontagem,
skus_divergentes, skus_falta, skus_sobra, skus_nao_localizados, skus_inesperados  INTEGER
quantidade_teorica, quantidade_fisica NUMERIC(18,4)
valor_teorico_custo, valor_teorico_venda NUMERIC(18,2)
valor_falta_custo, valor_sobra_custo, valor_falta_venda, valor_sobra_venda NUMERIC(18,2)
divergencia_liquida_custo, divergencia_absoluta_custo   NUMERIC(18,2)
divergencia_liquida_venda, divergencia_absoluta_venda   NUMERIC(18,2)
-- anuláveis:
acuracidade_sku            NUMERIC(7,4)
acuracidade_financeira_custo NUMERIC(7,4)
acuracidade_financeira_venda NUMERIC(7,4)
total_scans, total_auditores INTEGER
duracao_contagem_minutos INTEGER
-- demais:
acuracidade_custo_anomala, acuracidade_venda_anomala BOOLEAN NOT NULL DEFAULT FALSE
calculado_em TIMESTAMPTZ NOT NULL DEFAULT now()
```
`acuracidade_*_anomala` = a divergência absoluta passou do próprio valor teórico:
a acuracidade financeira é gravada como 0 e a flag avisa o painel para destacar,
não maquiar (`services/calculo/acuracidade.js`).

---

## 2.10 Rastreabilidade

### `audit_logs`
```sql
id BIGSERIAL PK
usuario_id   FK usuarios
usuario_nome VARCHAR(150)            -- desnormalizado: o log sobrevive à exclusão do usuário
acao        VARCHAR(50) NOT NULL     -- ver ACAO_LOG em constants.js (abaixo)
entidade    VARCHAR(60) NOT NULL     -- nome da tabela
entidade_id BIGINT
auditoria_id FK auditorias           -- desnormalizado: permite "log desta auditoria"
valores_anteriores JSONB
valores_novos      JSONB
contexto    JSONB                    -- {request_id, endpoint, motivo}
ip INET, user_agent TEXT
created_at TIMESTAMPTZ NOT NULL DEFAULT now()
busca       TEXT GENERATED ALWAYS AS (lower(usuario_nome, entidade, entidade_id, acao,
            e os 3 JSONB truncados em 300 caracteres cada)) STORED   -- migration 18
```
Ações (`ACAO_LOG`): `LOGIN`, `LOGIN_FALHA`, `LOGOUT`, `CRIAR`, `ATUALIZAR`,
`EXCLUIR`, `TROCAR_SENHA`, `RESETAR_SENHA`, `VINCULAR_PERFIL`,
`DESVINCULAR_PERFIL`, `MUDAR_STATUS`, `ESTORNAR`, `APROVAR`, `REABRIR`,
`EXPORTAR`, `CONSULTAR` (única ação de leitura, só em relatório dirigido a um
registro), `ACESSO_NEGADO`. Não há CHECK no banco; a migration 31 gravou também
`LIMPEZA_DADOS_INCOMPLETOS`.

Índices: `(entidade, entidade_id, created_at DESC)`, `(auditoria_id, created_at DESC)
WHERE auditoria_id IS NOT NULL`, `(usuario_id, created_at DESC)`,
`(acao, created_at DESC)`, `(created_at DESC)` e GIN trigram em `busca` (os dois
últimos para a tela "Auditoria do Sistema", que pergunta pela rede inteira).
Sem `UPDATE`/`DELETE` — imposto pelo trigger `audit_logs_imutavel`
(`AUDIT_LOG_IMUTAVEL`), não por convenção. Por isso `busca` é coluna gerada: não
existe "preencher depois".

---

## 2.11 Análise histórica (seções 28–32) · ✅ implementada (Fase 6)

### `mv_divergencias_confirmadas`

Nome diferente do esboço original (`mv_produto_reincidencia`) e propósito mais largo: uma
linha por **item com divergência confirmada** (não uma linha por produto+loja já agregada) —
porque ranking de produtos por perda/falta/sobra também precisa de granularidade por item
entre auditorias, não só reincidência (RN-26).

```sql
CREATE MATERIALIZED VIEW mv_divergencias_confirmadas AS
SELECT
  r.id AS item_resultado_id, a.id AS auditoria_id,
  a.loja_id, l.regional_id, l.marca_id, l.estado,
  r.produto_id, r.classificacao, r.criticidade_codigo,
  r.valor_divergencia_custo, r.valor_divergencia_venda,
  r.divergencia_quantidade,
  a.finalizada_em
FROM auditoria_itens_resultado r
JOIN auditorias a ON a.id = r.auditoria_id
JOIN lojas l ON l.id = a.loja_id
WHERE a.status = 'FINALIZADA'
  AND r.classificacao IN ('FALTA', 'SOBRA', 'NAO_LOCALIZADO');
```
> `divergencia_quantidade` entrou na Fase 8+ (migration `1700000012_score_risco.js`), para o
> score de risco ter uma dimensão de quantidade separada de valor financeiro. Não existe
> `CREATE OR REPLACE MATERIALIZED VIEW` no PostgreSQL — a migration recria a view inteira
> (índices inclusive), não faz um `ALTER`.

Índice único em `item_resultado_id` (exigido por `REFRESH ... CONCURRENTLY`), mais índices em
`(produto_id, loja_id, finalizada_em)` para a consulta de reincidência da RN-26 e em
`(produto_id, finalizada_em)`/`(regional_id, ...)`/`(marca_id, ...)`/`(estado, ...)`/
`(classificacao, ...)` para ranking de produtos e os filtros do dashboard executivo.

**Sem job de atualização periódico** — não existe infraestrutura de cron neste projeto (ver
nota completa na Fase 6 em `docs/09-plano-de-fases.md`). A view é atualizada automaticamente
ao final de todo encerramento de auditoria (fora da transação do encerramento, best-effort) e
por um endpoint manual (`POST /indicadores/atualizar-reincidencia`, só ADMIN).

Reincidência (RN-26) é uma **consulta** sobre esta view, não uma coluna materializada à parte:
```sql
SELECT produto_id, loja_id, COUNT(DISTINCT auditoria_id) AS ocorrencias
  FROM mv_divergencias_confirmadas
 WHERE finalizada_em >= now() - (:janela_meses || ' months')::interval
 GROUP BY produto_id, loja_id
HAVING COUNT(DISTINCT auditoria_id) >= :min_ocorrencias;
```

Ranking de lojas e evolução de acuracidade por loja **não precisaram de view própria**: uma
linha por auditoria finalizada em `auditoria_indicadores` (Fase 5) já é o grão certo — a
consulta soma/agrega direto, sem materializar nada a mais.

**Score de risco do produto (seção 29) · ✅ implementado (Fase 8+)** — sem tabela nova, é uma
consulta sobre `mv_divergencias_confirmadas` com `percent_rank()` por dimensão:

```sql
WITH base AS (
  SELECT produto_id,
         COUNT(*)                          AS frequencia,
         SUM(ABS(valor_divergencia_custo)) AS valor,
         SUM(ABS(divergencia_quantidade))  AS quantidade,
         MAX(finalizada_em)                AS ultima_ocorrencia
    FROM mv_divergencias_confirmadas
   WHERE <mesmo filtro de rede do ranking/dashboard>
   GROUP BY produto_id
)
SELECT produto_id,
       ( percent_rank() OVER (ORDER BY frequencia)        * :peso_frequencia
       + percent_rank() OVER (ORDER BY valor)              * :peso_valor
       + percent_rank() OVER (ORDER BY quantidade)          * :peso_quantidade
       + percent_rank() OVER (ORDER BY ultima_ocorrencia)   * :peso_recencia
       ) * 100 AS score
  FROM base;
```

Pesos em `score_risco.pesos` (parâmetro `json`, já seedado desde o início do projeto —
`{frequencia: 0.4, valor: 0.3, quantidade: 0.2, recencia: 0.1}` — mesmo antes de existir
código nenhum consumindo, ficou pronto esperando esta fase). `percent_rank()`, não min-max:
um outlier financeiro gigante não arrasta os demais para perto de zero, porque a normalização
é pela ORDEM dentro do recorte, não pela distância até o extremo.

**Efeito colateral que vale registrar, não é bug:** `finalizada_em` é uma coluna da
*auditoria*, uma só data para todo produto que divergiu ali dentro — então é comum vários
produtos empatarem em "última ocorrência" quando só divergiram na mesma auditoria.
`percent_rank()` empata quem empata, e quando o recorte inteiro empata a dimensão de recência
degenera para 0 em todo mundo (não há comparação possível, e o percentil de "não comparável" é
zero por definição). Some com um histórico de vários encerramentos ao longo de meses; é um
efeito real só em recortes pequenos ou muito recentes.

**Com o catálogo único (migration 52)**, `produto_id` volta a ser único na rede — o
`GROUP BY produto_id` do score e do ranking de produtos volta a juntar o mesmo
código de lojas diferentes (entre as migrations 32 e 52 não juntava). As auditorias
antigas foram religadas ao produto único na fusão, então o histórico também cruza lojas.

---

## 2.12 Jornada e desempenho do auditor · ✅ implementada (Fase 9, migration 20)

A jornada é **derivada** dos três fluxos append-only que já existiam
(`auditoria_scans`, `audit_logs`, `auditoria_status_historico`). As duas
primeiras tabelas abaixo são cache do cálculo, não fonte; metas e feedbacks são
o oposto — dados que nenhum evento produz.

### `auditoria_jornada_sessoes` — uma linha por (auditoria, auditor)
```sql
id BIGSERIAL PK
auditoria_id        FK auditorias ON DELETE CASCADE NOT NULL
usuario_id          FK usuarios NOT NULL
primeiro_evento_em, ultimo_evento_em  TIMESTAMPTZ NOT NULL   -- janela observada, não a da auditoria
segundos_total, segundos_ativo, segundos_inativo, segundos_pausa  INTEGER NOT NULL DEFAULT 0
eventos, scans, produtos_distintos, areas  INTEGER NOT NULL DEFAULT 0
eventos_descartados INTEGER NOT NULL DEFAULT 0              -- relógio implausível
janela_inatividade_seg INTEGER NOT NULL                     -- sob que regra foi calculada
versao_calculo      SMALLINT NOT NULL
calculado_em        TIMESTAMPTZ NOT NULL DEFAULT now()
UNIQUE (auditoria_id, usuario_id)
CHECK (ultimo_evento_em >= primeiro_evento_em)
CHECK (segundos_total = segundos_ativo + segundos_inativo + segundos_pausa)   -- e todos >= 0
```
Índices `(usuario_id, primeiro_evento_em DESC)`, `(auditoria_id)`,
`(versao_calculo, calculado_em)`. Trigger `jornada_sessao_derivada` recusa
qualquer `UPDATE` fora do recálculo, que se declara com `SET LOCAL
app.jornada_recalculo = 'on'`; `DELETE` é livre (apagar cache é seguro). Somar as
sessões de uma auditoria **não** dá o tempo de parede dela: auditores trabalham em
paralelo.

### `auditoria_jornada_etapas`
```sql
id BIGSERIAL PK
sessao_id     FK auditoria_jornada_sessoes ON DELETE CASCADE NOT NULL
escopo        VARCHAR(10) NOT NULL       -- FASE (macro-etapa) | AREA (área física)
chave         VARCHAR(60) NOT NULL       -- código da fase ou id da área como texto
rotulo        VARCHAR(120) NOT NULL
ordem         SMALLINT NOT NULL DEFAULT 0
iniciada_em   TIMESTAMPTZ NOT NULL, concluida_em TIMESTAMPTZ   -- CHECK concluida >= iniciada
segundos_total, segundos_ativo, eventos, produtos_distintos  INTEGER NOT NULL DEFAULT 0
UNIQUE (sessao_id, escopo, chave)
CHECK (segundos_ativo <= segundos_total)
```
Índice `(sessao_id, escopo, ordem)`. Auditoria sem `usa_areas` simplesmente não tem
linhas `AREA`.

### `auditor_metas`
```sql
id BIGSERIAL PK
usuario_id      FK usuarios ON DELETE CASCADE NOT NULL
metrica         VARCHAR(40) NOT NULL
alvo            NUMERIC(12,2) NOT NULL          -- CHECK >= 0
periodo         VARCHAR(10) NOT NULL DEFAULT 'MENSAL'   -- MENSAL | TRIMESTRAL | ANUAL
vigencia_inicio DATE NOT NULL, vigencia_fim DATE        -- fim NULL = meta corrente; CHECK fim >= início
observacao TEXT, created_at, created_by, updated_at, updated_by
```
`UNIQUE (usuario_id, metrica, periodo) WHERE vigencia_fim IS NULL` — uma meta
corrente por métrica; as encerradas ficam para a comparação retroativa. Índice
`(usuario_id, vigencia_inicio DESC)`. Tabela própria, e não `configuracoes`,
porque lá não existe escopo "usuário".

### `auditor_feedbacks`
```sql
id BIGSERIAL PK
auditor_id    FK usuarios ON DELETE CASCADE NOT NULL
gestor_id     FK usuarios NOT NULL             -- CHECK gestor_id <> auditor_id
auditoria_id  FK auditorias ON DELETE SET NULL -- opcional (feedback do período)
tipo          VARCHAR(20) NOT NULL   -- QUALIDADE | PRODUTIVIDADE | PRAZO | RECONHECIMENTO | GERAL
conteudo      TEXT NOT NULL          -- CHECK length(btrim) >= 10
lido_em, created_at, deleted_at, deleted_by
```
Índices `(auditor_id, created_at DESC) WHERE deleted_at IS NULL` e
`(auditoria_id) WHERE auditoria_id IS NOT NULL AND deleted_at IS NULL`.

---

## 2.13 Importações em massa de cadastro

Três tabelas-irmãs, separadas de `auditoria_importacoes` (que importa o **saldo**
de uma auditoria e exige `auditoria_id`). Todas guardam o arquivo original com
SHA-256 e usam duas fases: validar/analisar devolve a prévia; confirmar **relê o
arquivo** dentro da transação, em vez de confiar numa prévia materializada que
envelhece entre as duas fases. Nenhuma tem tabela de linhas.

### `produto_importacoes` (migrations 21 e 33)
```sql
id BIGSERIAL PK
loja_id       FK lojas                          -- migration 33; histórico: deixou de ser preenchida na 52
arquivo_nome VARCHAR(255), arquivo_path TEXT, arquivo_hash CHAR(64), arquivo_bytes BIGINT  -- NOT NULL
formato       VARCHAR(10) NOT NULL             -- CSV | XLSX
status        VARCHAR(20) NOT NULL DEFAULT 'VALIDADA'   -- VALIDADA | REJEITADA | APLICADA
total_linhas, linhas_novas, linhas_existentes, linhas_erro  INTEGER NOT NULL DEFAULT 0
produtos_criados, codigos_barras_criados                   INTEGER NOT NULL DEFAULT 0
resumo        JSONB                            -- contagem por código de problema + colunas não reconhecidas
created_at, created_by, aplicada_em, aplicada_por
```
Índices `(created_at DESC)`, `(created_by, created_at DESC)`, `(loja_id)`.
`loja_id` foi criado **sem** `NOT NULL` (o comentário da migration fala em "NOT
NULL direto", mas o SQL não o aplica); a obrigatoriedade fica na aplicação.

### `usuario_importacoes` (migration 27) / `loja_importacoes` (migrations 30 e 39)
```sql
id BIGSERIAL PK
arquivo_nome, arquivo_path, arquivo_hash CHAR(64), arquivo_bytes BIGINT   -- NOT NULL
formato       VARCHAR(10) NOT NULL             -- CSV | XLSX
status        VARCHAR(20) NOT NULL             -- default ANALISADA (usuários) / ANALISANDO (lojas)
      -- ANALISANDO | ANALISADA | PROCESSANDO | CONCLUIDA | CONCLUIDA_PARCIAL | FALHOU | EXPIRADA
mapeamento    JSONB
total_linhas, criados, ignorados, falhas  INTEGER NOT NULL DEFAULT 0
atualizados   INTEGER NOT NULL DEFAULT 0       -- só loja_importacoes (migration 39)
resultado     JSONB                            -- uma entrada por linha
created_at, created_by, concluida_em
expira_em     TIMESTAMPTZ NOT NULL DEFAULT now() + 24h
```
Índices `(created_at DESC)`, `(created_by, created_at DESC)` e
`(status, expira_em) WHERE status IN ('ANALISADA','ANALISANDO')` — a sessão parada
há mais de 24h é limpa no próximo upload. Em `usuario_importacoes`, `resultado`
**nunca** guarda senha: a senha provisória só existe em memória entre o commit e
o download do relatório de credenciais. Cada linha confirmada passa pelo mesmo
service do cadastro individual (`usuarioService` / `lojaService.criar`). Detalhe
em `docs/usuarios-importacao.md` e `docs/lojas-importacao.md`.
