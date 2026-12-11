# 06 — Estrutura de Pastas

> Atualizado em 05/11/2026 contra o código; o que veio depois está na última seção ("Acrescentado entre 05/11 e 10/12/2026"). O sistema hoje se chama **StockLens**; a pasta do
> repositório, o banco (`stocklens`) e os nomes de pacote (`stocklens-*`) mantiveram o nome
> antigo de propósito. ✔ marca o que foi acrescentado depois do planejamento original.

```
stocklens/
├── docker-compose.yml           # único arquivo para dev/prod — a diferença é o build arg BUILD_TARGET.
│                                # Serviços: postgres, backend, frontend; opcionais por profile:
│                                # evolution + evolution-db-init (`--profile whatsapp`), mailpit (`--profile dev-mail`)
├── docker-compose.prod.yml      ✔ overlay de produção — soma à base, não substitui. Desde 19/10/2026:
│                                # frontend na rede externa stocklens_proxy (TLS termina no proxy de borda),
│                                # backend/postgres só na rede-inventario, sem portas publicadas
├── docker-compose.override.yml  # LOCAL, não versionado — publica o Postgres do container em 127.0.0.1:5433
│                                # (o container stocklens_https, porta 8443, não está em compose nenhum: ver README)
├── .env.example
├── .editorconfig
├── .gitignore / .gitattributes / .dockerignore
├── README.md
├── PRODUCT.md
├── BRAND KIT EMPRESA EXEMPLO (1).pdf   # manual da marca, origem das assinaturas em frontend/assets/brand/
├── skills-lock.json
├── .claude/skills/design-system/  # kit da marca como skill (espelhado em docs/design-system.md)
├── docs/                        ← este planejamento + manuais (manual-auditor, manual-gestor),
│                                # docs/notificacoes/, docs/security/, 10-contagem-visual-ia.md,
│                                # lojas-importacao.md, usuarios-importacao.md, design-system.md, plano.html
├── arquivos/, backups/          # LOCAIS, não versionados: planilhas de carga, pacotes de deploy, cópias
├── backend/
├── frontend/
└── db/
```

---

## Backend

