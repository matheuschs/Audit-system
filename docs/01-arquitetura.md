# 01 — Arquitetura Geral

## 1.1 Princípio arquitetural

O sistema é **um livro-razão de auditoria**, não um CRUD de estoque. A consequência prática:

> **Nada é sobrescrito. Tudo é versionado, datado e atribuído a um usuário.**

Três camadas de dados com regras de mutabilidade distintas:

| Camada | Tabelas | Mutabilidade |
|---|---|---|
| **Fatos brutos** (verdade primária) | `auditoria_snapshot_itens`, `auditoria_scans`, `auditoria_movimentacoes`, `auditoria_ajustes_quantidade` | **Imutável** após congelamento. Correção = novo registro de estorno. Na recontagem por edição (RN-49), cada edição é uma linha nova e vale a mais recente; as leituras não mudam. |
| **Agregados derivados** | `auditoria_contagem_itens`, `auditoria_itens_resultado`, `auditoria_indicadores` | Recalculável. Sempre reconstruível a partir da camada de fatos. |
| **Tratativa humana** | `auditoria_justificativas`, `auditoria_evidencias`, `auditoria_aprovacoes` | Versionada via `audit_logs`. |

Se um agregado for corrompido, ele deve ser 100% reconstruível a partir dos fatos brutos. Esse é o teste de aceitação da arquitetura de dados.

---

## 1.2 Topologia

O sistema se chama **StockLens**.

```
┌────────────────────────────────────────────────────────────────┐
│  CLIENTES                                                       │
│                                                                 │
│  Mobile / Tablet / Coletor          Desktop                     │
│  (auditor — tela de contagem)       (gestor / diretoria)        │
│         │                                  │                    │
│         │ PWA + IndexedDB + Service Worker │                    │
│         └──────────────┬───────────────────┘                    │
└────────────────────────┼───────────────────────────────────────┘
                         │ HTTPS / JSON
┌────────────────────────┼───────────────────────────────────────┐
│  PRODUÇÃO: proxy de borda (rede externa stocklens_proxy) — TLS + HSTS │
└────────────────────────┼───────────────────────────────────────┘
                         │ HTTP (rede interna)
┌────────────────────────┼───────────────────────────────────────┐
│  NGINX do frontend (estáticos + proxy de /api + gzip + CSP)    │
└────────────────────────┼───────────────────────────────────────┘
                         │
┌────────────────────────┼───────────────────────────────────────┐
│  API Node.js + Express                                          │
│                                                                 │
│  routes → middlewares → validators → controllers                │
│                            ↓                                    │
│                        services  (REGRAS DE NEGÓCIO)            │
│                            ↓                                    │
│                      repositories  (SQL)                        │
│                            ↓                                    │
│                      db (pg.Pool + transações)                  │
│                                                                 │
│  jobs/ no mesmo processo (setInterval): erpPoller,              │
│        notificacaoPoller (detecção + drenagem da fila de envio) │
└──────┬─────────────────┼──────────────────────┬────────────────┘
       │                 │                      │ saída HTTP
       │         ┌───────┴────────┐   ┌─────────┴──────────────────┐
       │         │  PostgreSQL 16 │   │ Integrações (todas com     │
       │         └────────────────┘   │ driver `mock` por padrão): │
       │                              │ ERP · e-mail (HTTP/SMTP) · │
 ┌─────┴────────────┐                 │ WhatsApp (Evolution API) · │
 │ Storage anexos   │                 │ push web (VAPID) ·         │
 │ (FS local; S3    │                 │ OpenAI Vision (contagem    │
 │  ainda não feito)│                 │ visual, desligada padrão)  │
 └──────────────────┘                 └────────────────────────────┘
```

**Produção atrás de proxy de borda** (`docker-compose.prod.yml`, desde 19/10/2026): o TLS
termina no proxy da rede externa `stocklens_proxy`, não no nginx do frontend. O frontend é o único
serviço ligado a essa rede; backend e Postgres ficam só na `rede-inventario`, sem porta
publicada. Por haver dois proxies na frente da API, `TRUST_PROXY_HOPS=2` em produção (1 em dev)
— sem isso, rate limit por IP e `audit_logs` gravariam o IP do proxy. O antigo
`frontend/nginx.prod.conf` (TLS + certbot no próprio nginx) continua no repositório, mas o
overlay de produção não o monta mais.

