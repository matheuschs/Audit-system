# 09 — Plano de Desenvolvimento por Fases

Cada fase termina em algo **demonstrável e testável**. Nenhuma fase entrega "metade de um fluxo".
A ordem prioriza chegar rápido ao caminho crítico da operação (contar e apurar), deixando
dashboards e relatórios para depois — porque uma auditoria pode ser feita sem dashboard, mas
nenhum dashboard existe sem auditoria.

---

## Fase 0 — Fundação · ~2 dias ✅ implementada

- Instalar Node.js 22 LTS e Docker Desktop (WSL2) — **bloqueante hoje** (R-17)
- `git init`, estrutura de pastas, `.gitignore`, `.editorconfig`, ESLint
- `docker-compose.yml`: postgres + backend + frontend
- `.env.example` e `config/env.js` com validação zod
- Pool de conexões, `withTransaction`, logger pino, error handler, `/health`
- `node-pg-migrate` configurado, rodando no boot do container

**Entrega:** `docker compose up` sobe tudo; `/health/ready` responde `200`.

---

## Fase 1 — Identidade e acesso · ~4 dias ✅ implementada

- Migrations: `usuarios`, `perfis`, `permissoes`, `perfis_permissoes`, `usuarios_perfis`, `refresh_tokens`, `audit_logs`
- Seeds: 5 perfis, catálogo de permissões, admin inicial
- Login, refresh rotativo, logout, troca de senha, bloqueio por tentativas
- Middlewares `authenticate`, `authorize`, `scopeGuard`, `auditLog`
- Frontend: shell da aplicação, router com guards, `/login`, store, `http.js` com refresh automático
- CRUD de usuários e vínculo perfil+escopo

**Entrega:** login funcional com controle de permissão por perfil e escopo.
**Testes:** rotação de refresh token, detecção de reuso, negação por escopo.

---

## Fase 2 — Cadastros e importação · ~6 dias ✅ implementada

- Migrations: `regionais`, `marcas`, `lojas`, `produtos`, `produtos_codigos_barras`, `configuracoes`, `criticidade_faixas`, `motivos_divergencia`
- CRUD de lojas, produtos, códigos de barras, regionais, marcas
- `ConfigService` com resolução hierárquica e cache
- Migrations de `auditorias`, `auditoria_areas`, `auditoria_participantes`, `auditoria_status_historico`
- `statusMachine.js` completo + guards
- Criação de auditoria, equipe, áreas
- Parsers CSV/XLSX em stream, normalizador numérico (RN-02)
- **Tela de mapeamento de colunas** com pré-visualização (seção 7)
- Validação em duas fases + relatório de erros (RN-03)
- Geração e congelamento de snapshot (RN-05/06)

**Entrega:** criar auditoria, importar planilha real da empresa, ver snapshot congelado.
**Testes:** RN-01 a RN-06; importação de arquivo com erros propositais.

---

## Fase 3 — Contagem cega + offline · ~8 dias — **fase mais crítica** ✅ implementada

- Migrations: `auditoria_contagens`, `auditoria_contagem_itens`, `auditoria_scans`
- `scanService` com bulk insert idempotente e upsert atômico de agregados
- `resolvedorCodigo` (RN-10), tratamento de produto não encontrado e inesperado (RN-11)
- Estorno de leitura (RN-13)
- Serializer cego + `blindCountGuard` (RN-07)
- Endpoint de catálogo com ETag para cache offline
- **Frontend:** IndexedDB, `scanQueue`, `syncEngine`, `catalogoCache`
- **Tela de contagem mobile:** campo sempre focado, último item, contador, progresso, status de sync, pausar, finalizar
- Multi-auditor e seleção de área (RN-12)
- Finalização com validação de pendências (RN-14)

**Entrega:** três dispositivos bipando simultaneamente, um deles em modo avião, sem perda nem duplicidade.
**Testes:** RN-07 (segurança), RN-09 (reenvio de lote 3×), concorrência de upsert, ciclo offline→online.

**O que ficou fora, de propósito:** o cálculo de divergências. `POST /finalizar-contagem`
fecha a contagem, leva a auditoria a `CONTAGEM_FINALIZADA` e devolve
`calculo_de_divergencias: "PENDENTE_FASE_4"` — dito em voz alta para ninguém
confundir "contagem encerrada" com "auditoria pronta".

**Decisões desta fase que valem registro:**

- **Imutabilidade com desfecho.** `auditoria_scans` recusa `DELETE` e recusa
  alteração das colunas factuais por trigger. O que muda é só o desfecho da
  leitura (pendência resolvida, leitura estornada). É o que permite ter fila de
  pendências sem abrir mão do valor probatório.
- **Agregado na mesma instrução do scan.** Gravar a leitura e somar o agregado
  acontecem num único comando SQL, com o `GROUP BY` antes do upsert. Não existe
  janela em que a leitura está gravada e a soma não — e é nessa janela que a rede
  cai.
- **`FOR SHARE` na contagem durante o lote, `FOR UPDATE` no encerramento.** Três
  auditores gravam em paralelo sem se serializar; quem encerra espera os lotes em
  voo terminarem.
- **O saldo some da tela da auditoria durante a contagem** para quem não tem
  `auditoria.importar`. O AUDITOR tem `auditoria.listar` e enxergaria a quantidade
  teórica total e o valor do estoque da loja — não é o gabarito item a item que a
  RN-07 proíbe, mas orienta uma contagem que deveria ser cega.

---

## Fase 4 — Cálculo, divergências e recontagem · ~6 dias ✅ implementada

- Migrations: `auditoria_itens_resultado`, `auditoria_movimentacoes`, view de divergências
- `services/calculo/*` — funções puras (RN-15, 16, 20, 21, 22, 23, 24, 25)
- `resultadoService`: uma query `FULL OUTER JOIN` para 50 mil SKUs, transacional, com advisory lock
- Classificação automática e criticidade a partir dos parâmetros congelados
- Geração de recontagem (RN-17), resultado da recontagem (RN-18), 3ª contagem (RN-19/20)
- Tela de divergências: filtros, ordenação por impacto, comparativo entre contagens
- Dashboard da auditoria (seção 34)

**Entrega:** auditoria completa da contagem à divergência confirmada, com números conferidos manualmente.
**Testes:** a bateria mais densa do projeto — cada classificação, cada caminho de recontagem,
acuracidade de SKU e financeira, líquida vs absoluta, tolerância, item inesperado sem custo.

**Decisões desta fase que valem registro:**

- **Aritmética decimal exata em JavaScript** (`utils/decimal.js`, sobre BigInt). A apuração
  decide comparando quantidades — "a 2ª contagem bate com a 1ª?" —, e `Number('12.0001')`
  não é 12,0001. A partir de 16 dígitos significativos duas quantidades diferentes caem no
  mesmo double, e a comparação passaria a mentir sem avisar. Num sistema em que essa
  igualdade define se a divergência é confirmada, "quase sempre certo" não serve.
- **SQL faz a agregação, JavaScript decide.** Uma consulta com `FULL OUTER JOIN` monta a base
  (o produto pode estar no saldo e não ter sido contado, ou o contrário — os dois lados são
  achados); as regras RN-16 a RN-22 rodam em funções puras, testáveis sem banco.
- **A criticidade é gravada desnormalizada na linha do resultado**, não como FK. Uma FK
  deixaria alguém renomear a faixa "Alta" em janeiro e mudar o que o relatório de agosto diz.
- **Escopo da contagem = existir linha no agregado**, tanto na contagem total quanto na
  recontagem parcial. `quantidade_contagem_N` nula significa "fora do escopo", nunca "contado
  zero" — tratar as duas coisas como a mesma transformaria um item conforme, que não volta
  para a 2ª rodada, em não localizado do nada.
- **Encerrar a contagem apura e encaminha no mesmo COMMIT.** Havendo divergência e recontagem
  automática, a próxima contagem já nasce aberta; não havendo divergência, segue para análise;
  havendo divergência com a recontagem automática desligada, **para** e espera o gestor — ali
  existe uma escolha real, e ela não é do código.

---

## Fase 5 — Tratativa, aprovação e encerramento · ~5 dias ✅ implementada

- Migrations: `auditoria_justificativas`, `auditoria_evidencias`, `auditoria_aprovacoes`, `auditoria_reaberturas`, `auditoria_indicadores`
- Justificativas com motivo, observação e obrigatoriedade por criticidade (RN-27)
- Upload de evidências com SHA-256 e stream autenticado (RN-28)
- Fluxo de aprovação parametrizável, devolução com parecer
- Checklist de encerramento com **todas** as pendências (RN-30)
- Encerramento transacional + materialização de indicadores (RN-31)
- Triggers de imutabilidade (RN-32) e fluxo de reabertura (RN-33)
- Lançamento manual de movimentações (RN-15) — entregue na Fase 4

**Entrega:** ciclo completo de auditoria, do rascunho ao encerramento, com trilha auditável.
**Testes:** RN-30 (cada pendência bloqueia), RN-31 (rollback), RN-32 (trigger rejeita alteração),
RN-33 (reabertura preserva o resultado anterior).

**O que ficou fora, por ora:** a compressão de imagem no cliente antes do upload de evidência
(o backend já valida tipo e tamanho — a compressão é só para poupar banda no upload, então pode
entrar depois sem mudar contrato). A tela de tratativa (justificativa + evidência) vive dentro
do modal de detalhe de item da tela de divergências; aprovação, checklist e reabertura têm
página própria (`/auditorias/:id/encerramento`).

**Decisões desta fase que valem registro:**

- **Resolução de pendências de leitura passou de "por contagem" para "por auditoria".**
  RN-30 exige que não sobre nenhuma pendência de leitura para encerrar — mas uma pendência
  criada numa contagem que já fechou (`bloquear_finalizacao_com_pendencias=false`) ficava
  travada para sempre, porque resolver dependia de uma contagem *ativa*. Corrigido
  ampliando o escopo de resolução para a auditoria inteira, com o agrupamento por
  `contagem_id` extraído da própria linha do scan, não de um parâmetro fixo.
- **O trigger de imutabilidade das aprovações só bloqueia `UPDATE`, nunca `DELETE`.**
  `aprovacaoRepo.reiniciar()` precisa apagar a cadeia de decisões quando a auditoria é
  devolvida ou reaberta — decisão redigida errado não é "histórico imutável", é estado
  atual que pode ser refeito. Quem preserva o histórico de verdade é `audit_logs`
  (append-only, esse sim sem `DELETE`).
- **`auditoria_evidencias` carrega `auditoria_id` desnormalizado em toda linha**, mesmo
  quando o escopo é ITEM ou JUSTIFICATIVA. Existe só para a checagem "este item tem
  evidência?" da RN-28 não depender de join até `auditoria_itens_resultado` a cada leitura.
- **`indicadores()` bifurca por status.** Enquanto a auditoria está em andamento, os
  indicadores são calculados ao vivo; depois de `FINALIZADA`, vêm do instantâneo
  materializado em `auditoria_indicadores` — é a RN-31 "congela resultado" aplicada à
  própria leitura dos números, não só à escrita.

---

## Fase 6 — Indicadores, dashboards e relatórios · ~6 dias ✅ implementada

- `mv_divergencias_confirmadas` + atualização no encerramento (sem job periódico — ver nota)
- Dashboard executivo (seção 33) com filtros por regional/marca/UF/período
- Ranking de lojas (31) e de produtos (30)
- Evolução de acuracidade por loja (32) com linha de tendência
- Gráficos SVG próprios: linha, barra, rosca, sparkline
- Relatório final estruturado (seção 39) + export XLSX/CSV
- **Validação de escala:** ~1.010 auditorias finalizadas, ~46.000 itens de resultado,
  ~11.000 divergências confirmadas, `EXPLAIN ANALYZE` nas 6 queries novas — todas abaixo de 30ms

**Entrega:** gestão enxerga a operação inteira; relatório final exportável.

**O que mudou em relação ao esboço original:**

- **A view chama `mv_divergencias_confirmadas`, não `mv_produto_reincidencia`.** Uma view
  só de reincidência não serviria ao ranking de produtos por perda/falta/sobra, que também
  precisa de divergência item a item entre auditorias. A view guarda uma linha por item com
  divergência confirmada (FALTA/SOBRA/NAO_LOCALIZADO) de auditoria FINALIZADA — reincidência
  é uma consulta específica sobre ela (RN-26: `COUNT(DISTINCT auditoria_id) >= N` por
  produto+loja numa janela de meses), não uma tabela própria.
- **Sem job periódico.** Não havia nenhuma infraestrutura de cron no projeto até aqui, e criar
  uma só para isto seria desproporcional nesta fase (Fase 7 é "endurecimento e produção" —
  se um agendador de verdade fizer falta, é onde entra). A view é atualizada
  (`REFRESH MATERIALIZED VIEW CONCURRENTLY`, exige o índice único para não travar leitura)
  automaticamente ao final de todo encerramento de auditoria — fora da transação do
  encerramento, best-effort, uma falha aqui nunca derruba o encerramento em si — e por um
  endpoint manual (`POST /indicadores/atualizar-reincidencia`, só ADMIN) para forçar antes
  disso.
- **`GET /dashboard/auditoria/:id` (seção 34) não foi implementado.** O conteúdo que ele
  prometia — cabeçalho, progresso, indicadores de uma auditoria — já existe espalhado em
  `GET /auditorias/:id` e `GET /auditorias/:id/indicadores` desde as Fases 2 e 4. Duplicar
  como um endpoint novo não agregava nada; o dashboard *executivo* (rede inteira) é que
  faltava, e é o que esta fase entrega.
- **Exportação em PDF não entrou.** É item da Fase 8 (seção 39 menciona identidade visual),
  fora de escopo aqui — só XLSX (via `exceljs`, já vinha instalado) e CSV (com BOM UTF-8,
  porque a audiência real de um CSV exportado é o Excel do Windows de alguém, e sem o BOM
  ele lê acento errado).
- **"Teste de carga" virou validação de escala via SQL em massa, não uma ferramenta de load
  testing de verdade.** Não havia `k6`/`autocannon` no projeto, e gerar 200 mil scans batendo
  no `scanService` de verdade levaria a maior parte do tempo estressando um caminho (a
  contagem) que a Fase 3 já cobre a fundo — o que esta fase precisava validar era o plano de
  execução das consultas agregadas NOVAS, que dependem do número de linhas em
  `auditoria_itens_resultado`/`auditoria_indicadores`/`mv_divergencias_confirmadas`, não do
  volume de scans individuais. A massa foi gerada direto por SQL (fora dos services, ~5s para
  ~1.000 auditorias/~46.000 itens) e descartada depois — não faz parte da massa de
  demonstração.