```
backend/
├── Dockerfile
├── docker-entrypoint.sh           # aplica migrations + seeds (exceto SKIP_SEED=true) e sobe a API
├── package.json
├── eslint.config.js
├── scripts/                       ✔ testes manuais de canal: notificacao-testar-email.mjs,
│                                  #   notificacao-testar-whatsapp.mjs, evolution-instancia.mjs
├── src/
│   ├── server.js                  # bootstrap: conecta no banco, liga os pollers, sobe HTTP, graceful shutdown
│   ├── app.js                     # monta Express, helmet/cors, trust proxy (TRUST_PROXY_HOPS), rotas, error handler
│   │
│   ├── config/
│   │   ├── env.js                 # valida TODAS as env vars com zod no boot; falha rápido
│   │   ├── database.js            # pg.Pool + helpers withTransaction / withAdvisoryLock; statement_timeout
│   │   ├── logger.js              # pino + request_id via AsyncLocalStorage
│   │   ├── storage.js             # abstração de arquivos — hoje só o driver local (S3 ainda não implementado)
│   │   ├── parametros.js          ✔ CHAVES e valores padrão de todos os parâmetros (fonte do seed 03)
│   │   └── constants.js           # enums espelhando o banco, PERM, PERFIS, PERMISSOES_POR_PERFIL,
│   │                              # vocabulário da trilha (MODULOS_LOG, ROTULO_ACAO_LOG)
│   │
│   ├── jobs/                      ✔ setInterval no próprio processo (sem worker separado)
│   │   ├── erpPoller.js           #   ERP_POLL_ENABLED
│   │   └── notificacaoPoller.js   #   NOTIFICACAO_POLL_ENABLED — detecção (horária) + drenagem da fila (30 s)
│   │
│   ├── routes/
│   │   ├── index.js               # router raiz /api/v1 (+ GET /meta/enums)
│   │   ├── health.routes.js       # /health e /health/ready, fora de /api/v1
│   │   ├── auth.routes.js
│   │   ├── usuarios.routes.js     # inclui importação em massa de usuários
│   │   ├── cadastros.routes.js    # /lojas, /produtos, /regionais, /marcas (vários routers num arquivo)
│   │   ├── parametrizacao.routes.js # /configuracoes, /criticidades, /motivos-divergencia, /motivos-devolucao
│   │   ├── auditorias.routes.js       # inclui áreas/setores, importação, ERP, contagem (com blindCountGuard),
│   │   │                              # contagem por foto (IA), resultado, justificativas, evidências,
│   │   │                              # aprovação e reabertura — todo mundo pendura de :id de auditoria
│   │   ├── central.routes.js      ✔ /central e /central/prioridades (tela "Alertas")
│   │   ├── rede.routes.js         ✔ /nao-conformidades e /nao-conformidades/panorama (menu "Conformidade")
│   │   ├── agenda.routes.js       ✔ /agenda, /agenda/resumo, /agenda/opcoes
│   │   ├── indicadores.routes.js      ✔ define /dashboard/* e /indicadores/* juntos (inclui histórico de conformidade)
│   │   ├── relatorios.routes.js       ✔
│   │   ├── notificacoes.routes.js ✔ inbox, contador, preferências, regras, testes de canal, envios
│   │   ├── push.routes.js         ✔ chave pública VAPID e subscrições
│   │   ├── logs.routes.js         ✔ trilha de auditoria, só leitura (log.visualizar)
│   │   └── desempenho.routes.js   ✔ /desempenho/meu, /metas, /feedback, /equipe, /organizacao/*
│   │
│   ├── controllers/               # HTTP puro: params → service → resposta. SEM regra de negócio.
│   │   ├── auth, usuario, usuarioImportacao, cadastro, parametrizacao
│   │   ├── auditoria, contagem, visualCount ✔, resultado, erp ✔
│   │   ├── tratativa.controller.js     ✔ justificativas, evidências, validação manual (RN-27/28/20)
│   │   ├── encerramento.controller.js  ✔ análise → aprovação → encerramento, reabertura (RN-30..33)
│   │   ├── indicadores.controller.js   ✔ dashboard, rankings, evolução, refresh manual (Fase 6)
│   │   ├── relatorios.controller.js    ✔ relatório final + exports XLSX/CSV/PDF
│   │   ├── central ✔, rede ✔, agenda ✔, desempenho ✔, jornada ✔
│   │   └── notificacao ✔, notificacaoRegra ✔, push ✔, auditLog ✔
│   │                                   # (todos no padrão <nome>.controller.js)
│   │
│   ├── services/                  # ONDE VIVE A REGRA DE NEGÓCIO
│   │   ├── auth/
│   │   │   ├── authService.js
│   │   │   ├── tokenService.js
│   │   │   └── permissaoService.js     # permissões + escopo: resolverEscopo, filtroEscopoSql, podeAcessarLoja
│   │   ├── auditoria/
│   │   │   ├── auditoriaService.js
│   │   │   ├── cicloVidaService.js     # agendar/iniciar/cancelar/pendências
│   │   │   ├── setoresService.js       ✔ setores atribuídos e livres (RN-46 a RN-48); ehSetorLivre
│   │   │   ├── statusMachine.js        # RN: única porta de mudança de status
│   │   │   ├── guards.js               # funções puras de pré-condição
│   │   │   ├── recontagemService.js    # RN-17/19 — geração da recontagem
│   │   │   ├── analiseService.js       ✔ EM_ANALISE → AGUARDANDO_JUSTIFICATIVA/APROVACAO
│   │   │   ├── aprovacaoService.js     ✔ etapas configuráveis, devolução, RN-31 no último passo
│   │   │   ├── encerramentoService.js  ✔ RN-30/31 — checklist + fechamento transacional
│   │   │   └── reaberturaService.js    ✔ RN-33
│   │   ├── importacao/                 # saldo da auditoria
│   │   │   ├── importacaoService.js    # RN-03 — validar e aplicar em duas fases; gera o snapshot
│   │   │   ├── parserCsv.js
│   │   │   ├── parserXlsx.js           # streaming + fallback em memória até 8 MB (bug do exceljs)
│   │   │   ├── planilhaPadrao.js       ✔ um layout só para saldo e SKUs por loja
│   │   │   ├── casarTextoLivre.js      ✔ casa texto de planilha com cadastro real, sem adivinhar
│   │   │   ├── mapeamentoService.js    # RN-01
│   │   │   └── validacaoService.js     # RN-03
│   │   ├── cadastro/                   ✔
│   │   │   ├── lojaService.js, lojaValidator.js, basicosService.js (regionais/marcas), usuarioVinculado.js
│   │   │   ├── produtoService.js, colunasProduto.js, importacaoProdutoService.js   # SKUs (catálogo único)
│   │   │   └── importacao/             # importação de lojas (planilhas comercial e de PDVs)
│   │   │       └── colunasLoja, importacaoLojaService, modeloImportacaoLoja,
│   │   │           relatorioImportacaoLoja, validadorLinhasLoja
│   │   ├── usuario/                    ✔
│   │   │   ├── usuarioService.js
│   │   │   └── importacao/             # importação em massa de usuários (colunas, perfis, modelo, relatórios)
│   │   ├── contagem/
│   │   │   ├── contagemService.js
│   │   │   ├── scanService.js          # RN-09/10/11/13 — bulk + idempotência
│   │   │   ├── resolvedorCodigo.js     # RN-10 — funções puras; inclui SKU embutida no EAN pelo prefixo da loja
│   │   │   ├── catalogoService.js      # catálogo offline + ETag
│   │   │   ├── setorSequencia.js       ✔ regra de sequência da contagem por setores
│   │   │   ├── pausaPessoalService.js  ✔ pausa de um auditor, sem travar os colegas
│   │   │   ├── recontagemListaService.js ✔ o que recontar nos setores do auditor
│   │   │   └── VisualCountingService.js ✔ contagem visual por IA (docs/10-contagem-visual-ia.md)
│   │   ├── ia/
│   │   │   └── AIVisualCountProvider.js ✔ único ponto que importa o SDK `openai`
│   │   ├── calculo/                    # FUNÇÕES PURAS — o coração testável
│   │   │   ├── consenso.js                 # RN-18/20 — qual contagem vale
│   │   │   ├── classificador.js            # RN-16/17/19
│   │   │   ├── criticidade.js              # RN-22 (faixas congeladas)
│   │   │   ├── acuracidade.js              # RN-23/24/25
│   │   │   ├── tendencia.js            ✔ regressão linear p/ evolução de loja (Fase 6)
│   │   │   ├── conformidade.js, insightsConformidade.js  ✔ histórico de conformidade da loja
│   │   │   ├── jornada.js, complexidade.js, qualidade.js, metas.js, ranking.js  ✔ Meu Desempenho (Fase 9)
│   │   │   ├── agenda.js               ✔ situação derivada da Agenda (RN-42)
│   │   │   ├── periodo.js, recorte.js  ✔ filtro de período e recorte comum às telas de rede
│   │   │   ├── movimentacaoService.js      # RN-15  (exceções à pureza: tocam banco)
│   │   │   └── resultadoService.js         # orquestra e persiste
│   │   ├── tratativa/
│   │   │   ├── justificativaService.js ✔ RN-27/29
│   │   │   ├── evidenciaService.js     ✔ RN-28 — SHA-256, storage abstraction, soft delete
│   │   │   └── naoConformidadeService.js ✔ leitura de rede da tela Conformidade
│   │   ├── central/                    ✔ Central de Auditoria e Alertas
│   │   │   ├── centralService.js, filaService.js
│   │   │   ├── prioridades.js, saudeLoja.js, comparacao.js, granularidade.js, comuns.js  # puras
│   │   │   └── blocosExecutivos.js     # blocos do cockpit executivo da Central
│   │   ├── agenda/agendaService.js     ✔
│   │   ├── desempenho/                 ✔ desempenhoService, equipeService, organizacaoService,
│   │   │                              # jornadaService, metaService, feedbackService, insights
│   │   ├── indicadores/
│   │   │   ├── dashboardService.js     ✔ executivo + distribuições (classificação/criticidade/motivo)
│   │   │   ├── rankingService.js       ✔ lojas, produtos (5 tipos: perda/falta/sobra/
│   │   │   │                          # reincidencia/risco), evolução de loja. Reincidência
│   │   │   │                          # (RN-26) e score de risco (seção 29, Fase 8+) não
│   │   │   │                          # ganharam service próprio: são consultas em
│   │   │   │                          # painelIndicadores.repository.js, consumidas por
│   │   │   │                          # rankingService.produtos(tipo=...)
│   │   │   └── historicoConformidadeService.js ✔ seção 32-B
│   │   ├── notificacao/                ✔ motor de notificações (docs/notificacoes/)
│   │   │   ├── catalogoEventos.js + catalogo/{auditoria,estoque,usuario,sistema,comuns}.js
│   │   │   ├── eventoService, notificacaoService, destinatarioService, regraService, preferenciaService
│   │   │   ├── canalWorker.js          # drena notificacao_envios
│   │   │   ├── emailDriver.js, whatsappDriver.js
│   │   │   ├── drivers/{mock,http,smtp,whatsappMock,whatsappHttp,whatsappEvolution}Driver.js
│   │   │   ├── templates/layoutEmail.js
│   │   │   └── chaveDedupe, contextoAuditoria, contextoSeguro, telefone, urlPublica
│   │   ├── push/pushService.js         ✔ push web (VAPID)
│   │   ├── erp/                        ✔ erpDriver + drivers/{mock,http}, erpSaldoService, erpMovimentacaoService
│   │   ├── cache/                      ✔ cacheService + drivers/{memory,redis}
│   │   ├── log/auditLogService.js      ✔ consulta da trilha (a gravação continua em cada service)
│   │   ├── parametrizacao/parametrizacaoService.js  # faixas de criticidade e motivos
│   │   ├── relatorios/
│   │   │   ├── relatorioAuditoriaService.js  ✔ monta o JSON completo + exportação em rede
│   │   │   ├── mapeamentoService.js    ✔ mapeamento (saldo, bipado, divergência, quem bipou onde) e a planilha de gerenciamento (RN-49)
│   │   │   └── exportadores/
│   │   │       ├── xlsx.js             ✔ exceljs — relatório multi-aba e export de divergências
│   │   │       ├── csv.js              ✔ separador `;`, com escape
│   │   │       └── pdf.js              ✔ pdfkit — identidade visual, tabela própria
│   │   │                              # com paginação manual (Fase 8+, seção 39)
│   │   └── config/
│   │       └── configService.js        # resolução hierárquica + cache
│   │
│   ├── repositories/              # SÓ SQL. Sem regra de negócio, sem HTTP.
│   │   ├── base/paginacao.js      # keyset pagination com cursor opaco (base64url)
│   │   ├── usuario, perfil, refreshToken, usuarioImportacao
│   │   ├── loja, lojaImportacao, cadastrosBasicos, produto, importacaoProduto
│   │   ├── configuracao, parametrizacao
│   │   ├── auditoria.repository.js
│   │   ├── importacao, importacaoMapeamento, snapshot   # snapshot: INSERT ... FROM UNNEST em lote
│   │   ├── contagem.repository.js      # contagens + agregado + progresso (RN-08)
│   │   ├── catalogo.repository.js      # catálogo offline, sem custo nem saldo
│   │   ├── scan.repository.js          # bulk insert + upsert de agregados
│   │   ├── iaAnalise.repository.js     ✔ análises da contagem por foto
│   │   ├── pausaPessoal.repository.js  ✔
│   │   ├── movimentacao, erpSincronizacao  ✔
│   │   ├── resultado.repository.js
│   │   ├── justificativa, evidencia, aprovacao, reabertura   ✔
│   │   ├── naoConformidade.repository.js ✔
│   │   ├── indicador.repository.js     ✔ materializa por UPSERT (RN-31) — 1 auditoria por vez
│   │   ├── painelIndicadores.repository.js  ✔ dashboard/rankings/evolução — consultas ENTRE
│   │   │                              # auditorias, sempre com o filtro de escopo (RN-35) recebido
│   │   │                              # de fora (mesmo padrão de auditoriaRepo.listar)
│   │   ├── central, agenda            ✔
│   │   ├── desempenho, jornada, meta, feedback  ✔
│   │   ├── notificacao, notificacaoEnvio, notificacaoPreferencia, notificacaoRegra, pushSubscricao  ✔
│   │   └── auditLog.repository.js      # a única porta de gravação de audit_logs
│   │                                   # (todos no padrão <nome>.repository.js)
│   │
│   ├── middlewares/
│   │   ├── authenticate.js         # valida JWT
│   │   ├── authorize.js            # authorize / authorizeTodas / exigirPerfil; nega e grava em audit_logs
│   │   ├── blindCountGuard.js      # RN-07: varre a resposta das rotas de contagem atrás de campo proibido
│   │   ├── validate.js             # aplica schema zod
│   │   ├── rateLimit.js            # padrão + login por IP, refresh, upload, IA
│   │   ├── requestContext.js       # request_id, usuario, ip
│   │   ├── upload.js               # multer + validação de mime/tamanho/assinatura do arquivo
│   │   ├── notFound.js
│   │   └── errorHandler.js         # tradução centralizada erro → HTTP
│   │   # Não existem (previstos no planejamento): scopeGuard.js — o escopo é aplicado
│   │   # pelos services via permissaoService.filtroEscopoSql —, e auditLog.js — cada
│   │   # service grava a própria entrada na trilha.
│   │
│   ├── validators/                 # schemas zod por recurso: auth, usuario, usuarioImportacao,
│   │                               # cadastro, auditoria, contagem, visualCount, resultado,
│   │                               # tratativa, indicadores, relatorios, rede, agenda, desempenho,
│   │                               # notificacao, push, erp, auditLog, comum (<nome>.schema.js)
│   │
│   ├── serializers/                # DTOs — o que SAI da API
│   │   ├── contagem.serializer.js       # RN-07: whitelist explícita de campos
│   │   └── auditoria, resultado, tratativa, cadastro, usuario, agenda, auditLog, visualCount
│   │
│   ├── errors/
│   │   ├── AppError.js             # AppError + ValidationError, NaoAutenticadoError, NaoAutorizadoError,
│   │   │                           # NaoEncontradoError, ConflitoError, RegraNegocioError,
│   │   │                           # ServicoExternoError, TransicaoInvalidaError, ErroPermanenteEnvioError
│   │   └── zodMensagens.js         ✔ mensagens do zod em português de usuário final
│   │
│   └── utils/
│       ├── decimal.js, numero.js   # aritmética decimal segura; número de planilha
│       ├── hash.js, senha.js, cnpj.js, uf.js, duracao.js, asyncHandler.js
│       ├── codigoBarras.js         ✔ dígito verificador GS1; EAN de 14 dígitos com zero vira 13
│       ├── prefixosEan.js          ✔ SKU embutida no EAN pelo prefixo da loja (espelho no frontend)
│       ├── limitesImportacao.js    ✔ teto de linhas + defesa contra zip bomb
│       ├── assinaturaArquivo.js    ✔ confere a assinatura binária do upload
│       ├── normalizacaoPlanilha.js, camposExtrasLoja.js
│       └── pushEndpoint.js         ✔ allowlist de hosts de push (anti-SSRF)
│
└── test/
    ├── setup.js, limpeza.js, utils/
    ├── unit/                       # calculo/ (RN-15..RN-25 — a bateria mais importante), auditoria/
    │                               # (statusMachine), auth/, cache/, central/, contagem/ (inclui
    │                               # blindCountGuard), desempenho/, importacao/, notificacao/,
    │                               # usuario/, utils/, agenda/, prefixosEan, seguranca
    └── integration/                # fetch real contra servidor + banco de teste, sem mocks
        ├── auditoria.test.js      # ciclo de vida, participantes, áreas
        ├── contagem.test.js       # RN-07/09/10/11/13/14 — a bateria da Fase 3
        ├── resultado.test.js      # RN-15..RN-25 — da contagem à divergência
        ├── tratativa.test.js      # RN-27..34 — justificativa → evidência → aprovação →
        │                          # encerramento transacional → reabertura, de ponta a ponta
        ├── indicadores.test.js    ✔ RN-35 (escopo), rankings, reincidência, relatório (Fase 6)
        ├── validacaoManual.test.js ✔ RN-20 — item sem consenso entre 3 contagens (Fase 7)
        ├── central, rede, agenda, desempenho, historicoConformidade, auditLog  ✔
        ├── notificacao*, emailTransacional, push  ✔
        ├── importacaoLoja, importacaoProduto, importacaoUsuario, planilhaPadrao  ✔
        ├── loja, regional, gestorRegional, erp, seguranca, auth  ✔
        ├── setoresAtribuidos, setoresLivresColunaLinha  ✔
        └── visualCount, visualCountDesabilitado  ✔
```