**HTTPS na rede local, fora do repositório** (desde 04/11/2026): na máquina de desenvolvimento, o
container `stocklens_https` publica a porta 8443, termina o TLS com certificado autoassinado e repassa a
`stocklens_frontend:80`, para o navegador do celular liberar a câmera. Foi criado com `docker run`, não
está em nenhum compose, e a configuração fica em `%USERPROFILE%\.sl-https`. Com ele, há dois proxies
na frente da API, mas `TRUST_PROXY_HOPS` continua em 1 (R-22 e R-24 em `docs/07-riscos-tecnicos.md`).

**Cache de dashboards via Redis: implementado na Fase 8+** (`backend/src/services/cache/`,
ver `docs/09-plano-de-fases.md`) — opcional de verdade, não “opcional, não instalar agora”: o
driver `memory` (padrão) já entrega o ganho sozinho, sem Redis nenhum; `CACHE_DRIVER=redis`
liga o Redis quando ele existir, sem mudar código. A Central de Auditoria também usa esse cache
por escopo. **Ainda pendente:** locks distribuídos e worker separado para cálculo de divergências
de auditorias muito grandes — não fizeram parte do item "Redis para cache de dashboards" do
backlog.

**Jobs em processo, não em worker.** `backend/src/jobs/erpPoller.js` e
`backend/src/jobs/notificacaoPoller.js` são `setInterval` dentro do próprio processo da API,
ligados por `ERP_POLL_ENABLED` / `NOTIFICACAO_POLL_ENABLED` (ambos `false` por padrão) e
parados no encerramento gracioso de `server.js`. A durabilidade das notificações vem da tabela
`notificacao_envios` (a fila é o banco), não de um serviço de fila. Isso pressupõe **uma única
réplica** do backend — com várias, cada uma rodaria os pollers.

---

## 1.3 Decisões técnicas e justificativas

### Front-end: JavaScript puro com ES Modules nativos

- **Sem framework**, conforme exigido. A modularização usa `import`/`export` nativos do browser — suportado por 100% dos alvos (Chrome/Edge/Safari modernos, Android 8+).
- **Sem build, nem em desenvolvimento nem em produção.** O navegador carrega os módulos direto: o `frontend/Dockerfile` copia `index.html` e `src/` como estão para o nginx, e `frontend/package.json` não tem dependência nenhuma (só scripts: `servidor-dev.js`, checagem de sintaxe e `node --test`). O build com `esbuild` previsto no planejamento original **não foi adotado**; as páginas são carregadas sob demanda por `import()` dinâmico no router, o que mantém o boot pequeno.
- **Componentes** são classes ES que seguem um contrato mínimo (`frontend/src/core/Component.js`): `constructor(props)`, `render(): HTMLElement`, `mount(parent)`, `destroy()` e `aoDestruir(fn)` para registrar limpeza de listeners. Sem virtual DOM — manipulação direta de DOM com o helper `el()` de `utils/dom.js`, que é mais rápido que qualquer framework para as tabelas grandes deste sistema.
- **Estado** via um `Store` central minimalista (`core/store.js`, observable pub/sub, ~80 linhas). Sem Redux, sem proxies mágicos.
- **Navegação** declarada em um só lugar (`components/layout/navegacao.js`, com teste em `frontend/test/navegacao.test.js`): barra lateral plana, grupos com título de seção (Operação, Análises, Cadastros, Administração), item visível só para quem tem a permissão. Tela inicial por perfil (`services/inicio.js`): Central para quem tem `indicador.visualizar`, "Minhas auditorias" para o Auditor. Rótulos atuais que diferem da rota: "Alertas" → `/prioridades` (antes "Prioridades de hoje"), "Conformidade" → `/nao-conformidades` (antes "Não Conformidades"), "Indicadores" → `/dashboard`, "Auditoria do Sistema" → `/logs`.

### Front-end: PWA obrigatório desde o início

A seção 43 do documento é um requisito de arquitetura, não uma feature. Não dá para "adicionar offline depois" — a camada de persistência precisa nascer offline-first:

```
Bipagem → gera UUID v4 no cliente (client_uuid)
        → grava em IndexedDB (store `fila`, chave client_uuid)
        → atualiza contador na UI IMEDIATAMENTE (otimista)
        → SyncEngine envia lotes de até 25 leituras a cada 4 s
          (e na hora em que o evento `online` dispara)
        → API responde com os UUIDs aceitos e os duplicados
        → remove da fila no IndexedDB
```

Stores do IndexedDB (`services/offline/db.js`): `fila`, `catalogo`, `codigos` (código de
barras → produto, para resolver offline), `meta` e `fotos` (foto, observação ou sugestão do produto
sem cadastro, enviadas depois pela `fotoQueue.js`). A API aceita até 500 leituras por lote.

A UI **nunca** espera a rede. O `SyncEngine` é a única parte do frontend que conhece a API durante a contagem.

O Service Worker (`frontend/service-worker.js`) cuida só do **shell** (HTML/CSS/JS, network-first
com `cache: 'no-cache'`) e do recebimento de push; ele nunca intercepta `/api/`.

### Back-end: Express + `pg` puro (sem ORM)

- **Sem ORM.** Este sistema faz `COPY` de 50 mil linhas, `INSERT ... ON CONFLICT` em lote, agregações analíticas com window functions e CTEs recursivas de reincidência. ORMs atrapalham em todos esses pontos e escondem N+1.
- **`pg` (node-postgres)** com pool de conexões. Repositórios escrevem SQL explícito e parametrizado.
- **Migrations com `node-pg-migrate`** — migrations em JS/SQL versionadas, `up`/`down` (hoje são 47, em `db/migrations/`), executadas no boot do container por `backend/docker-entrypoint.sh`, que também roda os seeds idempotentes (exceto com `SKIP_SEED=true`). Fora do Docker: `npm run migrate:up` e `npm run seed`. Nenhuma criação manual de banco.
- **Validação com `zod`** nos validators (schemas compartilháveis com o frontend no futuro). As mensagens de fábrica do zod são trocadas por texto de usuário final no boot (`errors/zodMensagens.js`), e o erro de validação lista os campos com problema.
- **Integrações externas atrás de driver plugável**, sempre com `mock` como padrão: ERP (`ERP_DRIVER=mock|http`), e-mail (`EMAIL_DRIVER=mock|http|smtp`), WhatsApp (`WHATSAPP_DRIVER=mock|http|evolution`), cache (`CACHE_DRIVER=memory|redis`). Nada pago ou externo é acionado sem configuração explícita.
- **Contagem visual por IA** (`docs/10-contagem-visual-ia.md`): `services/ia/AIVisualCountProvider.js` é o único ponto que importa o SDK `openai`; `VisualCountingService` orquestra. Desligada por padrão (`VISUAL_COUNT_ENABLED=false`); ligada sem `OPENAI_API_KEY`, o servidor não sobe. O modelo recebe só a foto e a identificação do produto — nunca saldo, contagem anterior ou divergência (a contagem cega vale também para a IA).

### Precisão numérica

- **Toda quantidade:** `NUMERIC(18,4)` — permite fracionados (granel, peso) sem retrabalho futuro.
- **Todo valor monetário:** `NUMERIC(18,6)` para unitários, `NUMERIC(18,2)` para totais.
- **Proibido `FLOAT`/`DOUBLE` em qualquer campo financeiro.** No Node, valores monetários trafegam como **string** no JSON (o `pg` já retorna `NUMERIC` como string por padrão — manter esse comportamento) e são formatados na borda de apresentação.

### Tempo

- **Todo timestamp é `TIMESTAMPTZ`**, gravado em UTC.
- Datas de negócio (data prevista de auditoria) são `DATE`, sem fuso.
- O `lido_em` do scan (relógio do dispositivo, não confiável) é gravado **separado** de `registrado_em` (relógio do servidor, confiável). Ordenação e relatórios usam `registrado_em`.

---

## 1.4 Segurança — modelo de acesso

### Autenticação
- **Access token JWT**, expiração curta (15 min, `JWT_ACCESS_EXPIRES`), assinado com `JWT_SECRET`, payload: `sub`, `perms` (permissões já resolvidas), `escopos` (`[{ p: perfil, t: tipo, i: id }]`), `jti`.
- **Refresh token opaco** (random 512 bits), guardado **hasheado** em `refresh_tokens`, expiração 8h (turno de trabalho), **rotativo**: cada uso emite um novo e revoga o anterior. Reuso de token já revogado ⇒ revoga toda a família (detecção de roubo).
- Senhas com **bcrypt** (`bcrypt` 6), cost 12 por padrão (`BCRYPT_ROUNDS`, aceito entre 10 e 15).
- Rate limit global e limites específicos (`middlewares/rateLimit.js`): falhas de login por IP, refresh, uploads e análises de foto por IA (chamada paga) — `RATE_LIMIT_*` no `.env`.