**Decisões desta fase que valem registro:**

- **Ranking de produtos com quatro lentes deliberadamente diferentes.** `perda`/`sobra` somam
  valor absoluto em R$ (dinheiro perdido/sobrando); `falta` conta **ocorrências**, não valor —
  acha o produto que falha sempre mesmo com custo unitário baixo, que a lente de dinheiro
  esconderia; `reincidencia` conta em quantas lojas *diferentes* o produto cruzou o limiar da
  RN-26. Nenhuma das quatro é redundante com as outras três.
- **Ranking de lojas não precisou de view própria.** Ao contrário do ranking de produtos
  (que precisa de granularidade por item, potencialmente muitas linhas), uma linha por
  auditoria finalizada em `auditoria_indicadores` já é pouco — a Fase 5 materializou
  exatamente o que este ranking soma/agrega, uma consulta direta basta.
- **RN-35 (escopo de visibilidade) é a mesma função em todo lugar.**
  `permissaoService.filtroEscopoSql` — já usada por `auditoriaRepo.listar` desde a Fase 2 —
  virou o filtro de todo dashboard/ranking/export novo. A única armadilha: qual coluna passar
  depende de qual tabela a query tem na FROM — `a.loja_id`/`l.regional_id` quando o caminho é
  `auditoria_indicadores → auditorias → lojas`, mas `loja_id`/`regional_id` sem prefixo (ou
  `m.loja_id`/`m.regional_id`, se a query também junta outras tabelas com colunas de mesmo
  nome) quando a origem é `mv_divergencias_confirmadas`, que já guarda essas colunas
  desnormalizadas direto na linha.

---

## Fase 7 — Endurecimento e produção · ~5 dias 🔶 em andamento

- Cobertura de testes ≥80% em `services/calculo` e `statusMachine` ✅
- Revisão completa de índices e planos de execução ✅
- Rate limiting, headers de segurança (helmet), CORS restrito ✅
- Revisão de segurança (escopo por loja em produtos, SSRF no push, CSP, limites de upload e de
  linhas, proteção contra zip bomb) ✅ — out/2026, ver `docs/security/`
- Backup automatizado do PostgreSQL + procedimento de restore **testado parcialmente** ⚠️
- Nginx com compressão e cache de estáticos ✅; TLS terminando no proxy de borda `stocklens_proxy` ✅
- README completo, manual do auditor (1 página), manual do gestor ✅
- Piloto assistido em uma loja real — **fora do alcance deste time de desenvolvimento**

**Entrega:** sistema em produção com uma loja piloto.

**O que essa fase é, e o que ela não é.** As seis fases anteriores construíram
funcionalidade nova a cada uma; esta não constrói nada de negócio — audita,
testa e prepara o que já existe para rodar fora de uma máquina de
desenvolvimento. Por isso a maioria dos itens é revisão/documentação, não
código de aplicação, e o último item (piloto numa loja real) é literalmente
uma atividade operacional da empresa, não algo que caiba entregar
como código — fica registrado aqui como o que falta, não como algo pendente
de implementação.

**O que foi feito, por item:**