### Regras estruturais (verificadas em code review)

1. `routes/` não importa `repositories/` nem `services/` — só `controllers/` (e middlewares/validators).
2. `controllers/` não escreve SQL e não decide regra.
3. `services/` não conhece `req`/`res`.
4. `repositories/` não conhece regra nem HTTP.
5. `services/calculo/*` é **puro**: recebe dados, devolve dados, não toca banco. Isso é o que
   torna as RN-15..RN-25 testáveis sem infraestrutura. As exceções históricas são
   `movimentacaoService.js` e `resultadoService.js`, que orquestram e persistem. As regras
   puras da Central (`services/central/prioridades.js`, `saudeLoja.js`, `comparacao.js`)
   seguem o mesmo princípio.
6. Meta: nenhum arquivo acima de ~300 linhas, nenhuma função acima de ~40. **Não é cumprida
   hoje** — há arquivos de 780 a 1.560 linhas (ex.: `ContagemPage.js`, `AuditoriaDetalhePage.js`,
   `DivergenciasPage.js`, `auditoriaService.js`, `notificacao/catalogo/auditoria.js`,
   `auditorias.routes.js`, `central.repository.js`).

---

## Frontend

Sem framework e **sem build**: o `Dockerfile` copia `index.html` e `src/` como estão para o
nginx; `package.json` não tem dependências, só scripts (`dev` = `servidor-dev.js`, `check`,
`test`).