### Autorização em duas dimensões

Não basta "perfil". Um Gestor de Loja da loja 17908 não pode ver a auditoria da loja 20114. Portanto:

```
permissão  =  (o QUE pode fazer)   ×   (SOBRE QUAL escopo)
              perfis_permissoes         usuarios_perfis.escopo_tipo/escopo_id
                                        GLOBAL | REGIONAL | LOJA
```

Middleware `authorize('auditoria.aprovar')` verifica a ação (há também `authorizeTodas` e `exigirPerfil`), e toda negação vai para `audit_logs`. O escopo **não** virou middleware (`scopeGuard` previsto no planejamento não existe): `permissaoService.filtroEscopoSql(principal, …)` monta o fragmento SQL que os services passam aos repositórios em **toda query de listagem**, e `podeAcessarLoja` protege a leitura de um registro só. O filtro de escopo é aplicado no repositório, nunca no frontend.

Perfis (`config/constants.js`): `ADMIN`, `DIRETORIA`, `GESTOR_AUDITORIA`, `GESTOR_REGIONAL`, `GESTOR_LOJA`, `AUDITOR`. O `GESTOR_REGIONAL` tem vínculo sempre de escopo `REGIONAL`, aprova auditorias e avalia justificativas; não cria, não conta e não mexe em cadastro. O catálogo perfil × permissão (59 permissões) é `PERMISSOES_POR_PERFIL`, no mesmo arquivo; o seed `db/seeds/01_perfis_permissoes.js` o grava no banco, e por isso uma edição só vale depois de `npm run seed` (ou de reiniciar o container, que roda os seeds no boot).

### Contagem cega — segurança, não UI

**Esta é a regra crítica do sistema.** Esconder a quantidade esperada no CSS ou no JavaScript é inaceitável: qualquer auditor abre o DevTools e vê o payload.

Mitigação em quatro camadas:
1. **DTO dedicado.** O endpoint `GET /auditorias/:id/contagem/*` usa um serializer com whitelist explícita (`serializers/contagem.serializer.js`) que fisicamente não tem acesso aos campos `quantidade_snapshot`, `custo_unitario`, `preco_venda`. A query SQL **não seleciona essas colunas**.
2. **Barreira na resposta.** O middleware `blindCountGuard` envolve todas as rotas de contagem e varre recursivamente o JSON antes de ele sair, procurando nomes e prefixos proibidos (`divergencia_`, `valor_`, `acuracidade`…). Fora de produção, um vazamento derruba a requisição com `500 CONTAGEM_CEGA_VIOLADA`; em produção, o campo é removido e o incidente vai para o log.
3. **Permissão, não estado.** As rotas de resultado, timeline e evidências exigem `auditoria.analisar` ou `relatorio.visualizar`, que o AUDITOR não tem: ele recebe `403` nelas sempre, e a negação fica em `audit_logs`. **Desde 03/11/2026 (RN-49)**, `/divergencias`, `/divergencias/resumo`, `/indicadores`, `/itens/:produtoId` e `/mapeamento.xlsx` aceitam também `auditoria.ajustar_quantidade`, que o AUDITOR tem. Ou seja, a cegueira vale na tela e nas rotas de contagem. Essa permissão não olha o status da auditoria, e a rota não tem guarda de estado (ver R-23 em `docs/07-riscos-tecnicos.md`). A edição em si (`PUT /itens/:produtoId/quantidade`) só vale em auditoria de setores livres e depois de encerrada a contagem.
4. **Teste automatizado de regressão.** Testes de integração (`test/integration/contagem.test.js`) e unitário (`test/unit/contagem/blindCountGuard.test.js`) que falham se qualquer chave proibida aparecer no JSON, em qualquer nível de aninhamento.

---

## 1.5 Estratégia de concorrência