- **Cobertura de testes.** `npm run test:coverage` (Node
  `--experimental-test-coverage`, escopado a `services/calculo/**` e
  `statusMachine.js`) mede a suíte **inteira** (unit + integração) — rodar só
  `test:unit` sub-representa a cobertura real, porque boa parte de
  `resultadoService.js` e `statusMachine.js` só é exercitada através do fluxo
  HTTP completo dos testes de integração, não em isolamento. Todo arquivo do
  escopo está ≥80% em linhas (a maioria acima de 95%); os trechos abaixo de
  80% em branch são quase todos guardas defensivas que a própria máquina de
  estados torna inalcançáveis pela API (ex.: "auditoria sem parâmetros
  congelados", que a Fase 2 já impede de existir).
  A revisão de cobertura **encontrou e corrigiu um bug real**: `RN-20`
  (validação manual de item sem consenso) e sua rota nunca tinham teste
  nenhum. Escrevê-lo revelou que `resultadoService.validarItem` devolvia o
  item com `requer_validacao_manual` desatualizado — o `UPDATE` confirmava
  certo, mas a releitura final rodava numa conexão *fora* da transação
  (`resultadoRepo.obterItem` sem `{client}`), então lia o valor de antes do
  `COMMIT`. Corrigido passando `{client}` adiante; a resposta agora reflete o
  que a própria chamada acabou de gravar. Ver `backend/test/integration/validacaoManual.test.js`.
- **Índices.** Auditoria sistemática de toda FK sem índice cobrindo o prefixo
  (consulta contra `pg_constraint`/`pg_index`), descartando colunas de
  proveniência (quem criou/alterou — nunca é filtro de consulta real) e
  casos em que a coluna é sempre cofiltrada com outra que já lidera um índice
  composto existente. Conclusão: **nenhum índice novo foi necessário** — cada
  fase já indexou para o próprio padrão de consulta ao ser construída (ver os
  comentários de cada `CREATE INDEX` nas migrations). A Fase 6 já tinha
  validado os planos de execução das consultas agregadas novas contra dados
  em escala (~1.010 auditorias, ~46 mil itens) — ver a mesma fase em
  `docs/09-plano-de-fases.md`.
- **Rate limiting / segurança.** Já estava majoritariamente pronto desde
  fases anteriores (`helmet()`, CORS restrito por `CORS_ORIGINS`, 4
  limitadores). O que faltava: `limiteExport` estava definido e nunca
  amarrado a rota nenhuma — agora protege as duas rotas de exportação da
  Fase 6 (`/relatorios/.../export`).
- **Backup e restore.** `db/backup.mjs` (`pg_dump -Fc`, retenção
  configurável) rodou de verdade contra o banco de desenvolvimento e produziu
  um arquivo válido. `db/restore.mjs` (`pg_restore`) tem duas travas
  deliberadas contra sobrescrever o banco errado sem querer. A restauração
  em si — criar um banco novo e popular — **não foi exercitada de ponta a
  ponta**: a role de runtime da aplicação não tem `CREATEDB` de propósito
  (menor privilégio), e testar de verdade exige uma credencial de DBA que
  esta máquina de desenvolvimento não tinha à mão. Ver R-18 em
  `docs/07-riscos-tecnicos.md` — inclui o que falta para fechar o ciclo antes
  de confiar nisto em produção.
- **Nginx/TLS.** `frontend/nginx.conf` (dev, HTTP simples) ficou intocado de
  propósito — colocar exigência de certificado nele quebraria
  `docker compose up` para qualquer um só testando localmente.
  `frontend/nginx.prod.conf` + `docker-compose.prod.yml` são um overlay
  novo (`-f docker-compose.yml -f docker-compose.prod.yml`) com TLS 1.2+,
  HSTS, redirecionamento HTTP→HTTPS e um serviço `certbot` renovando sozinho.
  Como o Docker deste projeto nunca foi construído nesta máquina (ver
  README), o overlay não foi testado rodando de verdade — só revisado.
  **Atualização (19/10/2026):** a produção passou a ficar atrás do proxy de
  borda `stocklens_proxy`, que termina o TLS. `docker-compose.prod.yml` agora põe o
  frontend na rede externa `stocklens_proxy` e na `rede-inventario`; Postgres e
  backend ficam só na `rede-inventario`, sem portas publicadas; o serviço
  `certbot` e os volumes de certificado saíram. O backend lê
  `TRUST_PROXY_HOPS` (padrão 1, produção 2) para o rate limit por IP enxergar
  o cliente real, não o proxy.
- **Revisão de segurança (19/10/2026).** Produtos respeitam o escopo da loja
  em todas as operações (BOLA); o endpoint de push só aceita serviços de
  navegador (SSRF); CSP e cabeçalhos de segurança no frontend; portas de
  banco/API só em 127.0.0.1; limites de taxa para login por IP, refresh,
  análise de foto e uploads; upload confere a assinatura real do arquivo;
  importações limitadas a 200 mil linhas, com o `.xlsx` inspecionado pelo
  diretório central do zip; bcrypt 6. Detalhes em `docs/security/`.
- **Documentação.** README atualizado (fases concluídas, contagem de
  migrations, os itens novos desta fase). `docs/manual-auditor.md` (uma
  página) e `docs/manual-gestor.md` novos.

---

## Fase 8+ — Evolução

Backlog aberto, sem ordem obrigatória nem prazo fechado — ao contrário das Fases 0–7, os itens
aqui não formam um caminho crítico único. Cada um entra quando alguém pede, não por sequência.

| Item | Origem | Situação |
|---|---|---|
| Score de risco do produto operacional | Seção 29 | ✅ implementado |
| Relatório em PDF com identidade visual | Seção 39 | ✅ implementado |
| Leitura por câmera do celular | Seção 12 / R-16 | ✅ implementado |
| Integração ERP: saldo por API + movimentações em tempo real | Seções 7 e 38 | ✅ implementado (camada genérica; sem ERP real definido) |
| Auditoria cíclica/rotativa por categoria | Q2 | ✅ implementado |
| Notificações (e-mail + push) de auditoria pendente | — | ✅ implementado (dois canais independentes) |
| App nativo para coletores Zebra/Honeywell | — | ✅ implementado (via PWA — ver nota) |
| Redis para cache de dashboards | Seção 52 | ✅ implementado (driver `memory` testado; `redis` escrito, não validado) |
| Identidade visual oficial da empresa | — | ✅ implementado (redesenho pelo Brand Kit em 16/10/2026) |
| Telas de Usuários e Configurações (frontend) | — | ✅ implementado (fechava um 404 desde as Fases 1/2) |
| Auditoria do Sistema (trilha consultável, `/logs`) | Seções 10/15/17 | ✅ implementado — só ADMIN |
| Histórico de Conformidade da loja (evolução por ano) | Seção 32 | ✅ implementado |
| Desempenho do auditor (Meu Desempenho, Equipes, metas e feedback) | RN-37 | ✅ implementado |
| Central de Auditoria (cockpit) + fila "Alertas" | RN-38/39 | ✅ implementado — "Prioridades de hoje" renomeada para "Alertas" em 22/10/2026 |
| Motor de notificações (inbox, regras, preferências, e-mail/push/WhatsApp) | — | ✅ implementado |
| Agenda de Auditorias | RN-42 | ✅ implementado |
| Tela de tratativa e encerramento completa (T27–T35) | — | ✅ implementado |
| Contagem por setores para o Auditor (S01–S07) | — | ✅ implementado |
| Importação em massa de usuários | — | ✅ implementado (ver `docs/usuarios-importacao.md`) |
| Importação em massa de lojas (criação e atualização, planilhas comercial e de PDVs) | — | ✅ implementado (ver `docs/lojas-importacao.md`) |
| Contagem visual por IA (câmera + OpenAI Vision) | — | ✅ implementado — desligada por padrão (`VISUAL_COUNT_ENABLED`), ver `docs/10-contagem-visual-ia.md` |
| Planilha padrão, catálogo por loja e foto obrigatória de produto sem SKU | — | ✅ implementado (15/10/2026) |
| Catálogo único de produtos (aba Produtos sem loja, fusão dos repetidos, apagar só ADMIN, aparelho offline só com o saldo) — migration 52 | — | ✅ implementado (16/11/2026); testes editados e ainda não executados |
| Planos de Ação | — | ❌ removido (15/10/2026) |
| Telas de Regionais e Marcas; perfil Gestor Regional | — | ✅ implementado (21/10/2026) |
| Prefixo de código de barras por loja (EAN com a SKU embutida) | RN-10 | ✅ implementado (20–23/10/2026) |
| Central executiva (redesenho da `/central`) | — | ✅ implementado (29/10/2026, `7678104`) |
| Setores atribuídos e setores livres | RN-46/47/48 | ✅ implementado (30/10 e 03–04/11/2026) |
| Recontagem por edição e mapeamento | RN-49 | ✅ implementado (04/11/2026) |
| "Minhas auditorias" e pausa pessoal do auditor | — | ✅ implementado (30/10/2026) |
| Encerramento com avaliação de justificativas em lote | — | ✅ implementado (30/10/2026) |
| Cancelamento até a aprovação | RN-34 | ✅ implementado (30/10/2026) |
| Redesenho da tela Indicadores (KPIs fixos e abas) | — | ✅ implementado (30/10/2026) |
| Limite configurável da contagem visual por foto | — | ✅ implementado (03/11/2026) |
| EAN de 14 dígitos na coluna do código | RN-10 | ✅ implementado (04/11/2026) |
| Finalizar com leituras pendentes em setores livres; foto, observação ou sugestão para código sem cadastro | RN-10/14 | ✅ implementado (04/11/2026, `b813caa`) |

### Telas de Usuários e Configurações — o que foi feito

Não era um item do backlog — era uma lacuna que já existia desde as Fases 1 e 2, só descoberta
agora: o menu (`AppShell.js`) sempre teve os itens "Usuários" e "Configurações", e a API dos
dois (`/usuarios`, `/configuracoes`) sempre existiu completa, mas **nenhuma das duas páginas de
frontend chegou a ser construída** — clicar em qualquer um dos dois links caía direto no 404 do
roteador. `docs/06-estrutura-de-pastas.md` já listava `pages/usuarios/` e `pages/configuracoes/`
desde o planejamento original; era documentação otimista de algo que nunca saiu do papel.

- **`UsuariosPage.js`**: listar/buscar/filtrar, criar e editar usuário, e gerenciar vínculos de
  perfil × escopo (RN-35) — atribuir um perfil só à rede inteira, a uma regional ou a uma loja
  específica, remover vínculo, resetar senha. Segue o mesmo padrão de `ProdutosPage.js` para a
  parte de "lista de subitem removível + mini-formulário de adicionar" (códigos de barra ↔
  vínculos de perfil).
- **Senha provisória só aparece uma vez, de propósito** (é o que a API devolve): ao criar um
  usuário sem senha explícita, ou ao resetar a senha de alguém, a senha gerada aparece num modal
  dedicado com aviso claro — não fica em lugar nenhum recuperável depois disso, nem no frontend
  nem no banco (só o hash).
- **`ConfiguracoesPage.js`**: seletor de escopo (rede inteira / regional / loja) e, abaixo, o
  catálogo INTEIRO de parâmetros do sistema — não só os que já têm override na escopo escolhido.
  A API (`GET /configuracoes?escopo_tipo=X`) só devolve linhas que EXISTEM naquele escopo
  exato (sem herança resolvida); a tela busca o catálogo GLOBAL (que sempre tem todos os
  parâmetros, seedados) e funde com os overrides do escopo atual, marcando cada linha como
  "Definido aqui" ou "Herdado do global". Edição usa um widget por `tipo_dado`
  (boolean/number/string/json), com o `valor` explicitamente convertido para o tipo certo antes
  de enviar — sem essa conversão, `Number` teria virado `string` no banco silenciosamente (a
  validação do backend aceita qualquer um dos dois no mesmo campo).
- **Achado e corrigido durante o teste visual, não antes**: a coluna "Perfis" da listagem de
  usuários resolve nome de perfil/regional/loja no cliente (a API de listagem não embute esses
  nomes, só os ids) — a primeira versão renderizava a tabela antes das listas de apoio
  carregarem e nunca recarregava depois, deixando "loja #1123" preso na tela até a próxima ação
  do usuário. Corrigido chamando `recarregar()` da tabela quando as listas de apoio terminam de
  carregar. Só apareceu numa captura de tela real via Playwright — não é o tipo de bug que uma
  leitura de código pega.

### Identidade visual oficial da empresa — o que foi feito

Item fora do backlog original — o usuário trouxe `docs/design-system.md` (manual de marca com logo
SVG, paleta e tipografia oficiais) e pediu para aplicar. Até aqui o frontend usava uma paleta
azul **inventada** (`#0B2545`) e um monograma em texto no lugar do logo — nunca foi a
identidade real da empresa, só um placeholder funcional das Fases 0–7.

- **`docs/design-system.md` também virou skill de projeto** (`.claude/skills/design-system/SKILL.md`)
  — a própria frontmatter do arquivo já era formato de skill (`name`/`description`), então
  copiar para lá é o que faz ela carregar sozinha em qualquer trabalho de frontend futuro neste
  repositório, sem precisar redescobrir o arquivo.
- **Repaint por token, não reescrita de componente.** `frontend/src/styles/tokens.css` já seguia
  a disciplina "nenhum componente declara cor literal, tudo passa por variável" desde a Fase 0 —
  confirmado por auditoria (`grep` em todo `src/`, zero hex fora de tokens.css e meia dúzia de
  tons pastel situacionais na tela de contagem, mantidos). Isso tornou o rebrand uma troca de
  *valores* das variáveis existentes (`--primaria-900`, `--conforme`, `--falta`...), não uma reescrita
  de cada tela — todo o app cascateia a partir de um arquivo só. As classes `.sl-*` do kit não
  foram adotadas (são o formato de entrega do kit para projeto novo, não um mandato de renomear
  classes de um app já em produção); o que importa — cor, fonte, logo — está aplicado de verdade.
- **Onde o kit só define um degradê de 4-5 tons e o app precisa de mais passos** (`--primaria-300`,
  `--neutro-300`), o valor foi interpolado dentro da mesma família de cor, documentado no
  comentário do token — nunca inventado fora da paleta.
- **Logo de verdade, não CSS.** `frontend/src/components/ui/Logo.js` guarda o SVG oficial (path
  fiel ao manual, ~9kB) como `innerHTML` — precisa ir para o DOM assim porque usa
  `fill="currentColor"` e o `el()`/`createElement` do projeto não cria nó SVG namespaced.
  Substituiu o monograma em texto em `AppShell.js`, `LoginPage.js` e `TrocarSenhaPage.js`.
- **Ícones da PWA (Fase 8+ anterior) regenerados com o logo real**, não mais o "check" desenhado
  à mão daquela entrega — rasterizados com Chromium via Playwright (o mesmo SVG, renderizado numa
  página HTML e capturado por screenshot; mais simples que instalar `sharp`/ImageMagick só para
  isto) em vez do gerador de PNG cru que a entrega anterior escreveu. `manifest.webmanifest`
  ganhou as cores oficiais também.
- **`backend/src/services/relatorios/exportadores/pdf.js` também foi atualizado** — o comentário
  do arquivo já dizia "as cores vêm de tokens.css, não uma paleta inventada só para o PDF", então
  manter essa promessa verdadeira exigia atualizar as duas juntas. Cobertura de teste existente
  (`indicadores.test.js`, exportação em PDF) confirmou que nada quebrou.
- **Conferido visualmente, não só "não quebrou"**: subi o app nesta máquina e tirei captura de
  tela real (login, dashboard, listagem de auditorias) via Chromium/Playwright antes de considerar
  concluído — mesma disciplina já usada para validar a PWA e o push web nesta Fase 8+.

**Segunda rodada, a pedido explícito do usuário ("obedeça a skill... melhore ainda mais")** — a
primeira entrega acertou cor/fonte/logo mas deixou passar detalhes que o próprio manual especifica:

- **Laranja da marca estava declarado e nunca usado.** `--destaque`/`--fundo-suave` existiam em
  `tokens.css` desde a primeira rodada, mas nenhum elemento da tela os referenciava — confirmado
  por grep, zero ocorrências fora do próprio arquivo de tokens. Criada `.btn--destaque` (laranja)
  e aplicada só no botão de criar item novo no topo de cada tela de listagem (Nova auditoria,
  Novo usuário, Novo produto, Nova loja) — a única leitura de "ação principal" que não muda de
  tela pra tela. Confirmação/salvar dentro de modal continua azul (`.btn--primario`): só um botão
  laranja visível por vez em qualquer tela, o "usar com parcimônia" do manual.
- **Símbolo da topbar estava abaixo do tamanho mínimo do manual** (30px; o manual pede símbolo
  isolado ≥38px) — corrigido em `layout.css`.
- **Logo horizontal (símbolo + wordmark "exemplo") nunca tinha sido usado** — só o símbolo
  isolado. Adicionado como cabeçalho institucional da tela de login (o manual recomenda essa
  versão para "cabeçalhos/topbars"; a topbar compacta do dia a dia continua só com o símbolo, que
  já basta num espaço pequeno). **Achado só ao renderizar de verdade, não lendo o SVG**: o
  `viewBox` original do manual (`0 0 3620 1041`) é mais estreito que o texto "exemplo" nessa
  fonte/tamanho — media 3763 de largura por `getBBox()`, cortando a última letra. Corrigido
  alargando o `viewBox` para 3800 (só a moldura muda, símbolo e texto seguem exatamente como no
  manual).
- **Slogan oficial** ("Contagem de estoque com rastreabilidade de ponta a ponta.") nunca tinha aparecido em
  lugar nenhum — adicionado na tela de login, em creme sobre o azul-marinho, como no exemplo de
  página institucional do próprio manual.
- **Favicon agora segue a cor que o manual pede especificamente para esse caso** (laranja sobre
  transparente, "como no favicon original") — diferente dos ícones de PWA/tela inicial, que
  continuam com fundo azul sólido (precisam de contraste como ícone de app, o favicon não).
  Rasterizado com a mesma técnica dos ícones da PWA.
- Paleta de gráficos (`components/charts/*`) já herdava `var(--primaria-500)` como cor padrão desde
  antes do rebrand — conferido, não precisou de mudança nenhuma.

### Score de risco do produto — o que foi feito

Sem tabela nova: uma consulta sobre `mv_divergencias_confirmadas` (Fase 6), exposta como
`GET /indicadores/ranking-produtos?tipo=risco`, reaproveitando escopo (RN-35), filtros de
rede e a página de ranking de produtos que já existiam — nenhuma UI nova, só mais uma opção no
seletor "Critério" que já estava lá. `db/migrations/1700000012_score_risco.js` adiciona
`divergencia_quantidade` à view (recriada inteira — Postgres não tem
`CREATE OR REPLACE MATERIALIZED VIEW`).

A fórmula é a mesma do esboço original em `docs/02-modelo-de-dados.md` §2.11: soma ponderada de
quatro sinais (frequência, valor financeiro, quantidade divergente, recência), cada um
normalizado por percentil (`percent_rank()`, não min-max — um outlier não arrasta os demais
para zero) dentro do recorte da própria consulta. Os pesos (`score_risco.pesos`) já estavam
seedados desde o início do projeto, sem nada consumindo — ficaram prontos esperando esta peça.

Achado que vale registro, não é bug: `percent_rank()` empata quem empata, e como
`finalizada_em` é uma data por AUDITORIA (não por item), é comum vários produtos empatarem em
"última ocorrência" quando só divergiram na mesma auditoria — nesse caso a dimensão de
recência degenera para 0 em todo mundo do recorte. Descoberto testando com a massa de
demonstração (duas auditorias fechadas em sequência no mesmo segundo); desaparece sozinho com
histórico real espalhado ao longo de meses.

### Relatório em PDF com identidade visual — o que foi feito

`pdfkit`, não um headless browser: o projeto não tinha (e continua sem ter) `puppeteer`/
`playwright` como dependência, e adicionar um Chromium inteiro só para gerar PDF seria
desproporcional a um relatório de texto e tabelas. `pdfkit` é puro JS, sem binário nativo,
desenha texto/retângulo/linha com coordenadas explícitas — o preço é não ter tabela pronta:
`backend/src/services/relatorios/exportadores/pdf.js` tem um renderizador de tabela próprio
(`tabela()`), com largura de coluna fixa, texto truncado com reticências (sem quebra de linha
dinâmica — é o que mantém a altura de linha previsível e a paginação manual tratável) e
cabeçalho de coluna redesenhado a cada página nova.

A identidade visual usa as mesmas cores de `frontend/src/styles/tokens.css` — faixa azul-escuro
(`--primaria-900`) no topo de cada página com "StockLens" e o título do relatório, texto de
classificação colorido igual à tela de divergências (falta/sobra/conforme). Rodapé com
numeração de página (`Página X de Y`, via `bufferPages: true` do pdfkit — o total só se sabe
depois que todo o conteúdo foi desenhado) e data de geração.

`GET /relatorios/auditoria/:id/export?formato=pdf` cobre resumo, itens, justificativas e
aprovações — o mesmo conteúdo que o XLSX já cobria desde a Fase 6, uma seção por tabela em vez
de uma aba por tabela. `GET /relatorios/divergencias/export?formato=pdf` (exportação em rede)
ganhou o mesmo tratamento, mais simples: uma tabela só.

Confirmado por leitura direta dos bytes do PDF gerado (não só "não deu erro"): os streams de
conteúdo (`FlateDecode`) descomprimem para comandos `TJ` com texto em hex — `à`, `á`, `í`, `ç`,
o travessão `—` aparecem nos bytes esperados de `WinAnsiEncoding`, a fonte padrão do pdfkit já
cobre acentuação em português sem precisar embutir uma fonte TTF própria.

### Leitura por câmera do celular — o que foi feito

Terceiro modo de entrada na tela de contagem, ao lado do leitor físico (USB/Bluetooth, que já
existia desde a Fase 3) e do teclado manual — nenhum dos dois muda. Backend não teve nada a
fazer: `tipo_entrada` já aceitava `CAMERA` desde o desenho original do schema
(`backend/src/validators/contagem.schema.js`), sem uso até agora.

`frontend/src/components/contagem/LeitorCamera.js` é um visor em tela cheia. A primeira versão
usava só a `BarcodeDetector` API nativa e escondia o botão onde ela não existe — o que, na
prática, significava **nenhum iPhone** (todo navegador no iOS é WebKit e o Safari não implementa
a API). Ver a rodada seguinte, "Câmera no iPhone", logo abaixo.

Fica aberta entre leituras (como o leitor físico bipando em sequência), com cooldown de 1,5s por
código para não repetir a mesma leitura enquanto o código continua no quadro, e lanterna quando o
navegador expõe `track.getCapabilities().torch` — mitigação direta do "luz baixa de estoque" que
o R-16 citava como fonte de erro.

### Câmera no iPhone: o motor de decodificação próprio — o que foi feito

Pedido do usuário: leitura por câmera funcionando de verdade na contagem, com iPhone + Safari
entre os critérios de aceite. A análise mostrou que **quase tudo já existia** — schema
(`produtos_codigos_barras` com N códigos por produto, `VARCHAR(60)`, `fator_conversao`),
idempotência (`UNIQUE (contagem_id, client_uuid)`, RN-09), fila offline, trilha de auditoria,
RBAC, `tipo_entrada = 'CAMERA'`. Backend e banco **não precisaram de uma linha**: nenhuma
migration, nenhum endpoint novo. O que faltava era um único ponto, e era o que impedia metade dos
aparelhos de usar o recurso.

- **`frontend/src/components/contagem/decodificadorEan.js` (novo)** — decodificador de EAN-13,
  EAN-8, UPC-A e UPC-E, sem dependência nenhuma. Usa casamento por **largura de barra** (o
  algoritmo do ZXing), não por contagem de módulos: mede a proporção entre as barras de cada
  dígito em vez de assumir quantos pixels vale um módulo, que é o que faz a leitura sobreviver a
  etiqueta torta e a distância variável até a prateleira. Binarização com limiar por histograma
  **de cada linha** (prateleira na sombra continua legível) e varredura de 15 linhas a partir do
  centro, em ambos os sentidos — código de cabeça para baixo lê igual.
- **`LeitorCamera.js` agora tem dois motores**: `BarcodeDetector` onde existe (Android/Chrome,
  mais barata em bateria e com mais formatos), o motor próprio onde não existe. `suportado()`
  passou a exigir só `getUserMedia`, então o botão aparece no iPhone.
- **Por que não `zxing-wasm`**, como o R-16 cogitava: o frontend não tem bundler nem npm, e o
  WASM exigiria montar um pipeline de build inteiro para uma peça opcional. As quatro simbologias
  de varejo são de largura fixa e todas têm dígito verificador — cabem em ~400 linhas testáveis.
- **Falso positivo era o risco real, e foi medido.** A primeira versão conferia a guarda central
  mas não a final: 4 leituras inventadas em 3.000 quadros de ruído, todas UPC-E (o formato mais
  curto, e por isso o mais fácil de forjar por acidente). Com guarda final + zona de silêncio
  exigidas dos dois lados, **0 em 30.000**. Ler o produto errado é pior que não ler: o auditor
  percebe na hora que nada foi bipado, mas não percebe uma unidade somada no SKU vizinho.
- **`frontend/test/` (novo)** — 18 testes em `node --test` (`npm test` no `frontend/`). Os
  códigos de teste são gerados a partir das tabelas oficiais do GS1 escritas como desenho de
  bits, que é uma implementação independente do decodificador (que trabalha com largura): se os
  dois concordam, é porque os dois estão certos. Cobrem os 10 prefixos de paridade do EAN-13,
  zeros à esquerda preservados como string, os 5 ramos de expansão do UPC-E, módulo fracionário,
  luz fraca, código de cabeça para baixo e ruído.
- **"Digitar código" dentro do visor** — antes, quem não conseguia ler precisava fechar a câmera
  e descobrir sozinho o botão de teclado da tela de contagem. Agora sai direto para o campo, já
  com o teclado aberto.
- **Bipe curto na leitura**, além da vibração: `navigator.vibrate` não existe no iOS, justamente
  nos aparelhos que dependem do motor próprio — sem som, o auditor de costas para a tela não
  teria confirmação nenhuma.

**Dois achados de verdade, nenhum deles visível lendo código** (só rodando no navegador, mesma
lição do redesign visual):

1. **A tela de contagem estourava a largura no celular.** `.contagem` é item de um flex column
   (`#app`), e item de flex tem largura mínima automática igual ao conteúdo: o nome comprido da
   loja no cabeçalho esticava a tela inteira para **633 px num aparelho de 390 px**, e o botão da
   câmera ficava fora da área visível — literalmente inalcançável. Corrigido com `min-width: 0`
   em `.contagem` e nas faixas, mais o seletor de área descendo para a segunda linha do cabeçalho
   no celular (disputando a primeira, sobravam 9 px para o número da auditoria). Bug **anterior**
   a esta rodada, que só apareceu porque um teste tentou clicar no botão num viewport de 390 px.
2. **Nenhum código do seed de demonstração podia ser lido pela câmera.** `db/seeds/dev/demo.js`
   gerava `789` + sequencial: 12 dígitos rotulados como EAN13, sem dígito verificador (e o DUN-14
   saía com 13 dígitos). O leitor físico e a digitação nunca notaram, porque não conferem nada; a
   câmera confere por obrigação. Agora o seed calcula o verificador mod-10 — a demonstração passou
   a ter GTIN de verdade.

### Auditoria cíclica/rotativa por categoria — o que foi feito

O Q2 do briefing (`docs/08-parametrizacoes.md`) tinha resposta padrão "total; campo `tipo`
já preparado para cíclica" desde a Fase 2 — mas nada consumia o valor `CICLICA` até aqui.
Decisão confirmada com o cliente antes de implementar: escolha de categoria
**manual por auditoria** (o gestor escolhe no formulário, sem plano de rotação automático) e
criação **100% manual** (sem cron/agendador criando auditorias sozinho) — mesma linha da Fase 6
de não construir infraestrutura de job sem necessidade clara.

- **`auditorias.categorias` (`TEXT[]`, migration `1700000014_auditoria_categorias.js`)** —
  novo, ao lado do `tipo` que já existia. Um `CHECK` amarra os dois nos dois sentidos:
  `tipo='CICLICA'` exige ao menos uma categoria, e todo outro tipo exige `categorias IS NULL`
  — para o dado nunca ficar ambíguo (uma GERAL com categorias preenchidas por engano pareceria
  filtrada sem estar).
- **O filtro entra no mesmo ponto em que a Fase 2 já filtrava "produto desconhecido" (RN-04)**:
  dentro de `resolverProdutos`, reaproveitado tanto pela importação por arquivo quanto pela
  sincronização de saldo via ERP (Fase 8+, seção 38) — as duas fontes de saldo respeitam o
  recorte cíclico da mesma forma, sem duplicar lógica. Produto criado automaticamente a partir
  de um código desconhecido no arquivo (política `CRIAR_AUTOMATICAMENTE`, RN-04) nasce sem
  categoria e por isso **nunca** entra numa auditoria cíclica — entrar sem categoria conhecida
  seria pior que ficar de fora.
- **Nenhuma mudança em contagem, cálculo de divergência, dashboard ou relatório.** O filtro
  acontece uma vez, na aplicação do snapshot — a mesma "fotografia congelada" que já é o
  universo de produtos de qualquer auditoria (RN-05/06) — então tudo que já lê a partir do
  snapshot (contagem, resultado, indicadores) enxerga só os produtos da categoria sem saber
  que existe filtro nenhum.
- **`auditoriaService` valida a categoria antes de criar/editar**, não só o schema: uma
  categoria digitada certo mas sem produto ativo cadastrado vira `CATEGORIA_SEM_PRODUTOS`
  (422) em vez de uma auditoria cíclica que nasceria garantidamente vazia.
- **`GET /produtos/categorias`** (novo) lista as categorias distintas do catálogo — alimenta
  o seletor de categorias no formulário de nova auditoria, que só aparece quando o tipo
  selecionado é "Cíclica".

### App nativo para coletores Zebra/Honeywell — o que foi feito (e por que não é um app nativo)

Antes de escrever qualquer linha de código, duas descobertas mudaram o que "fazer isto" significa:

1. **Esta máquina de desenvolvimento não tem Java, Gradle nem Android SDK instalados.** Um app
   Android de verdade (Kotlin, ou mesmo um wrapper WebView tipo Capacitor) exigiria esse
   toolchain só para compilar — eu escreveria código sem conseguir rodar, testar em emulador,
   nem confirmar que compila. Perguntei ao usuário antes de seguir por esse caminho às cegas.
2. **A arquitetura do projeto sempre previu o coletor como cliente da PWA, não de um app
   separado.** `docs/01-arquitetura.md` já lista "Mobile / Tablet / Coletor" como cliente da
   mesma PWA com Service Worker desde o desenho original (seção 43, "PWA obrigatório desde o
   início"); a mitigação do R-16 já dizia que o **leitor físico USB/Bluetooth (que se comporta
   como teclado) é o caminho principal** — exatamente como um coletor Zebra/Honeywell se
   comporta quando configurado em modo "keyboard wedge" via DataWedge (padrão de fábrica para
   este cenário). `docs/manual-auditor.md` já instruía o uso do coletor dessa forma. Isto **já
   funcionava** antes desta sessão — nenhuma mudança precisou ser feita na tela de contagem.

O que realmente faltava, e que o usuário confirmou como a interpretação certa do item: a PWA
existia só de nome. `manifest.webmanifest` tinha `"icons": []` (não instalável — sem ícone,
"Adicionar à tela inicial" não aparece) e **não existia nenhum `service-worker.js`**, apesar do
`nginx.conf`/`nginx.prod.conf` já terem uma regra `location = /service-worker.js` esperando por
ele desde a Fase 7 (cache `no-store`, para nunca travar o coletor numa versão antiga). Faltava
literalmente o arquivo.

- **Três ícones PNG** (`icon-192.png`, `icon-512.png`, `icon-maskable-512.png`) gerados por um
  script Node de ~80 linhas sem dependência nenhuma (assinatura PNG, chunks IHDR/IDAT/IEND,
  CRC-32 e deflate via `node:zlib` — o mesmo motivo "zero dependências" que já vale para o resto
  do frontend). Um "check" branco sobre `--primaria-900`, a cor da marca; a versão maskable usa uma
  escala menor para caber na safe zone de 80% que o Android pode recortar. Conferidos
  visualmente (não só "gerou sem erro") antes de seguir.
- **`frontend/service-worker.js`** — duas responsabilidades, nada além disso: (1) deixar a PWA
  instalável junto com o manifest; (2) servir o SHELL (HTML/CSS/JS) do cache quando a rede
  falhar. Nunca intercepta `/api/` — os DADOS (scans, catálogo) já são responsabilidade da Fase
  3 (IndexedDB + `syncEngine`/`scanQueue`); duplicar essa lógica no Service Worker teria sido
  reinventar o que já funciona. Estratégia network-first com cache-as-you-go: busca a rede
  primeiro (o projeto está em evolução, `/src/` já é `no-cache` no nginx pelo mesmo motivo) e só
  cai para o cache quando a rede falha de verdade — isso cobre não só o shell mínimo
  pré-cacheado no `install`, mas qualquer rota que o auditor já tenha visitado nesta sessão,
  porque cada resposta boa entra no cache ao ser buscada.
- **Registro em `main.js`** com feature-detect (`'serviceWorker' in navigator`) — não quebra em
  navegador sem suporte, só fica sem o offline do shell.
- **Corrigido de passagem: `frontend/Dockerfile` nunca copiava `service-worker.js` nem ícone
  nenhum** para a imagem — só existiam os `COPY` de `index.html`/`src`/`manifest.webmanifest`.
  A regra do nginx esperando o service worker e o Dockerfile nunca o entregando é exatamente o
  tipo de lacuna silenciosa que só aparece testando de ponta a ponta.
- **Testado de verdade, não só "sem erro de sintaxe"**: subi backend + frontend nesta máquina e
  dirigi um Chromium headless via Playwright (instalado avulso só para este teste, não é
  dependência do projeto) — confirmando manifest 200 com os 3 ícones, Service Worker
  registrado e `activated`, e o mais importante: **recarreguei a página com a rede desligada
  (`context.setOffline(true)`) e a tela de login carregou inteira, com CSS e ícone**, idêntica à
  versão online. Capturas de tela comparadas lado a lado antes de considerar concluído.

Sem alteração nenhuma na tela de contagem: o leitor físico já funcionava, o ganho desta entrega
é "instalável + sobrevive a rede instável" — a base que o push web (seção seguinte) precisava
para existir.

### Notificações de auditoria pendente — o que foi feito

Item de backlog sem seção de origem no briefing — zero RN, zero desenho prévio, diferente de
quase todo o resto da Fase 8+. Antes de implementar, perguntei ao usuário e ele confirmou o
escopo mais simples possível: **só e-mail** (push depende de um app nativo ou PWA que ainda não
existem — construir a base de push agora seria infraestrutura sem consumidor), **driver mock por
padrão** (mesmo padrão da integração ERP: plugável para um provedor real via `EMAIL_DRIVER=http`
quando o cliente decidir um, sem mudar service nenhum) e **quatro gatilhos**: auditoria
agendada vencida, contagem parada, aprovação pendente e justificativa solicitada não enviada.

- **Quatro gatilhos, uma única forma de detectar "há quanto tempo parado".** Três deles
  (contagem parada, aprovação pendente, justificativa pendente) são a mesma pergunta — "quanto
  tempo faz que a auditoria está neste status?" — respondida pela mesma consulta genérica
  (`notificacaoRepo.listarParadasEmStatus`) sobre `auditoria_status_historico`, só trocando o
  status e o limiar em dias. Não existe coluna dedicada tipo `aprovacao_pendente_desde` em
  `auditorias`; o histórico de status já guarda o instante de cada transição, e reaproveitá-lo
  evita normalizar um dado que o Fase 5/6 já registram em outro lugar. O quarto (agendada
  vencida) é mais simples — compara `data_prevista` direto, sem depender de histórico.
- **Destinatário: sempre o(s) GESTOR(es) participante(s) ativos da própria auditoria** —
  simplificação deliberada. Resolver "quem tem `auditoria.aprovar` neste escopo (RN-35)" caso a
  caso por gatilho seria mais correto para o gatilho de aprovação especificamente, mas o gestor
  já é quem responde pela auditoria em todo o resto do sistema (e nunca falta um, ver
  `auditoriaService.criar`) — reaproveitar isso evitou uma segunda forma de resolver
  destinatário só para este recurso.
- **`auditoria_notificacoes`** (migration `1700000015_notificacoes.js`) é uma linha por ENVIO,
  não por condição detectada — mesmo papel que `auditoria_erp_sincronizacoes` cumpre para a
  integração ERP. É essa trilha que dá o cooldown: antes de enviar, o service pergunta "já
  mandei este tipo de aviso para este destinatário nesta auditoria dentro da janela de
  repetição (`notificacao.intervalo_repeticao_horas`, 24h por padrão)?" — sem isso, o poller
  reenviaria o mesmo aviso a cada ciclo enquanto a condição continuasse verdadeira.
- **`EMAIL_DRIVER=mock|http`** (`backend/src/services/notificacao/`), decalque do driver de
  ERP: `mock` grava a notificação e loga, sem enviar de verdade; `http` fala com um provedor de
  e-mail transacional genérico via REST (formato `to`/`from`/`subject`/`text`, compatível com o
  jeito que a maioria dos provedores — SendGrid, Postmark, Mailgun — expõe a própria API,
  geralmente atrás de um proxy fino se o formato específico for outro).
- **`notificacao.email_habilitado`** é por loja/regional (como os interruptores de ERP) e
  **desligado por padrão** — nenhuma loja recebe e-mail até alguém decidir ligar, mesmo com
  `EMAIL_DRIVER=http` configurado. Os limiares em dias e o intervalo de repetição são
  parâmetros GLOBAIS nesta primeira versão: variá-los por loja exigiria a query de detecção em
  si parametrizada por loja, não só uma leitura de parâmetro por auditoria já encontrada — fora
  de escopo agora.
- **`backend/src/jobs/notificacaoPoller.js`** é outro `setInterval` de processo único
  (`NOTIFICACAO_POLL_ENABLED`, desligado por padrão), mesma decisão de não criar infraestrutura
  de job dedicada. Cadência padrão de 1h (`NOTIFICACAO_POLL_INTERVAL_MS`), bem mais espaçada que
  o poller de ERP (5 min) — os gatilhos são medidos em dias, checar a cada hora já sobra.
  `POST /notificacoes/verificar` (permissão nova `notificacao.verificar`, só ADMIN — mesmo
  raciocínio de `auditoria.reabrir` não estar liberado para o Gestor de Auditoria) força um
  ciclo na hora, sem esperar o intervalo. `GET /auditorias/:id/notificacoes` lista o histórico
  de envios de uma auditoria (permissão `notificacao.visualizar`).

### Push web (VAPID) — segundo canal de notificação — o que foi feito

Item que ficou de fora quando "app nativo" virou "completar a PWA": o backlog original dizia
"Notificações (e-mail/push)" como um item só. Perguntei ao usuário depois de zerar o backlog
original e ele pediu para construir o push de verdade — e, ao contrário do driver `redis` e dos
drivers `http` de ERP/e-mail, **este pedaço deu para verificar de ponta a ponta de verdade nesta
máquina**: o Web Push API fala direto com o serviço do navegador (Chrome → FCM da Google), não
com infraestrutura da empresa — não precisa simular nada.

- **`backend/src/services/push/pushService.js`** usa a biblioteca `web-push` (única dependência
  nova — criptografia RFC 8291/8292 de verdade, não dá para reimplementar à mão como os ícones
  PNG da entrega anterior). Sem driver mock/http: só existe o jeito real, porque o real já é
  testável em qualquer lugar com internet.
- **`push_subscricoes`** (migration `1700000016_push_web.js`) guarda uma linha por
  navegador/dispositivo inscrito (o que `PushManager.subscribe()` devolve), nunca por usuário —
  a mesma pessoa pode ter uma inscrição no celular e outra no desktop, as duas recebem. A mesma
  migration adiciona `'PUSH'` ao `CHECK` de `canal` em `auditoria_notificacoes`.
- **E-mail e push viraram tentativas INDEPENDENTES do mesmo aviso** — cada canal com o próprio
  parâmetro de habilitação por loja (`notificacao.email_habilitado` /
  `notificacao.push_habilitado`, mesmo padrão dos interruptores de ERP) e o próprio cooldown.
  `notificacaoRepo.ultimaEnviada`/`registrar` ganharam `canal` como parâmetro explícito
  (antes só existia e-mail, o canal vinha do `DEFAULT` da coluna). Sem inscrição push nenhuma não
  é falha — é "não tinha para onde mandar": não passa pelo cooldown nem grava linha, um usuário
  que nunca ativou push não acumula histórico de notificação que nunca existiu.
- **Autosserviço, sem tela nova**: cada usuário ativa/desativa a própria inscrição pelo próprio
  menu (`AppShell.js`, ao lado de "Alterar senha"), sem pedir permissão de notificação sem gesto
  do usuário (motivo nº 1 de o navegador aprender a ignorar o prompt do site inteiro).
  `frontend/src/services/push.js` cuida da inscrição; `service-worker.js` ganhou os listeners
  `push` (mostra a notificação) e `notificationclick` (foca ou abre a rota certa) — só existem ali
  porque é o contrato do Push API, o evento `push` nunca chega numa aba comum.
- **Verificado de ponta a ponta com Chromium via Playwright, não só por leitura de código**:
  logado como usuário descartável, ativei a inscrição pelo MENU DE VERDADE (não uma chamada de
  API direta), o backend mandou um push real para o endpoint real do FCM
  (`pushService.enviarParaUsuario`), e **a notificação apareceu de fato no navegador** dentro de
  20 segundos — a prova de que a assinatura VAPID, a criptografia da mensagem e o
  `showNotification` do Service Worker funcionam juntos, ponta a ponta. Duas armadilhas reais no
  caminho: o Push API não existe em contexto anônimo/incognito do Chromium (bloqueio
  deliberado — precisou de `launchPersistentContext`, não `newContext()`) e o Chromium
  **headless** não registra no serviço de push de verdade ("Registration failed - push service
  not available") — a verificação real só funcionou com `headless: false`, rodando visível nesta
  máquina Windows.
- **Testado também por integração** (`backend/test/integration/push.test.js`,
  `notificacao.test.js`): CRUD de inscrição (rejeita corpo inválido, upsert transfere posse ao
  reinscrever o mesmo endpoint como outro usuário, `DELETE` só remove a própria), e dentro de
  `verificarPendencias` — push disparando junto do e-mail quando o parâmetro está ligado, e sem
  registrar nada quando o destinatário não tem inscrição nenhuma.

### Redis para cache de dashboards — o que foi feito

Último item do backlog original da Fase 8+ — depois dele, só falta o que já não estava na lista
original (o backlog é aberto). `docs/01-arquitetura.md` já previa isto desde o desenho original
("Fase 2 (opcional, não instalar agora): Redis para cache de dashboards e locks distribuídos"),
mas nunca tinha sido construído. Mesmo problema do app nativo: **esta máquina não tem Redis nem
Docker instalados**, então segui o mesmo padrão já validado nesta Fase 8+ para infraestrutura
que não dá para testar de verdade aqui (driver ERP `http`, driver de e-mail `http`) — escrever
um driver plugável com um padrão **testável nesta máquina** e o real **escrito, mas não
verificado contra o serviço de verdade**.

- **`backend/src/services/cache/`** — `CACHE_DRIVER=memory|redis` (padrão `memory`), mesmo
  desenho de seleção por variável de ambiente que `erpDriver.js`/`emailDriver.js` já usam.
  `memoryDriver.js` é um `Map` por processo com TTL por entrada (generaliza o padrão que
  `configService.js` já usava desde as fases anteriores, com o acréscimo de invalidar por
  prefixo). `redisDriver.js` usa `ioredis` (dependência nova do backend — o único pacote que uma
  integração Redis de verdade exige, não dá para implementar o protocolo RESP à mão como os
  ícones PNG da entrega anterior).
- **Diferença deliberada do padrão ERP/e-mail: cache nunca pode ser motivo de um dashboard
  quebrar.** Os drivers `erpDriver`/`emailDriver` propagam erro quando o serviço externo falha —
  falha é a resposta. Os dois drivers de cache fazem o oposto: toda falha vira `null`/no-op
  silencioso, best-effort. Se o Redis cair em produção, os dashboards continuam funcionando,
  só voltam a bater direto no Postgres a cada request — exatamente como se o cache não
  existisse, nunca um 500.
- **Onde a chave de cache leva o escopo do usuário, e onde não leva — a parte que importava
  acertar.** `dashboardExecutivo`, `rankingLojas` e `rankingProdutos` filtram a própria query
  pelo escopo de visibilidade do principal (RN-35, via `permissaoService.filtroEscopoSql`) — a
  chave de cache PRECISA incluir uma assinatura desse escopo (`cacheService.chaveEscopo`,
  baseada em `permissaoService.resolverEscopo`), ou o dashboard cacheado por um ADMIN vazaria
  para um Gestor de Auditoria regional que pedisse os mesmos filtros logo depois. Já
  `evolucaoLoja` usa o escopo só para decidir SE aquela loja pode ser vista (um gate que roda
  *antes* de tocar no cache) — os pontos retornados para uma loja não dependem de quem pergunta,
  então a chave dali não leva escopo nenhum. Confirmado por teste de integração novo (não só por
  leitura de código): duas chamadas idênticas exceto pelo token — uma ADMIN, uma gestor regional
  — provam que a segunda NÃO veio do cache da primeira.
- **Invalidação: TTL curto (`CACHE_TTL_DASHBOARD_SEGUNDOS`, 60s por padrão) mais um empurrão nos
  dois pontos em que `mv_divergencias_confirmadas` é atualizada** (encerramento de auditoria e o
  refresh manual do ADMIN) — sem isso, quem acabou de forçar um refresh manual veria o dashboard
  antigo por até mais 60 segundos, o que anularia o propósito de ter pedido o refresh na hora.
  `cacheService.invalidarPrefixo('dashboard:')` limpa tudo de uma vez, mesma simplicidade do
  `configService.limparCache()` que já existia.
- **TTL é parâmetro técnico, não de negócio** — por isso vive em `env.js`
  (`CACHE_TTL_DASHBOARD_SEGUNDOS`), não em `configuracoes`/`CHAVES`. Contraste direto com os
  limiares de notificação (`NOTIFICACAO_DIAS_*`), que são regra de negócio e por isso vivem em
  `configuracoes`.
- **Testado com o driver `memory`** (unitário: `cacheService`/`memoryDriver` isolados, sem
  banco; integração: `GET /indicadores/ranking-lojas` chamado duas vezes com filtro idêntico
  provando que `painelRepo.rankingLojas` só roda uma vez, e de novo depois de
  `atualizar-reincidencia` provando que a invalidação dispara). `redisDriver.js` não foi
  exercitado contra um Redis real — mesma ressalva já registrada para os drivers HTTP de ERP e
  e-mail.

### Integração ERP: saldo por API + movimentações em tempo real — o que foi feito

O Q8 do briefing (`docs/08-parametrizacoes.md`) nunca foi respondido: ninguém definiu qual ERP o
o cliente usa, nem se ele expõe API. Não dava para construir uma integração *com* um sistema
que não existe no papel — o que dava, e é o que entrou, é a camada de integração isolada que o
próprio Q8 já previa como resposta padrão: um driver plugável
(`backend/src/services/erp/erpDriver.js`, `ERP_DRIVER=mock|http`) por trás de dois services que
não sabem qual dos dois está por baixo.

- **Saldo por API** (`erpSaldoService.sincronizarSaldo`) tem o mesmo destino que a importação por
  arquivo desde a Fase 2: uma nova versão de `auditoria_snapshots`, só que `origem: 'API'` em vez
  de `'ARQUIVO'` (a coluna já aceitava os dois valores desde sempre — nada consumia). Reaproveita
  quase tudo: `resolverProdutos` (política de produto desconhecido, RN-04),
  `validacaoService.validarLinha` (pura — não sabe se o campo veio de uma célula de CSV ou de uma
  chave de JSON) e `mapeamentoService.sugerirMapeamento` (mesma sugestão por sinônimo que já
  existia para cabeçalho de arquivo). A única peça nova de verdade:
  `importacao_mapeamentos` — tabela criada na Fase 2, sem nenhum service usando até agora — passou
  a guardar o mapa detectado na primeira sincronização como template `origem: 'ERP'` e reaproveitar
  dali em diante, porque não existe tela de confirmação no meio de um ciclo automático.
- **Movimentações em tempo real** (`erpMovimentacaoService`) grava em `auditoria_movimentacoes`
  com `origem: 'ERP'` (aceito pela coluna desde a Fase 4/5, nunca produzido por código até agora).
  Um poller de processo único (`backend/src/jobs/erpPoller.js`, `setInterval`, sem worker
  separado — o projeto nunca teve infraestrutura de job, e criar uma para isto seria
  desproporcional, mesma decisão da Fase 6 para a materialized view de reincidência) varre as
  auditorias na janela de RN-15 a cada `ERP_POLL_INTERVAL_MS` e busca só o que é novo desde o
  último ciclo. Idempotência via `auditoria_movimentacoes.id_externo` com índice único parcial
  (migration `1700000013_erp_integracao.js`): o mesmo evento entregue duas vezes vira violação de
  unicidade tratada como "já processado", nunca duplicidade.
- **Nenhuma loja está com isto ligado por padrão.** Dois parâmetros novos
  (`erp.saldo_via_api_habilitado` / `erp.movimentacao_tempo_real_habilitada`, seção 8.1) resolvem
  por loja/regional como qualquer outro parâmetro do sistema — desligados até alguém decidir
  ligar, porque sem ERP real definido, ligar por padrão só trocaria "sem ERP" por "ERP mock
  respondendo dados fictícios sem ninguém ter pedido".
- **`ERP_DRIVER=mock`** (padrão) simula o ERP para demonstração: devolve o saldo com nomes de
  campo deliberadamente diferentes dos nossos (`COD_PROD`, `QTDE_ATUAL`...), para que o mapeamento
  automático tenha algo de verdade para sugerir, e gera 0–2 movimentações aleatórias por ciclo
  sobre produtos já cadastrados. Não lê nem escreve nada fora do que os services já liam —
  existe só para o fluxo inteiro ser demonstrável hoje, sem esperar a resposta do Q8.
- **Rota manual ao lado do automático.** `POST /:id/erp/saldo/sincronizar` e
  `POST /:id/erp/movimentacoes/sincronizar` (permissão nova `erp.sincronizar`) existem para forçar
  um ciclo sob demanda — o mesmo caminho que o poller percorre sozinho, só que fora do intervalo.
  `GET /:id/erp/sincronizacoes` lista o histórico de tentativas (sucesso/falha), o mesmo papel que
  `auditoria_importacoes` cumpre para o arquivo.

---

### Auditoria do Sistema (trilha de auditoria consultável) — o que foi feito

Pedido do usuário depois do redesenho visual: uma aba nova ("Log de Atividades" /
"Auditoria do Sistema") onde o administrador responda quem fez, o quê, quando, em qual
registro, o que existia antes e o que passou a existir depois.

**O achado que mudou o escopo do pedido: a trilha já existia inteira, e já estava gravando.**
`audit_logs` (migration `1700000003`, Fase 1) tem usuário, ação, entidade, `entidade_id`,
`auditoria_id`, `valores_anteriores`/`valores_novos` em JSONB, contexto, IP, user agent — e
é imutável por trigger. Cerca de **40 chamadas em 18 services** já a alimentavam (usuários,
lojas, produtos, regionais/marcas, auditorias, importação, ERP, contagem, scans, resultado,
justificativa, evidência, movimentação, configurações, criticidades, aprovação, recontagem,
statusMachine, auth), sempre dentro da transação da própria operação. A permissão
`log.visualizar` estava no catálogo desde a Fase 1 — **e nenhuma rota do sistema a consumia**.
Ou seja: o sistema registrava tudo fielmente e não havia por onde ler. O trabalho foi expor,
não construir do zero (o briefing pedia explicitamente para não duplicar mecanismo existente).

- **Nada foi reescrito na gravação.** Centralizar o `registrar()` num "AuditLogService" novo
  exigiria mexer nos 40 pontos que funcionam e, pior, tenderia a tirar o log de dentro da
  transação — regressão de integridade. `services/log/auditLogService.js` centraliza só a
  **leitura** (consulta, indicadores, exportação) e o único evento que faltava ser gravado.

- **Migration `1700000018_audit_logs_consulta.js`** — os 4 índices da Fase 1 respondem "o que
  aconteceu NESTA entidade/usuário/auditoria"; a tela faz a pergunta oposta ("o que aconteceu
  na rede ontem, por qualquer um"). Adiciona `created_at DESC` e uma coluna **gerada** `busca`
  (usuário + entidade + id + ação + 300 caracteres de cada JSONB) com índice **GIN trigram**
  (`pg_trgm`). Coluna gerada é a única opção aqui: a trigger de imutabilidade proíbe `UPDATE`,
  então não existe "preencher depois". Os JSONB entram truncados de propósito — sem o corte,
  um snapshot de importação envenenaria o tamanho do índice da tabela inteira.

- **`GET /logs`, `/logs/resumo`, `/logs/catalogo`, `/logs/export`, `/logs/:id`** — só GET, e
  isso é contrato. Três camadas independentes impedem alterar a trilha: trigger no banco,
  ausência de método de escrita no repositório, ausência de verbo de escrita no router. Uma
  trilha que a própria aplicação consegue reescrever não prova nada (seções 10 e 17).

- **Módulo é tradução, não coluna nova.** `audit_logs.entidade` guarda nome de tabela —
  granularidade certa para investigar um registro, errada para um filtro de tela (ninguém
  procura por "auditoria_itens_resultado", procura por "Divergências"). `MODULO_POR_ENTIDADE`
  em `config/constants.js`, porque o filtro é resolvido no `WHERE`. `outros` é o **complemento**
  das entidades mapeadas (`NOT IN`), não uma lista — tabela criada por uma fase futura aparece
  na trilha sem depender de alguém lembrar de editar o mapa.

- **O rótulo do registro é resolvido na LEITURA**, por `LEFT JOIN` sobre a página já recortada.
  FK por tabela alvo é impossível (`entidade_id` aponta para ~20 tabelas) e desnormalizar o
  nome no `INSERT` faria a trilha exibir para sempre o nome ANTIGO de um registro renomeado.
  Um dos joins existe só para concessão/remoção de perfil: ali `entidade_id` é o id do VÍNCULO
  ("Registro: #2020"), e quem importa é o usuário que ganhou a permissão — que está no payload.

- **Dois buracos reais de gravação, tapados:** (1) exportação não era registrada —
  `ACAO_LOG.EXPORTAR` estava declarado desde a Fase 1 e **nenhum ponto do sistema o usava**;
  agora `/logs/export` e os três `/relatorios/*/export` gravam quem baixou o quê, em que
  formato, com quais filtros (seção 15). (2) `sanitizar()` no repositório redige chaves
  sensíveis **na escrita** — rede de segurança, já que nenhum service de hoje passa senha, mas
  os 40 pontos não deveriam depender de alguém lembrar disso. `hash` ficou deliberadamente
  FORA da lista: o SHA-256 de arquivo importado e de evidência é prova de integridade,
  exatamente o que a trilha existe para guardar.

- **Comparação antes × depois muda de forma conforme o dado.** Um campo alterado vira o bloco
  vertical "ANTES ↓ DEPOIS"; vários viram tabela (repetir o bloco N vezes obrigaria a rolar
  para comparar dois campos). Criação e exclusão **não são comparação** — têm só um dos lados;
  o bloco muda de título para "Valores registrados"/"Valores antes da exclusão" e a coluna
  "Antes" some. Um cabeçalho "O que mudou" sobre uma coluna inteira em "—" faria a tela
  afirmar uma alteração que nunca houve, que é a única coisa que uma trilha não pode fazer.

- **Ícone semântico novo `historico`** (relógio + seta anti-horária), separado de propósito de
  dois vizinhos: `desfazer` (mesma seta SEM relógio) é reverter, e `data` (calendário) é
  quando algo vai acontecer.

- **Bug pré-existente achado na validação visual, não no código:** entre 768px e 1023px, as
  telas com tabela larga (Lojas, Usuários e a trilha) faziam a **página** rolar de lado em vez
  de a tabela rolar dentro do próprio `.tabela__scroll`. Causa: `.shell` usava coluna de grade
  `1fr`/implícita, que nunca encolhe abaixo do min-content do filho — a tabela empurrava a
  coluna e o shell inteiro. Corrigido com `minmax(0, 1fr)` nas duas declarações de
  `grid-template-columns` de `layout.css`. Medido antes (`/logs` 844px, `/lojas` 836px,
  `/usuarios` 840px num viewport de 768px) e depois (768px em todas). Não dava para corrigir
  só na página nova: o que estava sendo esticado era o container do shell.

- **Testado**: 25 testes de integração novos (`backend/test/integration/auditLog.test.js`) —
  permissão, imutabilidade (inclusive tentando `UPDATE`/`DELETE` **por fora da API**, direto
  no banco), criação/edição/permissão de usuário, criação/edição/desativação de loja,
  ausência de senha nos payloads, cada filtro, paginação por cursor, indicadores, exportação
  nos dois formatos e o registro da própria exportação. Mais validação visual com Playwright
  em 320/375/768/1024/1280/1440px, que foi onde apareceram três defeitos que a leitura do
  código não pegaria: o "#2020" do vínculo de perfil, o "5 campos alterados" numa criação
  (que não alterou nada, preencheu) e o overflow do shell acima.

---

### Histórico de Conformidade da loja (evolução por ano) — o que foi feito

> **Tela retirada em 11/12/2026:** a página `/lojas/:lojaId/historico` foi removida do frontend (a evolução da loja, `/indicadores/evolucao-loja/:lojaId`, cobre o uso). O backend e esta descrição ficam como registro.

Pedido do usuário: uma área por loja que responda "essa loja está realmente melhorando ou
piorando ao longo dos anos?", com tendência, categorias, comparação entre períodos,
melhorias/deteriorações, insights e exportação.

**O que a análise prévia mudou no pedido.** Duas coisas, ambas por fidelidade ao que existe:

1. **As categorias do exemplo (Estoque/Documentação/Operação/Segurança) não existem** — este
   sistema audita ESTOQUE FÍSICO, não conformidade documental. A única dimensão de categoria
   real é `produtos.categoria` (PERFUMARIA, MAQUIAGEM, CABELOS, CORPO E BANHO, KITS E
   PRESENTES), a mesma que recorta a auditoria cíclica e alimenta `GET /produtos/categorias`.
   O próprio pedido mandava não inventar as do exemplo, e foi o que se fez.

2. **Já existia `GET /indicadores/evolucao-loja/:lojaId` + `EvolucaoLojaPage`** (Fase 6, seção
   32), mas POR AUDITORIA e só com acuracidade financeira. O pedido é POR ANO, com categorias
   e leitura gerencial. As duas telas passaram a conviver e se cruzam por link, em vez de uma
   reescrever a outra: respondem perguntas diferentes sobre a mesma base congelada.

**Nada de estrutura nova de dados.** A conformidade sai de onde o sistema já a congela no
encerramento (RN-31): `auditoria_indicadores.acuracidade_sku` (RN-23) por auditoria, agregada
por ano. Nenhuma tabela nova, nenhum recálculo — a única migration é um índice.

- **`1700000019_historico_conformidade.js`** — índice de cobertura
  `auditoria_itens_resultado (auditoria_id) INCLUDE (produto_id, classificacao,
  valor_divergencia_custo)`. A agregação por categoria precisa varrer os ITENS de todas as
  auditorias finalizadas da loja (milhões de linhas numa loja com anos de histórico), e os
  índices existentes não serviam: `resultado_classificacao_idx` não tem `produto_id`, e a
  unique `(auditoria_id, produto_id)` não tem classificação nem valor — os dois cairiam no
  heap linha a linha. Com o INCLUDE, a agregação resolve por *index-only scan*. Recusei
  materializar uma tabela de agregado por loja/ano/categoria: criaria um segundo lugar onde a
  verdade mora, a ser invalidado a cada encerramento e a cada reabertura.

- **Três consultas agregadas, nunca N+1** (`painelIndicadores.repository.js`): série anual,
  série por categoria e a lista de auditorias do recorte — as três em paralelo, agregando no
  banco. A lista de auditorias vem na MESMA resposta porque é pequena (dezenas de linhas por
  loja) e evita uma segunda ida ao servidor a cada ano que o gestor abrir no gráfico.

- **Agregação anual pondera, não tira média de percentuais.** Uma auditoria dirigida de 300
  SKUs e uma geral de 40 mil não podem pesar igual no indicador do ano: somam-se os contadores
  e divide-se no fim (mesmo princípio da RN-23, com o denominador do ano). A acuracidade
  FINANCEIRA é a exceção — média ponderada dos valores já congelados, pesada por
  `valor_teorico_custo`, porque a base da RN-24 inclui o valor dos itens inesperados, que
  `auditoria_indicadores` não guarda em coluna própria. Recalcular daria um número parecido e
  DIFERENTE do congelado, e dois números quase iguais para a mesma coisa é pior que um só.

- **Ausência de dado nunca vira zero** (era requisito explícito, e é o tipo de coisa que um
  gráfico faz sozinho se ninguém impedir). Ano sem auditoria volta com `pontuacao: null`, não
  entra na regressão, aparece com travessão na tabela e é dito por escrito na nota do gráfico.
  Com menos de dois períodos a tendência é `INDETERMINADA` — não "estável".

- **Regra de estabilidade explícita** (`services/calculo/conformidade.js`, função pura):
  regressão linear sobre a ORDEM dos períodos com dado; `|inclinação| < 2 p.p./ano` é ruído.
  Para categoria o limiar é 3 p.p., porque categoria tem menos itens e varia mais por acaso.
  A página de evolução por auditoria usa 0,5 p.p. por auditoria — os limiares são diferentes
  de propósito, o horizonte e a suavização de cada uma são diferentes.

- **Insights derivados, não texto estático** (`insightsConformidade.js`): cada insight tem
  `codigo`, `tom`, `texto` e `dados` com os números que sustentam a frase. A ordem de saída é
  a de leitura — queda persistente primeiro, evolução depois, ressalva de qualidade do dado
  por último. Um painel que abre elogiando enquanto uma categoria despenca há dois períodos
  está contando a história na ordem errada.

- **`cobertura_categorias`**: a fração dos itens auditados que tem categoria cadastrada, e o
  aviso correspondente ANTES do gráfico de categorias. Na base atual só 22 dos ~95 mil
  produtos têm categoria — sem esse número, um recorte sobre 2% do estoque pareceria
  representar a loja inteira.

- **Permissões preservadas**: `indicador.visualizar` para ver, `relatorio.exportar` para o
  arquivo (o Gestor da Loja tem a primeira e não a segunda — mesmo critério dos outros
  exports). `podeAcessarLoja` (RN-35) roda **antes do cache**, e loja fora do escopo devolve
  **404, não 403**, como `lojaService.obter` já fazia. Sem filtro de status: por RN-31 só
  `FINALIZADA` tem indicador, então o select teria um valor útil só — foi omitido em vez de
  virar decoração.

- **A consulta entra na trilha** (`CONSULTAR`, ação nova em `ACAO_LOG`) com os filtros no
  `contexto` da MESMA linha — cada troca de select virando evento próprio inundaria uma tabela
  que nunca expira. É gravada de forma AGUARDADA, não disparada e esquecida: uma janela em que
  a consulta aconteceu e o registro dela não já é uma trilha com buraco. É a única ação de
  LEITURA da trilha, e só vale para relatório dirigido a um registro — não para navegação.

- **Exportação reaproveitada**: `montarCsv` + `exceljs`, e `relatoriosApi.baixarArquivo` passou
  de interno a exportado (era a quarta cópia do mesmo bloco de download no frontend).

- **Achados só na validação visual**, nenhum deles visível lendo o código: (1) com um ano vazio
  no meio da série, o `LineChart` quebrava a linha (correto: não interpola sobre `null`) e o
  resultado era um toco mais dois pontos soltos, que o olho lê como falha de renderização —
  o eixo passou a levar só os anos apurados, com a ausência dita na nota e na tabela; (2) o
  `BarChart` das categorias imprimia "40.0%" com ponto ao lado de "40,0%" com vírgula na lista
  logo abaixo. Conferido em 1440/1024/768/375px, sem rolagem lateral em nenhum.

- **Testado**: 31 testes unitários do cálculo puro (`test/unit/calculo/conformidade.test.js`) —
  crescimento, queda, estabilidade, série vazia, um período só, ano vazio no meio, categorias
  sem dado, ordenação por urgência e cada insight; mais 20 de integração
  (`test/integration/historicoConformidade.test.js`) — permissões por escopo, 404 para loja
  fora do alcance, exportação exigindo permissão própria, filtros inválidos, loja sem
  auditoria, conferência da pontuação do ano contra os contadores do próprio banco, e o
  registro na trilha. Os cenários de múltiplos anos não existem na base de demonstração (que
  tem um ano só), e é justamente por isso que estão nos testes puros. Para a conferência
  visual, uma loja descartável com 4 anos foi criada e removida no fim — fixture de teste,
  nunca dado de produto.

---

### Agenda de Auditorias (RN-42) — o que foi feito

Pedido do usuário: uma tela própria de calendário (mês/semana/dia) para "quando → onde → qual
→ quem → status" das auditorias PROGRAMADAS, visível só para quem gestiona (ADMIN, DIRETORIA,
GESTOR_AUDITORIA, GESTOR_LOJA — nunca o AUDITOR), com autorização real no backend, não só no
menu.

**Análise prévia confirmou que a base já existia quase inteira** — o gap real era só HORÁRIO:
`auditorias.data_prevista DATE` já existia desde a Fase 2, junto de `status`, `tipo`,
`observacoes`, `auditoria_participantes` (auditor/gestor responsável) e `auditoria_snapshots`
(total de SKUs). Migration `1700000024_auditoria_horario.js` adicionou
`hora_inicio_prevista`/`hora_fim_prevista TIME`, opcionais, com CHECK de coerência — reaproveitando
`POST`/`PUT /auditorias` (nenhuma rota nova de escrita), não uma segunda API de agendamento.

**`situacao` (AGENDADA/EM_ANDAMENTO/ATRASADA/CONCLUIDA/CANCELADA) é leitura DERIVADA**, nunca um
status novo em `statusMachine.js` — `services/calculo/agenda.js:situacaoDaAgenda` traduz
`status`+`data_prevista`, com a mesma regra espelhada em SQL (`agenda.repository.js:SITUACAO_SQL`)
para o filtro e os KPIs baterem sempre com a leitura do serializer (um teste de integração
confirma isso). Deliberadamente diferente do cartão "Atrasadas" da Central (RN-38/39): lá conta
qualquer auditoria aberta com prazo vencido (inclusive em contagem); aqui só quem NUNCA iniciou a
contagem pode estar "atrasada" — RN-42 documenta a diferença.

**Permissão nova, `agenda.visualizar`** (`constants.js`), concedida a GESTOR_AUDITORIA,
GESTOR_LOJA e DIRETORIA (ADMIN por `TODAS_PERMISSOES`) — não `auditoria.listar`, que o AUDITOR
também tem. Escopo por `montarEscopo` (o MESMO fragmento que a Central usa, RN-35): nenhuma regra
de visibilidade paralela. `/agenda/opcoes` deriva loja/auditor/gestor das auditorias no escopo,
nunca do catálogo inteiro — DIRETORIA e GESTOR_LOJA não têm `loja.listar`/`usuario.listar`.

**KPIs nunca recortados por período** (mesmo princípio da RN-38 para a fila da Central): "Hoje",
"Próximas", "Em andamento" e "Atrasadas" são a verdade de agora. Achado real corrigido durante os
testes: a consulta de "Próximas" usava `data_prevista >= CURRENT_DATE`, fazendo a auditoria de
HOJE contar ao mesmo tempo no KPI "hoje" e na lista "Próximas" — corrigido para `>` (estritamente
futuro), os dois agora são mutuamente exclusivos.

**Frontend**: `components/ui/Calendario.js` (vanilla, sem dependência nova) — grade de mês/semana
via `calendarioGrades.js`, visão dia e fallback de lista em telas abaixo de ~768px (a grade de 7
colunas espreme demais no celular). `pages/agenda/AgendaPage.js` (KPIs, filtros derivados de
`/agenda/opcoes`, calendário, "Próximas auditorias", modal de detalhe somente leitura com "Abrir
auditoria"). Eventos cacheados por `janela × filtros` — voltar ao mesmo mês não refaz a consulta.
`metrica`/`secao`/`vazio`, que só existiam em `pages/central/comuns.js`, foram promovidas para
`components/ui/Metricas.js` (o próprio arquivo já anunciava isso "quando surgir o segundo
consumidor" — a Agenda é esse consumidor; `comuns.js` reexporta, a Central não mudou).
`AuditoriaNovaPage.js` ganhou os dois campos de horário (opcionais) e `AuditoriaDetalhePage.js`
ganhou "Horário previsto" no resumo e o primeiro botão "Editar data/horário" do sistema — a rota
`PUT /auditorias/:id` já existia desde sempre, mas nenhuma tela a chamava ainda.

**Testado**: unitários de `calculo/agenda.js` (precedência de situação, `compararEventos`) e dos
schemas (janela máxima de 93 dias, coerência de horário); integração
(`test/integration/agenda.test.js`) cobrindo permissão por perfil (AUDITOR → 403 nas três rotas),
isolamento de escopo (Gestor de Loja não vê nem consegue filtrar por loja alheia), janela
inválida, `situacao === situacaoDaAgenda(...)` para todo evento, KPIs não recortados por período,
e o CRUD de horário via `POST`/`PUT /auditorias`. Suíte completa de `auditoria.test.js` conferida
verde depois da mudança de schema/repository.

**Refinamento visual/UX posterior (T06)**: a visão Dia foi substituída por **Lista** — tabela
operacional ordenável (Data/Hora/Auditoria/Loja/Tipo/Responsável/Status), reaproveitando a mesma
janela de dados da visão Mês, sem consulta nova. A visão Semana ganhou grade de HORA (07h–19h +
linha "Sem horário"), não mais chips soltos por dia. O clique num evento agora abre um **drawer
lateral** (`components/ui/Drawer.js`, novo — mesma base acessível de `Modal.js`, mas deslizando da
direita, para não custar o contexto do mês/semana aberto atrás dele) em vez de modal central. Os
chips do calendário (mês/semana) ganharam tooltip rico no hover/foco (desktop, ≥900px):
número, loja, tipo, data/hora, responsável e status. Nenhuma mudança de backend, permissão ou
contrato de API — só de apresentação.

**Segundo refinamento (T06): viewport única no desktop, sem scroll vertical.** Mesma técnica
já usada em `.dashboard-pagina` (`indicadores.css`) — altura do cabeçalho da página medida em JS
(`AgendaPage#medirCabecalho`, `--agenda-cabecalho-h`), grid `height: calc(100dvh - ...)` a partir
de 1280px, full-bleed (`.shell__conteudo:has(.agenda-pagina)`). Os filtros completos
(Loja/Auditor/Gestor/Situação/Tipo) saíram de uma barra sempre visível para um botão "Filtros (N)"
que abre um drawer (reaproveita `components/ui/Drawer.js`) — a barra permanente custava uma linha
inteira de altura fixa. KPIs ganharam `.metricas--compactas` (padrão já existente em
`pages/divergencias.css`). A grade do mês passou a dividir a altura disponível por semana real do
mês (`grid-template-rows: auto repeat(N, minmax(0,1fr))`, N calculado em `gradeMes` e aplicado via
`style.setProperty` — `Object.assign(el.style, {'--x': ...})` do `dom.js` do projeto NÃO define
propriedades customizadas, achado real desta sessão) em vez de `min-height` fixo por célula. A
grade semanal (07h–19h) e a visão Lista, quando não cabem inteiras, rolam DENTRO do próprio
container (`overflow-y: auto` local), nunca a página — troca deliberada que aceita cortar
parcialmente o tooltip de um evento perto da borda inferior nesse caso específico, documentada no
próprio CSS. "Próximas auditorias" ganhou quantidade adaptativa via `ResizeObserver`
(`renderProximas.js`): mostra só os itens que cabem na altura real da coluna e atualiza
"Ver todas (+N)" com o resto, sem numeração fixa por breakpoint. Abaixo de 1280px (tablet/mobile) a
página volta a rolar normalmente — o requisito de tela única é só do desktop. Nenhuma mudança de
backend, permissão, dado ou contrato de API.

---

### Ajustes de operação de 20 a 23/10/2026 — o que foi feito

Sequência de ajustes pedidos durante o uso real, sem fase própria. Cada um é um commit
pequeno; o registro aqui é para o plano não ficar atrás do código.

- **Nome do sistema: StockLens** (20/10). Muda o que o usuário vê (título, PWA, login, PDF,
  XLSX, e-mail, push) e a documentação. Identificadores técnicos (banco `stocklens`, chave de
  cache do Service Worker, instância do WhatsApp) ficaram como estavam, de propósito.
- **Cadastro de lojas.** Só Código, Nome e UF são obrigatórios (Cidade, CNPJ, Marca e Regional
  viraram opcionais, validados quando informados — 20/10). O **Responsável da loja passa a ser o
  nome do líder** (`lider_responsavel`, texto), obrigatório para loja criada/editada como Ativa e
  para loja nova na importação; a migration `1700000040` remove `lojas.responsavel_usuario_id`
  (22/10, RN-43). A importação de lojas ganhou os 26 campos das planilhas comercial e de PDVs e
  passou a **atualizar** loja existente com o que vier preenchido (21/10, migration
  `1700000039`); o próprio rótulo de cada campo passou a ser reconhecido no cabeçalho (22/10).
- **Regionais e Marcas ganharam tela** (Cadastros → Regionais, com e-mail opcional do gestor;
  Cadastros → Marcas), e entrou o perfil **Gestor Regional** (acompanha e aprova as lojas da
  própria regional; não cria nem conduz auditoria).
- **Produtos.** Importação de SKUs até 200 mil linhas e com a opção "Importar somente os produtos
  com estoque" (ligada por padrão). **Prefixo de código de barras por loja**: o bip de um EAN-13
  resolve a SKU embutida nele (20/10) e, desde 23/10, salvar o prefixo, criar produto ou importar
  SKUs gera o EAN de cada SKU sem código (prefixo + SKU + dígito verificador calculado).
- **Auditoria nasce agendada com equipe no cadastro** (22/10). O assistente de Nova Auditoria
  ganhou o passo "Equipe"; com ao menos um auditor, `POST /auditorias` já agenda. Importar o
  saldo deixou de depender da equipe: RASCUNHO aceita importação e vai direto para PREPARANDO
  (transição nova na máquina de estados); quem exige auditor continua sendo o início da contagem.
- **Equipe da auditoria.** Quem tem o perfil Gestor de Loja só entra como Responsável da loja
  (20/10). A **equipe do Gestor de Auditoria** (aba Equipes, bloco da Central) passou a ser os
  auditores que ele escalou nas auditorias em que é o GESTOR, e não mais o alcance do vínculo
  (22/10, RN-37) — dois gestores com o mesmo alcance deixaram de ver os mesmos números.
- **Importação de saldo ignora SKU sem estoque** (quantidade ≤ 0): não entra no snapshot nem gera
  erro/aviso, só é contada como "Ignoradas (sem saldo)" (23/10).
- **Detalhe da auditoria** (22–23/10): card **Próximos passos** para quem conduz (áreas → equipe →
  agendar → saldo → iniciar → finalizar contagem → divergências → encerramento), com o passo atual
  em destaque e um pop-up a cada passo concluído; os setores passaram a ser abertos por
  **Abrir contagem**; quem é só Auditor não vê os cards de snapshot, contagem, checklist e
  informações; a trilha de 5 etapas saiu do topo do detalhe, do encerramento e dos setores. Em
  **Setores**, o botão "Voltar à auditoria" foi para o cartão de status.
- **Nomes de tela.** "Prioridades de hoje" passou a se chamar **Alertas** (rota `/prioridades`
  mantida, 22/10). A tela "Não Conformidades" passou a se chamar **Conformidade** no menu e no
  título (rota `/nao-conformidades` mantida), com os filtros num botão que abre uma gaveta
  (23/10).
- **Central.** Administrador e Diretoria veem o card **Desempenho dos gestores** (uma linha por
  Gestor de Auditoria, mesmos números da tela da equipe); o Gestor de Auditoria segue vendo a
  própria equipe (22/10).
- **Barra lateral plana** (22/10): todos os grupos visíveis ao mesmo tempo, com título de seção —
  substitui o menu em dois níveis do redesenho de 16/10.
- **Miúdos:** erro de validação lista os campos com problema; Service Worker busca o shell
  revalidando com o servidor (`cache: no-cache`); câmera ao vivo no pop-up da foto obrigatória de
  produto sem SKU (também no computador).

---

### Setores, jornada do auditor, encerramento e painéis (29/10 a 04/11/2026) — o que foi feito

Tudo abaixo está na `main`, com o commit indicado. As migrations novas vão de `1700000041` a
`1700000047`.

- **Central executiva** (29/10, `7678104`). A `/central` virou um cockpit com 6 KPIs (conformidade
  SKU, não conformidades críticas, cumprimento do plano, atrasadas, impacto financeiro, tratativas
  concluídas) e os blocos Execução do Plano, Qualidade, Impacto Financeiro, Evolução com abas e
  Resumo Operacional. Saíram "Onde agir", Tendências e o comparativo de equipe. A RN-39 segue
  revogada: o KPI conta tratativas concluídas, sem prazo. Em 30/10 (`c98302e`), "Tempo médio de
  auditoria" passou a medir o tempo ativo dos auditores por auditoria finalizada, e não o calendário
  entre abrir e fechar.
- **Leituras duplicadas, perdidas ou no setor errado** (29/10, `2f81011`). A câmera só reconta o
  mesmo código depois de ele sair do quadro por 1 s; cada lote sobe com o setor das próprias
  leituras; pausa feita em outro aparelho não trava mais o envio.
- **Setores atribuídos** (30/10, `eb643bd`, RN-46, migration `1700000041`). O Gestor cadastra os
  setores e quem conta cada um, com vários auditores por setor e vários setores por auditor. A parte
  de cada auditor fica em `auditoria_area_auditores`, e o setor fecha quando todas as partes ativas
  fecham. "Loja (geral)" fica oculta e não recebe leitura. A troca de auditor depois do início exige
  motivo, finalizar com setor aberto exige confirmação e a recontagem vai para os setores onde a SKU
  foi bipada. As auditorias anteriores terminam no modelo antigo.
- **"Minhas auditorias"** (30/10, `fd9e8d8`). É a tela inicial do Auditor (`/minhas-auditorias`,
  `GET /auditorias/minhas`): a auditoria de hoje em destaque com um botão, as atrasadas e as próximas,
  sem saldo, custo nem divergência (contagem cega). O protótipo dos fluxos aprovado antes da
  implementação fica em `/mockups/fluxo`.
- **Pausa pessoal** (30/10, `b6a32d6`, migration `1700000042`). "Pausar" do auditor pausa só ele
  (`POST`/`DELETE /auditorias/:id/contagem/minha-pausa`, tabela `auditoria_pausas_pessoais`), os
  colegas continuam contando e o tempo parado é descontado em Meu Desempenho. Pausar a auditoria
  inteira passou a ser só do Gestor: `auditoria.pausar` saiu do perfil Auditor.
- **Fluxo do Auditor** (30/10, `6145735`, `ce7d7f0`, `d878344`). Bipe sonoro com botão para desligar,
  progresso por setor, desfazer em qualquer leitura, terminar o setor em um toque, tela "Sua parte
  terminou" e lista de recontagem por setor (`GET /auditorias/:id/contagem/recontagem`, só nome e
  código, RN-17). Também foi corrigido um vazamento: a resposta de iniciar ou terminar setor devolvia
  ao Auditor todos os setores da auditoria.
- **Fluxo do Gestor** (30/10, `328fdf8`, `d95c760`, `a3d56a2`, `82e9317`, `ffe37e5`). Nova auditoria
  cadastra setores e auditores; o detalhe ficou sem pop-up, com trocar auditor nos setores e a pausa
  geral em Mais ações; a importação termina com o botão Iniciar contagem; há prévia da recontagem
  por setor; e os Alertas trazem as tarefas do Gestor (decidir recontagem, justificativas, aprovação)
  com botão direto.
- **Encerramento com avaliação em lote** (30/10, `a828bf1`, `f5779c4`).
  `POST /auditorias/:id/justificativas/avaliar-lote` aprova ou reprova até 200 justificativas de uma
  vez, e reprovar exige parecer. A fila aparece no encerramento e nos Alertas, com a justificativa
  antes do botão e um só CTA na tela.
- **Cancelamento até a aprovação** (30/10, `cc05e39`). A máquina de estados passou a aceitar
  `CANCELADA` a partir de `CONTAGEM_FINALIZADA`, `EM_RECONTAGEM`, `EM_ANALISE`,
  `AGUARDANDO_JUSTIFICATIVA` e `AGUARDANDO_APROVACAO`, além dos status que já aceitavam, sempre com
  motivo. O botão fica sempre à vista. `FINALIZADA` continua sem cancelamento.
- **Redesenho da tela Indicadores** (30/10, `13f9fc9`). A grade de 13 blocos deu lugar a cinco KPIs
  fixos e quatro abas: Visão geral, Financeiro, Causas e Rede. O período dos chips vale para KPIs,
  gráficos, ranking e evolução; os demais filtros ficam numa gaveta. O dashboard executivo ganhou
  `conformidade_por_marca` e `conformidade_por_uf`, e o ranking de lojas as ordenações
  `conformidade_asc`/`_desc`. O mockup continua em `/mockups/indicadores`.
- **Setores livres** (03/11, `e6c591e`, `74e9e9e`, RN-47, migration `1700000043`). Em toda auditoria
  nova o cadastro não exige setor nem equipe por setor: quem conta cria o setor na hora, com os nomes
  já usados na loja como sugestão, e bipa em qualquer setor. Criar setor exige conexão. O setor é
  aberto só dentro da equipe: quem apenas alcança a loja pelo escopo recebe `403`, trava acrescentada
  na revisão de segurança do próprio recurso.
- **Contagem visual configurável** (03/11, `7246e4e`, migration `1700000044`). O parâmetro
  `visual_count.max_itens_por_foto` existia e aparecia em Configurações, mas nenhuma linha do backend
  o lia. Agora vale de verdade: padrão 50, por rede, regional, loja ou auditoria, congelado no início,
  com teto absoluto de 100 no schema e no `CHECK`.
- **Coluna e linha, recontagem por edição, mapeamento e horários reais** (04/11, `e12dd0a`, RN-48 e
  RN-49, migrations `1700000045` e `1700000046`). Nas auditorias com `setores_livres`, o setor é a
  coluna, com linha opcional. Não há nova rodada de bipagem: a recontagem é a edição da quantidade na
  tela de divergências (`PUT /auditorias/:id/itens/:produtoId/quantidade`), gravada em
  `auditoria_ajustes_quantidade` sem mexer nas leituras, e o Auditor passa a ver as divergências
  depois da contagem. Com a auditoria finalizada, `GET /auditorias/:id/mapeamento.xlsx` entrega a
  planilha sku/auditor/coluna/linha. O horário previsto saiu do cadastro; o cartão "Horários" mostra
  os horários reais de cada etapa, setor e pessoa. As permissões `auditoria.setor_gerir` e
  `auditoria.ajustar_quantidade` exigem `npm run seed`.
- **Gestor também conta** (04/11, `b76706c`). Botão Contar sempre à vista no detalhe; o Gestor com
  `auditoria.finalizar_contagem` que não está na equipe entra como GESTOR ao começar a contar, com
  registro na trilha. Auditor de fora continua barrado.
- **Mapeamento com saldo e divergência** (06/11, RN-49 item 4). `GET /auditorias/:id/mapeamento` e a
  tela `/auditorias/:id/mapeamento` (três visões: por SKU, setor e auditor) mostram, por SKU, o saldo
  importado, o total bipado, a divergência do resultado apurado e quem bipou em que coluna e linha. O
  botão **Exportar** baixa a **planilha de gerenciamento** (XLSX), que substituiu a de 4 colunas
  (sku/auditor/coluna/linha): total da auditoria no topo com faltas e sobras separadas, e um bloco
  SKU → auditor → setor em linhas agrupáveis. Sem migration; o botão "Baixar mapeamento (Excel)" do
  detalhe virou o link "Ver mapeamento".
- **EAN de 14 dígitos** (04/11, `af1afc3`, RN-10). Na importação de SKUs e na de saldo, código de 14
  dígitos com zero na frente (ou de 13, se o Excel comeu o zero) e dígito verificador correto vale
  como SKU e código de barras de 13 dígitos, sem depender de prefixo na loja. SKU já cadastrada
  ganha o código ao reimportar.
- **Finalizar com leituras pendentes em setores livres** (04/11, `b813caa`, RN-14). Com `setores_livres`, código não reconhecido
  não bloqueia encerrar a contagem, e o parâmetro `contagem.bloquear_finalizacao_com_pendencias` deixa
  de valer para essas auditorias. A quantidade fica na trilha, a confirmação avisa e as leituras
  seguem na fila de pendências, a tratar antes de fechar a auditoria (RN-30). Continua bloqueando a
  leitura que ainda não subiu do aparelho de quem encerra (`SYNC_PENDENTE`). As auditorias anteriores
  seguem o parâmetro.
- **Foto, observação ou sugestão para código sem cadastro** (04/11, `b813caa`, RN-10). A foto deixa de ser a única saída: o aviso
  só libera a próxima bipagem com ao menos uma das três. Migration `1700000047`, tabela
  `auditoria_leitura_notas` (uma nota por leitura) e `POST /auditorias/:id/contagem/scans/:clientUuid/nota`,
  só para quem bipou e com produto ativo da loja. Sugerir não vincula: na fila de pendências o gestor
  usa **Confirmar sugestão**, porque um vínculo errado somaria estoque no produto errado.
- **Lista de produtos e importação sem novidade** (04/11, `6fdcfa2`). A lista de produtos traz os
  ativos primeiro, com cursor pelas duas chaves da ordenação, e a importação de SKUs avisa, sem tom
  de erro, quando o arquivo já está todo no catálogo.

**Antes destas, sem registro aqui até agora** (16/10): o diretório executivo de Equipes, com cards de
carga de trabalho por gestor (`1e985ba`), e a retirada do acesso da Diretoria a Cadastros, com os
filtros vindos de rotas sem esse requisito (`b98da6a`).

### De 05/11 a 03/12/2026 — o que foi feito

Resumo por tema, com o commit. O detalhe das regras está em `docs/04-regras-de-negocio.md` (RN-50 a
RN-69) e o das telas nos manuais. As migrations novas vão de `1700000048` a `1700000066` (66 no total).

- **Catálogo e produtos.** SKU única em todas as lojas (`f37b411`); apagar todas as SKUs da loja, RN-50
  (`ca31234`); excluir libera o código de barras (`d3cd715`); importação do catálogo leva a planilha
  inteira, com estoque zero e negativo (`d7d22f2`) e a categoria, RN-65 (`fa3e50b`); SKU curta digitada
  acha o EAN que a contém (`91bc0f7`); SKU e EAN do mesmo item em dois produtos, RN-56 (`bd9708b`).
- **Saldo e ERP externo.** Worker que importa o saldo do ERP e o worker que o atende
  (`c6973a4`, `7c8827c`, `7a2664f`); planilha de lançamento para o ERP ao finalizar (`73e4de9`).
  O saldo voltou a ser importado **antes** de iniciar a contagem (`913a1f1`; RN-54 revogada).
- **Fluxo da auditoria.** Sem justificativa nem aprovação: contagem, recontagem e "Finalizar auditoria",
  RN-57 (`5119d53`); o Auditor conduz a auditoria como o Gestor, RN-58 (`ce84a90`); setor ou caixa novo
  sobe para o topo, próxima caixa e próximo setor, RN-59/61/62; nome único do setor, RN-63 (`fd64aa0`);
  apagar setor com leituras, RN-64; recontagem direto do Mapeamento, RN-60; autocadastro criado e
  retirado, RN-55 (`28547ab`, `78b57f2`); motivos opcionais, RN-66 (`33ab7d8`).
- **Mapeamento.** Saldo, bipado, divergência e quem bipou onde, na tela e na planilha (`5fd45a7`); sai a
  partir do fim da contagem, parcial até finalizar (`a58bc53`).
- **Divergências.** Filtro e PDF por categoria, recontagem pelo total na coluna Lido (`2271bd4`); clicar
  na linha abre a edição da quantidade (`963b1e9`); ajustar não refaz a tela (`b50b494`).
- **Usuários.** Gestor de Auditoria e Auditor também cadastram usuários e surge o perfil Ajudante, RN-67
  (`6d8fc32`, `a9b6d29`); apagar todo o histórico de auditorias, só Administrador, RN-68 (`c59241b`).
- **Indicadores e Equipes.** Conformidade por loja, por categoria e com a etiqueta LJ/VD/HB
  (`b524dc2`, `6b8b9ff`); **conformidade e acuracidade por unidades**, RN-23, migration `1700000066`
  (`ac3e34e`); aba Equipes com nota, selo e atividade, RN-69 (`385141c`, `33a9f90`); **página da pessoa**
  com desempenho completo e os erros de contagem — bips estornados, código não encontrado, ajustes na
  recontagem e divergências das auditorias dele (`e000e86`); gráficos de evolução desde a primeira
  auditoria finalizada (`037497b`).
- **E-mails e notificações.** Tela de Envios, pacotes por perfil e layout novo (`1597d31`); regras de
  envio por subgrupo (`ed4c1c6`); trava de endereço de teste, no máximo um aviso de falha por canal por
  hora, Admin como destinatário de "Auditoria agendada" e parâmetro `notificacao.avisar_autor`
  (`9c96dab`); **avisos identificam a auditoria pelo código da loja**, não pelo número (`015e4a0`).
  Passo a passo de produção em `docs/notificacoes/smtp.md`.
- **Interface (02 e 03/12/2026, skill ui-ux-pro-max, marca mantida).** Em seis fases: texto com no mínimo
  12px, inclusive dentro de gráficos SVG (`e1899ba`, `f8ef929`); tabelas com títulos numéricos
  alinhados aos valores, hover só com mouse e linhas clicáveis de 44px no toque (`fc366a5`); dica e erro
  ligados ao campo, foco no primeiro campo com erro e confirmação com foco em Cancelar (`fb16995`);
  altura dinâmica `dvh` no celular (`564b4d2`); carregamento anunciado como status (`a7139ac`); botões
  de voltar destacados na cor primária (`6b9a35b`). Convenções em `docs/design-system.md`.

### De 04 a 10/12/2026 — o que foi feito

Resumo por tema; a regra de cada item está em `docs/04-regras-de-negocio.md` (RN-70 e RN-71) e o
contrato em `docs/05-api.md`. São 70 migrations (as novas: `1700000067` a `1700000070`).

- **Contagem cega.** O Auditor vê só o número de SKUs do saldo, nunca unidades, custo ou preço
  (`ad06632`); as ocorrências da importação (`f8a7854`), o resultado completo, o relatório e a
  timeline da auditoria (`20e404d`, `3dabd4c`) respondem 403 ao auditor cego durante a contagem e a
  recontagem.
- **Uma pessoa só (RN-71).** `conduzir_sozinho` na criação e "Eu mesmo conduzo a contagem" no
  assistente (`f337cde`); o desempenho credita quem tem os dois papéis uma vez (`e6227a1`).
- **Offline e leituras recusadas (RN-70).** Fila com dono por usuário, shell no Service Worker,
  painel e setores que reabrem sem rede, refresh transitório sem derrubar a sessão (`d634cfe`,
  `b1c8305`, `3140512`); leitura recusada sobe como pendência do gestor (`6ff52d4`, `5888a3f`,
  migration `1700000068`).
- **Conformidade em unidades (RN-23).** Uma só definição SQL em todas as fontes: histórico da loja,
  ranking, Desempenho e Equipes (`d0c0548`, `76c5a00`); `periodo_fim` inclui o dia final inteiro
  (`c266057`).
- **Segurança.** Access token revalidado a cada requisição (`5956f43`, `ae17cde`); senha provisória
  imposta pelo servidor (`47f8d30`); bloqueio e atraso de login por e-mail somando os IPs, sem
  enumeração de conta (`95bd767`, `00613b7`); diretório de usuários restrito a quem não administra
  (`91f6d53`); imutabilidade por trigger da auditoria finalizada e do snapshot (migration
  `1700000069`, `c5667b9`); índices parciais nas FKs de usuário (migration `1700000070`, R-25).
- **Validação e importação.** Data inexistente, id acima de BIGINT, quantidade com mais de 4 casas e
  texto acima de 2000 caracteres dão 400 em vez de 500 (`b28a775`, `700bd8f`, `d64f3d5`, `325b85f`);
  upload confere o tamanho real descompactado e o diretório do zip (`2fd014b`, `720abaf`); CSV
  exportado neutraliza fórmula (`d915d55`); importação de saldo trata separador decimal, notação
  científica e valores acima da coluna, e confere a soma contra o snapshot (`60c222f`, `4a3f54f`,
  `c92bd64`); a sessão de importação de SKUs tem dono e expira em 24 h (`2401c69`).
- **Fluxo.** PREPARANDO não volta a AGENDADA (`f7818dd`); só analisa a partir de
  CONTAGEM_FINALIZADA (`1ec3ee2`); a nota da leitura sem cadastro aceita o produto sugerido
  (`a96baa6`).
- **Notificações.** O e-mail de auditoria finalizada vira relatório do resultado, com PDF anexado
  (`28b7e0d`).
- **Interface.** Valores de KPI quebram linha em vez de vazar do cartão, grades de KPI em uma coluna
  abaixo de 400 px e tokens de texto com contraste 4,5:1 (`0583041`, `7ed398d`).

## Cronograma consolidado

| Fase | Duração | Acumulado |
|---|---|---|
| 0 — Fundação | 2 d | 2 d |
| 1 — Acesso | 4 d | 6 d |
| 2 — Cadastros e importação | 6 d | 12 d |
| 3 — Contagem cega e offline | 8 d | 20 d |
| 4 — Cálculo e recontagem | 6 d | 26 d |
| 5 — Tratativa e encerramento | 5 d | 31 d |
| 6 — Indicadores e relatórios | 6 d | 37 d |
| 7 — Endurecimento | 5 d | 42 d |

**~42 dias úteis (≈8–9 semanas)** até produção com loja piloto.

**Primeiro marco utilizável (MVP operacional):** fim da Fase 5, ~31 dias úteis — já permite
executar uma auditoria real de ponta a ponta, sem dashboards executivos.

**Situação em 29/10/2026:** Fases 0 a 6 implementadas; Fase 7 com tudo o que é código entregue,
faltando o restore testado de ponta a ponta (R-18) e o piloto em loja real (atividade operacional
da empresa). A Fase 8+ segue como backlog aberto — ver a tabela da seção.

**Situação em 04/11/2026:** Fases 0 a 6 implementadas. A Fase 7 segue com as mesmas duas pendências
(R-18 e piloto em loja real). Na Fase 8+, a Central executiva foi entregue e os itens de 30/10 a
04/11/2026 estão registrados acima. São 47 migrations.

**Situação em 03/12/2026:** as Fases 0 a 6 seguem implementadas e a Fase 7 com as mesmas duas pendências
(R-18 e piloto em loja real). A Fase 8+ recebeu os itens de 05/11 a 03/12 registrados acima. São 66 migrations.

**Situação em 10/12/2026:** as Fases 0 a 6 seguem implementadas e a Fase 7 com as mesmas duas pendências
(R-18 e piloto em loja real). Entre 04 e 10/12 a Fase 8+ recebeu o endurecimento e as correções
registradas em "De 04 a 10/12/2026". São 70 migrations (até `1700000070`).