```
frontend/
├── Dockerfile                      # nginx:1.27-alpine, copia os arquivos estáticos (sem etapa de build)
├── nginx.conf                      # o que roda no container — gzip, CSP e cabeçalhos de segurança,
│                                   # proxy de /api, no-cache em /src/; também em produção (TLS fica no proxy de borda)
├── nginx.prod.conf                 # LEGADO (Fase 7) — TLS/HSTS/certbot no próprio nginx; desde 19/10/2026
│                                   # o docker-compose.prod.yml não o monta mais
├── servidor-dev.js                 ✔ servidor de dev sem Docker, zero dependências; mesmos cabeçalhos do nginx
├── scripts/checar-sintaxe.js       ✔ `npm run check`
├── package.json                    # só scripts
├── index.html                      # único HTML (SPA); carrega todos os CSS
├── manifest.webmanifest
├── icon-192.png, icon-512.png, icon-maskable-512.png  ✔ Fase 8+
├── favicon.svg, favicon-32.png, favicon-64.png        ✔
├── assets/brand/assinatura-{principal,reduzida,secundaria}.svg  ✔ logos do Brand Kit
├── service-worker.js               ✔ Fase 8+ — só o shell (HTML/CSS/JS, network-first com
│                                    cache: 'no-cache') e o recebimento de push; nunca toca /api/
├── test/                           ✔ `npm test` — lógica pura: decodificadorEan, leituraCodigo, filtroRepeticao,
│                                    navegacao, prefixosEan, som, detalheHorarios, detalheSetores,
│                                    minhasAuditorias, novaAuditoriaSetores, recontagemDestinos
└── src/
    ├── main.js                     # bootstrap: registra rotas (import() dinâmico por página), sessão, SW
    │
    ├── core/
    │   ├── router.js               # History API, rotas com guards de permissão
    │   ├── store.js                # observable pub/sub (~80 linhas)
    │   └── Component.js            # classe base: render/mount/destroy/aoDestruir
    │   # eventBus.js e i18n.js, previstos no planejamento, não existem
    │
    ├── services/
    │   ├── http.js                 # fetch + auth + refresh automático + retry/backoff
    │   ├── sessao.js               # sessão, permissões, pode()
    │   ├── inicio.js               # tela inicial por perfil
    │   ├── erros.js                # mensagem de erro para a tela (lista campos inválidos)
    │   ├── notificacoesBus.js      ✔ contador do sino entre componentes
    │   ├── som.js                  ✔ bipes da contagem (outro bipe para código não reconhecido)
    │   ├── push.js                 ✔ Fase 8+ — inscrever/cancelar push web (chamado por AppShell.js)
    │   ├── contagem/fotoSessao.js  ✔ estado da contagem por foto entre telas
    │   ├── api/
    │   │   ├── authApi, usuariosApi, cadastroApi, auditoriaApi, contagemApi, resultadoApi
    │   │   ├── tratativaApi.js     ✔ justificativas, evidências, aprovações, reaberturas (Fase 5)
    │   │   ├── indicadoresApi.js   ✔ dashboard, rankings, evolução de loja (Fase 6)
    │   │   ├── relatoriosApi.js    ✔ relatório final + download de export (blob, Fase 6)
    │   │   ├── centralApi.js       ✔ /central e /central/prioridades
    │   │   ├── redeApi.js          ✔ /nao-conformidades
    │   │   ├── agendaApi, desempenhoApi, notificacaoApi, logsApi  ✔
    │   │   └── pushApi.js          ✔ push web/VAPID (Fase 8+)
    │   └── offline/
    │       ├── db.js               # wrapper IndexedDB (stores: fila, catalogo, codigos, meta, fotos)
    │       ├── scanQueue.js        # enfileirar / listar pendentes / confirmar (remove da fila)
    │       ├── syncEngine.js       # lotes de 25 a cada 4 s, backoff, online/offline, retomada
    │       ├── fotoQueue.js        ✔ foto, observação ou sugestão do produto sem cadastro, enviadas depois da leitura
    │       └── catalogoCache.js    # catálogo de produtos da auditoria offline
    │
    ├── components/
    │   ├── layout/
    │   │   ├── AppShell.js         # topbar, barra lateral, PaginaAutenticada
    │   │   └── navegacao.js        ✔ menu declarativo (grupos com título de seção, item por permissão)
    │   ├── ui/                     # Modal, Drawer, Toast, Skeleton, Abas, Calendario (+ calendarioGrades),
    │   │                           # campos, campoIntervaloData, filtros, menuBotao, menuAcoes, interruptor, icones,
    │   │                           # Logo, Metricas, Estados, ListaReordenavel, Ajuda (botão de ajuda)
    │   ├── data/DataTable.js
    │   ├── charts/  ✔ SVG puro, sem lib (Fase 6)
    │   │   ├── svgUtil.js          # createElementNS — el() usa .className, que em SVG é
    │   │   │                       # SVGAnimatedString (só leitura); precisa de outro caminho
    │   │   └── {Sparkline,LineChart,BarChart,StackedBarChart,DonutChart,GaugeArc}.js
    │   ├── contagem/                # os "componentes" previstos aqui viraram métodos de
    │   │   │                        # ContagemPage; só a câmera virou arquivo próprio
    │   │   ├── LeitorCamera.js      # visor em tela cheia; 2 motores (ver decodificadorEan)
    │   │   └── decodificadorEan.js  # EAN-13/8, UPC-A/E — sem DOM e sem dependência, porque
    │   │                            # nenhum navegador do iPhone tem BarcodeDetector (R-16)
    │   ├── tratativa/{FormularioJustificativa,RevisaoJustificativa,ResumoDivergencia,
    │   │              GaleriaEvidencias,UploaderEvidencia,VisualizadorEvidencias,
    │   │              PainelValidacoes,TimelineTratativa}.js        ✔
    │   ├── encerramento/{CadeiaAprovacao,ChecklistEncerramento,DialogoAprovarEtapa,
    │   │                 DialogoDevolverEtapa,FilaJustificativas,ResumoFinanceiroAuditoria,
    │   │                 TimelineAuditoria}.js  ✔
    │   └── notificacoes/{SinoNotificacoes,comuns}.js  ✔
    │
    ├── pages/                       # uma pasta por área; arquivos auxiliares (render*.js, filtros*.js) ao lado
    │   ├── login/{LoginPage,EsqueciSenhaPage,TrocarSenhaPage}.js
    │   ├── central/CentralPage.js  ✔ Central de Auditoria (/central), cockpit executivo em
    │   │                              central/executiva/{kpis,blocos,inferior,comuns}.js
    │   ├── prioridades/PrioridadesPage.js  ✔ tela "Alertas" (/prioridades; antes "Prioridades de hoje")
    │   ├── dashboard/DashboardPage.js  ✔ "Indicadores" no menu (/dashboard): 5 KPIs + abas (render{VisaoGeral,Financeiro,Causas,Rede}.js)
    │   ├── auditorias/             # AuditoriasPage (+ celulasAuditorias, filtrosAuditorias, kpisAuditorias),
    │   │                           # MinhasAuditoriasPage (+ minhasAuditorias) ✔ home do Auditor,
    │   │                           # AuditoriaNovaPage (+ novaAuditoriaPassos/Resumo/Setores),
    │   │                           # AuditoriaDetalhePage (+ detalheGuia/Progresso/Checklist/Trilha/EquipeDrawer/
    │   │                           # Horarios/Setores/SetoresRegras, papeisEquipe, setorFormulario),
    │   │                           # ImportacaoPage, SaldoPage, EncerramentoPage, TimelineAuditoriaPage, MapeamentoPage ✔, RecontagemPage ✔,
    │   │                           # Setores{,Reordenar,Concluidos}Page, Setor{Detalhe,Finalizar,Concluido}Page ✔
    │   ├── contagem/{ContagemPage,PendenciasPage}.js ✔
    │   │   └── foto/ContagemFoto{Captura,Analisando,Resultado,Identificar,Acumulado,Sucesso}Page.js  ✔ IA
    │   ├── divergencias/DivergenciasPage.js  ✔ inclui a seção "Tratativa" no modal de item (Fase 5);
    │   │                              recontagem por edição no menu de três pontos (RN-49); recontagemDestinos.js
    │   ├── naoConformidades/NaoConformidadesPage.js  ✔ menu "Conformidade" (/nao-conformidades)
    │   ├── agenda/                 ✔ AgendaPage + filtrosAgenda, modalEvento, renderKpis, renderProximas
    │   ├── indicadores/{RankingLojasPage,RankingProdutosPage,EvolucaoLojaPage}.js  ✔ (Fase 6)
    │   ├── desempenho/             ✔ MeuDesempenhoHomePage, EquipeDesempenhoPage, PerfilAuditorPage,
    │   │                              OrganizacaoGestoresPage, OrganizacaoEquipesPage, EquipeOrganizacaoPage
    │   ├── notificacoes/{NotificacoesPage,PreferenciasNotificacaoPage,RegrasNotificacaoPage}.js  ✔
    │   ├── lojas/{LojasPage,ImportarLojasPage}.js
    │   ├── regionais/RegionaisPage.js ✔    ├── marcas/MarcasPage.js ✔
    │   ├── produtos/               # ProdutosPage (/produtos — catálogo único), ImportarSkusModal,
    │   │                           # formularioProduto, apagarCatalogo (só ADMIN) ✔
    │   ├── usuarios/{UsuariosPage,ImportarUsuariosPage}.js
    │   ├── configuracoes/          # ConfiguracoesPage + editorLista, editorPesos, rotulos
    │   ├── logs/LogAtividadesPage.js  ✔ "Auditoria do Sistema" (/logs)
    │   ├── erro/ErroPage.js
    │   └── mockups/                # PROTÓTIPOS com dados fictícios (/mockups/*) — validação visual
    │                               # antes da implementação, não funcionalidade entregue; mockups/fluxos/
    │                               # são os fluxos do Gestor e do Auditor, em rota pública (/mockups/fluxo)
    │
    ├── utils/
    │   ├── format.js               # moeda BRL, número, percentual, data
    │   ├── dom.js                  # el(), anexar(), limpar(), delegar(), escapar()
    │   ├── dispositivo.js          # ehMobile(): viewport + ponteiro, decide experiência, nunca autorização
    │   ├── prefixosEan.js          ✔ espelho de backend/src/utils/prefixosEan.js
    │   ├── calendario.js, setores.js, camposExtrasLoja.js  ✔
    │   ├── leituraCodigo.js        ✔ o que conta como leitura: QR code é ignorado em silêncio
    │   ├── filtroRepeticao.js      ✔ a câmera só conta de novo o código que saiu do quadro
    │
    └── styles/
        ├── tokens.css              # cores, espaçamento, tipografia, raios, sombras
        ├── reset.css, base.css, layout.css
        ├── components.css, dados.css, icones.css
        └── pages/*.css             # um por tela
```