| Cenário | Mecanismo |
|---|---|
| 3 auditores bipando o mesmo produto simultaneamente | `INSERT ... ON CONFLICT (contagem_id, produto_id, area_id) DO UPDATE SET quantidade = quantidade + EXCLUDED.quantidade` — atômico no banco, sem lock de aplicação |
| Reenvio de lote por falha de rede | `UNIQUE (contagem_id, client_uuid)` + `ON CONFLICT DO NOTHING`; a API responde quais UUIDs foram aceitos |
| Dois gestores finalizando a contagem ao mesmo tempo | `SELECT ... FOR UPDATE` na linha da auditoria dentro da transação + verificação de status esperado |
| Duas auditorias abertas na mesma loja | Índice único parcial: `UNIQUE (loja_id) WHERE status NOT IN ('FINALIZADA','CANCELADA')` |
| Cálculo de divergências disparado duas vezes | Advisory lock `pg_advisory_xact_lock(hashtext('audit:'||id))` |

---

### Escrita de segurança dentro de transação — armadilha confirmada

> Encontrada na validação da Fase 1, em código que parecia correto.

Ao detectar reuso de refresh token, o serviço revogava a família **e** lançava o erro dentro do
mesmo `withTransaction`. O `throw` disparava `ROLLBACK` e desfazia a própria revogação: o sistema
detectava o roubo, respondia `401` — e o token roubado continuava valendo. O evento de segurança
também sumia do `audit_logs`.

**Regra que fica:** quando uma escrita precisa persistir *apesar* da falha — revogação por
suspeita de fraude, log de acesso negado, registro de tentativa de login — ela vai em transação
própria, **commitada antes** de lançar o erro. Só o que deve ser desfeito junto com a operação
fica dentro da transação dela.

Coberto pelo teste `test/integration/auth.test.js` → *"reuso de token já rotacionado derruba a
FAMÍLIA inteira"*.

### `CHECK` + `ON CONFLICT DO UPDATE` — armadilha confirmada

> Encontrada na validação da Fase 3. Nenhum estorno funcionava, e o código parecia correto.

O agregado da contagem tem `CHECK (quantidade >= 0)`. O estorno somava a quantidade negativa
com o padrão usado nos outros caminhos de escrita:

```sql
INSERT INTO auditoria_contagem_itens (..., quantidade) VALUES (..., -3)
ON CONFLICT (contagem_id, produto_id, area_id) DO UPDATE
   SET quantidade = auditoria_contagem_itens.quantidade + EXCLUDED.quantidade
```

O PostgreSQL avalia o `CHECK` na linha **proposta** pelo `INSERT`, antes de o `ON CONFLICT`
desviar para o `UPDATE`. Com `-3` proposto, o comando morria com `23514` mesmo quando o
resultado real (`19 − 3 = 16`) era perfeitamente válido. Pior: o erro chegava traduzido como
"o estorno deixaria a quantidade negativa" — uma mensagem plausível, que mandaria o auditor
procurar um problema inexistente.

**Regra que fica:** `ON CONFLICT DO UPDATE` só serve quando a linha proposta é válida sozinha.
Para um delta que pode ser negativo sobre uma linha que já existe, use `UPDATE` direto — aí o
`CHECK` avalia o resultado, que é justamente a regra desejada (RN-13: estornar até zerar é
permitido; passar disso, não).

Coberto pelo teste `test/integration/contagem.test.js` → *"registra o estorno como leitura
negativa ligada à original"*.

---

## 1.6 Estratégia de performance

| Ponto crítico | Solução |
|---|---|
| Importar planilhas grandes (saldo, SKUs: até 200 mil linhas por padrão) | CSV e XLSX lidos em stream (`parserCsv.js`, `parserXlsx.js` com `WorkbookReader` do exceljs e fallback em memória até 8 MB, porque o modo streaming falha com arquivos gerados pelo próprio exceljs); itens gravados por **um único `INSERT ... SELECT FROM UNNEST(...)`** por lote. O `COPY FROM STDIN` para staging previsto no planejamento não foi necessário. Teto de linhas (`IMPORTACAO_MAX_LINHAS`) e conferência do diretório do zip contra "zip bomb" antes de ler (`utils/limitesImportacao.js`). |
| Gravar lote de 500 scans | Um único `INSERT` multi-VALUES + um único `UPDATE ... FROM (VALUES ...)` para os agregados. 2 queries por lote, não 1000. |
| Calcular divergências de 50k SKUs | Uma única query `INSERT INTO auditoria_itens_resultado SELECT ... FULL OUTER JOIN` dentro de transação. Zero loops em JavaScript. |
| Dashboards executivos | Indicadores **materializados** em `auditoria_indicadores` no encerramento e view materializada `mv_divergencias_confirmadas` (ranking de produtos, reincidência, score de risco). Dashboard e Central leem tabela pronta, com cache por escopo (`services/cache/`), não agregam 10 milhões de scans. |
| Listagens | Paginação keyset com cursor opaco em base64url (`repositories/base/paginacao.js`), não `OFFSET`. |
| Crescimento de `auditoria_scans` | Preparado para particionamento por `RANGE (registrado_em)` mensal quando passar de ~50M linhas. Estrutura já compatível. |