### Identidade visual (tokens)

Desde a adoção do Brand Kit da empresa (ver `docs/design-system.md`), os tokens são os da
marca — trecho de `frontend/src/styles/tokens.css`:

```css
:root{
  --primaria-900:#1B2B4B;  /* topo, sidebar, títulos — Pantone 2210 C */
  --primaria-700:#25407A;
  --primaria-500:#2F5FCB;  /* ação primária */
  --primaria-100:#DDE6FA;  /* fundo de destaque */
  --neutro-0:#FFFFFF;  --neutro-50:#F8FAFC;  --neutro-200:#E2E8F0;
  --neutro-500:#94A3B8; --neutro-900:#1E293B;
  --texto:#131C33;     /* texto principal é tinta azul, não preto */

  --conforme:#2E7D54;  /* conforme */
  --falta:#C0392B;     /* falta */
  --sobra:#D99A2B;     /* sobra */
  --info:#25407A;

  --crit-baixa:#2E7D54; --crit-media:#D99A2B;
  --crit-alta:#E8710A;  --crit-critica:#C0392B;

  --destaque:#0B7A6B;   /* Pantone 7579 C; o CTA usa --acao-cta = --destaque-700 por contraste */
  --fundo-suave:#E9EDF5;     /* Pantone 7527 C */
  --fonte:"Inter", system-ui, sans-serif;

  --toque-min:48px;    /* alvo mínimo de toque na tela de contagem */
}
```