---

## 1.7 Observabilidade

- **Logs estruturados** em JSON (`pino`), com `request_id` propagado por `AsyncLocalStorage`.
- **`audit_logs`** é separado dos logs de aplicação: é dado de negócio, fica no PostgreSQL, nunca expira. É gravado explicitamente pelos services e por `authorize` (negações) via `auditLog.repository.js` — não por um middleware genérico — e exposto só para leitura em `GET /api/v1/logs` (tela "Auditoria do Sistema", `/logs`, permissão `log.visualizar`).
- **Postgres loga queries acima de 500 ms** (`log_min_duration_statement=500` no `docker-compose.yml`).
- **Healthcheck** `/health` (liveness) e `/health/ready` (banco + migrations aplicadas).

---

## 1.8 Módulos funcionais (estado em 10/12/2026)

Além do ciclo de auditoria das Fases 1–7 (cadastros, importação de saldo, contagem cega,
resultado, tratativa, aprovação, encerramento e reabertura), o código tem hoje:

| Módulo | Backend | Frontend | Observação |
|---|---|---|---|
| **Central de Auditoria** | `services/central/`, `GET /central` | `/central` | Cockpit executivo da operação, um número + link para o módulo dono (`pages/central/executiva/`, `services/central/blocosExecutivos.js`, `central-executiva.css`). O KPI "Tratativas concluídas" ocupa o lugar do prazo da tratativa (RN-39, revogada). |
| **Alertas** (antes "Prioridades de hoje") | `GET /central/prioridades` (`services/central/prioridades.js`, `filaService.js`) | `/prioridades` | Fila de ação do dia; a rota e o contador mantiveram o nome antigo. |
| **Conformidade** (menu; antes "Não Conformidades") | `GET /nao-conformidades[/panorama]` (`rede.routes.js`, `naoConformidadeService.js`) | `/nao-conformidades` | Visão de rede sobre divergência e tratativa; filtros em gaveta. |
| **Indicadores** | `/dashboard/*`, `/indicadores/*` | `/dashboard`, `/indicadores/*` | Painel com KPIs fixos e abas Visão geral, Financeiro, Causas e Rede; rankings, evolução de loja, histórico de conformidade por loja. |
| **Agenda de Auditorias** | `/agenda`, `/agenda/resumo`, `/agenda/opcoes` | `/agenda` | Calendário mês/semana/dia + KPIs; permissão `agenda.visualizar` (o AUDITOR não tem). |
| **Meu Desempenho / Equipes** | `/desempenho/*` (`services/desempenho/`) | `/meu-desempenho`, `/desempenho/equipe`, `/desempenho/organizacao` | Jornada do auditor, metas, feedback; hierarquia Diretoria → Gestor → Equipe → Auditor. |
| **Notificações** | `services/notificacao/`, `/notificacoes/*`, `/push/*`, `jobs/notificacaoPoller.js` | sino, `/notificacoes`, `/preferencias-notificacoes`, `/notificacoes/regras` | Catálogo de eventos, regras de envio, preferências por canal; e-mail, WhatsApp (Evolution API), push web. Ver `docs/notificacoes/`. |
| **Minhas auditorias** | `GET /auditorias/minhas` | `/minhas-auditorias` | Home do Auditor: as auditorias abertas dele e o botão de contar. |
| **Contagem por setores** | `/auditorias/:id/areas/*`, `/auditorias/:id/setores*`, `services/auditoria/setoresService.js` | `/auditorias/:id/setores/*` | Três regras convivem, por auditoria: áreas antigas, `setores_atribuidos` (RN-46) e `setores_livres` (RN-47/48, as auditorias novas), em que a equipe cria o setor ao bipar, com coluna e linha opcional. Código novo desse fluxo se prende a `ehSetorLivre`. Inclui pausa pessoal (`/contagem/minha-pausa`). |
| **Recontagem** | `recontagemService`, `recontagemListaService`; `PUT /auditorias/:id/itens/:produtoId/quantidade` | `/auditorias/:id/recontagem`, `/auditorias/:id/divergencias` | Por nova rodada nas auditorias antigas (RN-17 a RN-20); por edição da quantidade nas de setores livres (RN-49, tabela `auditoria_ajustes_quantidade`). |
| **Mapeamento da auditoria** | `GET /auditorias/:id/mapeamento` e `.xlsx`, `services/relatorios/mapeamentoService.js` | `/auditorias/:id/mapeamento` | Por SKU: saldo importado, bipado, divergência e quem bipou em que setor; o botão Exportar baixa a planilha de gerenciamento (RN-49). |
| **Contagem visual por IA** | `/auditorias/:id/contagem/foto/*`, `VisualCountingService` | `/auditorias/:id/contagem/foto/*` | Ver `docs/10-contagem-visual-ia.md`. |
| **Produto sem cadastro** | `POST /auditorias/:id/contagem/scans/:clientUuid/foto` e `/nota` | `pages/contagem/PendenciasPage.js` | Foto, observação e sugestão são **opcionais** desde 12/11/2026 (RN-10): a tela de contagem não as pede mais e a bipagem não trava; a leitura vai para a fila do gestor. Os endpoints seguem aceitando foto/nota (fila offline `fotoQueue.js` ainda esvazia o que já estava no aparelho). A sugestão fica em `auditoria_leitura_notas` e só vale quando o gestor confirma o vínculo. |
| **Prefixo de EAN por loja (só resolve o bip)** | `utils/prefixosEan.js`, `resolvedorCodigo.js` | `utils/prefixosEan.js` (espelho) | O bip de um EAN-13 com o prefixo da loja resolve a SKU embutida nele; o mesmo prefixo gera o EAN de cada SKU com dígito calculado. Na importação, o código de 14 dígitos com zero à esquerda e dígito verificador correto vira SKU e código de barras de 13, sem depender de prefixo (`utils/codigoBarras.js`). |
| **Cadastros e importações** | `services/cadastro/`, `services/usuario/importacao/` | Lojas, Regionais, Marcas, Produtos (catálogo único), Usuários | Importação em massa de lojas (planilhas comercial e de PDVs), SKUs por loja e usuários, com modelo para baixar e relatório de erros. |
| **Integração ERP** | `services/erp/`, `jobs/erpPoller.js` | — | Saldo e movimentações; driver `mock` por padrão. |
| **Leituras recusadas (offline)** | `services/contagem/leituraRecusadaService.js`, `/auditorias/:id/contagem/leituras-recusadas*` | selo no aparelho; cartão em `/auditorias/:id` | Leitura que o servidor recusa em definitivo (setor apagado, contagem fechada) sobe como pendência; o gestor vincula a um setor ou descarta com motivo, e ela bloqueia finalizar a contagem e a auditoria (RN-70). |
| **Sessão e login** | `services/auth/sessaoService.js`, `sessaoCache.js` | — | O access token é revalidado a cada requisição (desativar usuário, mudar vínculo ou encerrar sessão o derruba em até `SESSAO_REVALIDACAO_TTL_SEGUNDOS`); senha provisória só deixa `/auth/me`, trocar senha e logout; atraso progressivo e bloqueio de login por e-mail somando os IPs. |
| **Trilha de auditoria** | `/logs` | `/logs` ("Auditoria do Sistema") | Só leitura sobre `audit_logs`. |

Telas em `frontend/src/pages/mockups/` (rotas `/mockups/*`) são protótipos de validação visual com
dados fictícios, não funcionalidade entregue. `/mockups/fluxo` e `/mockups/fluxo/:tela` abrem sem
login, de propósito.

**Removidos:** o módulo Planos de Ação (a Central não devolve mais `planos_acao`, e há teste para
isso) e o prazo da tratativa (RN-39, revogada em out/2026).