Breakpoints mobile-first: base (≥320px) → `sm` 480 → `md` 768 → `lg` 1024 → `xl` 1280.
A tela de contagem é desenhada primeiro no menor breakpoint e **não** ganha colunas no desktop.

---

## Banco

```
db/
├── package.json
├── migrations/                     # node-pg-migrate, numeradas e imutáveis após merge
│   ├── 1700000001_extensoes.js         ✔ citext, btree_gist, unaccent, pgcrypto
│   ├── 1700000002_usuarios_perfis.js   ✔ identidade, permissões, refresh tokens
│   ├── 1700000003_audit_logs.js        ✔ trilha de auditoria (só INSERT)
│   ├── 1700000004_cadastros.js         ✔ regionais, marcas, lojas, produtos, cód. barras
│   ├── 1700000005_parametrizacao.js    ✔ configuracoes, criticidades (EXCLUDE), motivos
│   ├── 1700000006_auditorias.js        ✔ auditorias, áreas, equipe, histórico de status
│   ├── 1700000007_importacao_snapshot.js ✔ importações, erros, snapshot imutável
│   ├── 1700000008_contagem.js          ✔
│   ├── 1700000009_resultado.js         ✔
│   ├── 1700000010_tratativa.js         ✔ justificativas, evidências, aprovações, reaberturas,
│   │                                   indicadores materializados + triggers de imutabilidade
│   ├── 1700000011_indicadores.js       ✔ mv_divergencias_confirmadas + índices (Fase 6)
│   ├── 1700000012_score_risco.js       ✔ + divergencia_quantidade na view (Fase 8+) — a view
│   │                                   inteira recriada, índices inclusive: Postgres não tem
│   │                                   CREATE OR REPLACE MATERIALIZED VIEW
│   ├── 1700000013 … 1700000016         ✔ integração ERP, auditoria por categoria, notificações, push web
│   ├── 1700000017 … 1700000021         ✔ linhas de importação, consulta de audit_logs, histórico de
│   │                                   conformidade, jornada do auditor, importação de produtos
│   ├── 1700000022 … 1700000029         ✔ motor de notificações (+ backfill, regras, texto do envio),
│   │                                   horário da auditoria, motivos de encerramento/justificativa,
│   │                                   importação de usuários, contagem visual por IA
│   ├── 1700000030 … 1700000040         ✔ importação de lojas e limpeza de dados, produtos por loja (desfeito na 52),
│   │                                   prefixos de EAN por loja, e-mail/região/gestor da regional,
│   │                                   UF do Nordeste, dados comerciais e de PDV, responsável da
│   │                                   loja por nome
│   └── 1700000041 … 1700000047         ✔ setores atribuídos, pausas pessoais, setores livres, limite
│                                       de itens por foto, coluna/linha do setor e ajuste de
│                                       quantidade, horários reais, notas de leitura sem cadastro
│   └── 1700000052                      ✔ catálogo ÚNICO (sem loja em produtos/códigos de barras); a fusão
│                                       dos dados é o script backend/scripts/catalogo-unico-fase1-unificar.sql
└── seeds/
    ├── run.js                          ✔ executor idempotente, transação única
    ├── 01_perfis_permissoes.js         ✔ grava PERMISSOES_POR_PERFIL (config/constants.js):
    │                                   59 permissões, 6 perfis
    ├── 02_usuario_admin.js             ✔
    ├── 03_parametros.js                ✔ CONFIGURACOES_PADRAO (config/parametros.js); preserva
    │                                   valores já ajustados
    ├── 04_criticidades_motivos.js      ✔ 4 faixas, 13 motivos
    ├── 05_notificacao_tipos.js         ✔ espelha o catálogo de eventos de notificação
    ├── 06_notificacao_regras.js        ✔ regras padrão de envio
    └── dev/demo.js                     # massa de demonstração (`npm run seed:demo`)

db/backup.mjs           ✔ pg_dump -Fc, retenção configurável (Fase 7)
db/restore.mjs          ✔ pg_restore — exige --para=<banco> explícito, recusa sobrescrever
                         DATABASE_NAME sem --eu-sei-o-que-estou-fazendo (Fase 7)
```

## Acrescentado entre 05/11 e 10/12/2026

O desenho acima é o de 05/11/2026. Os arquivos abaixo vieram depois; a árvore completa está no
código (`git ls-files backend/src frontend/src`).

| Área | Arquivos | Para quê |
|---|---|---|
| Backend · sessão | `services/auth/sessaoService.js`, `sessaoCache.js` | Revalida o access token a cada requisição (usuário ativo, sessão viva, perfis iguais); cache por processo com TTL de `SESSAO_REVALIDACAO_TTL_SEGUNDOS`. |
| Backend · contagem | `services/contagem/leituraRecusadaService.js`, `repositories/leituraRecusada.repository.js` | Leitura recusada pelo aparelho vira pendência do gestor: vincular ou descartar (RN-70). |
| Backend · base | `repositories/base/conformidadeSql.js` | Única definição SQL da conformidade em unidades (RN-23); histórico, ranking, Desempenho e Equipes usam esta. |
| Backend · utilitários | `utils/limitesNumericos.js` | Tetos de número e texto da entrada (4 casas na quantidade, 2000 caracteres em texto livre). |
| Backend · desempenho | `services/desempenho/pessoaService.js`, `atividadeService.js`, `avaliacaoService.js`, `repositories/erroContagem.repository.js` | Página da pessoa, atividade e nota (RN-69). |
| Backend · auditorias | `services/auditoria/historicoAuditoriasService.js`, `services/relatorios/lancamentoService.js` | Apagar o histórico (RN-68) e planilha de lançamento para o ERP. |
| Frontend · offline | `services/offline/politicaRecusadas.js`, `painelCache.js`, `politicaDePainel.js`, `politicaDeEnvio.js`, `precacheShell.js`; `services/politicaDeRefresh.js`; `utils/filaDeLeituras.js` | Fila de leituras com dono por usuário, shell no Service Worker, painel e lista de setores que reabrem sem rede, refresh transitório que não derruba a sessão. |
| Frontend · contagem | `components/contagem/RecusadasAparelho.js`, `pages/auditorias/detalheRecusadas.js` | Selo do auditor e cartão do gestor para as leituras recusadas. |
| Frontend · listas | `services/api/listagemCompleta.js` | Percorre todas as páginas da API (seletores de loja e usuário não param mais nos 200 primeiros). |
| Frontend · Equipes | `pages/desempenho/PessoaDesempenhoPage.js`, `OrganizacaoPessoasPage.js`, `styles/pages/equipes-desempenho.css` | Aba Equipes e página da pessoa. |
| Frontend · notificações | `pages/notificacoes/EnviosNotificacaoPage.js`, `components/notificacoes/PacotesPerfil.js` | Tela de Envios e pacotes por perfil. |
| Banco | `db/migrations/1700000048` a `1700000070` | Setores livres, ajustes de quantidade, conformidade em unidades (066), leituras recusadas (068), imutabilidade por trigger (069) e índices parciais das FKs de usuário (070). |
