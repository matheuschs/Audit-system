# StockLens

Sistema web de **auditoria física de estoque** para redes de lojas: contagem cega em campo, apuração de divergências, tratativa, encerramento e indicadores de conformidade, com trilha de auditoria completa.

> Projeto de portfólio. Os dados de demonstração são fictícios e nenhuma marca, cliente ou informação interna de empresa real faz parte do repositório.

![Central de auditoria](docs/img/central.png)

## O problema

Contar estoque em loja é um processo sujeito a erro e a fraude: quem conta enxerga o saldo esperado e "ajusta" a contagem; leituras se perdem quando o Wi-Fi cai; o resultado é alterado depois de fechado; ninguém sabe quem fez o quê. O StockLens organiza esse ciclo de ponta a ponta e impede essas falhas por construção.

## Princípios de projeto

1. **Contagem cega é segurança, não interface.** A quantidade esperada não sai do banco durante a contagem: nem no CSS, nem no JavaScript, nem no JSON.
2. **Nenhuma leitura se perde.** IndexedDB antes da rede, UUID por leitura, sincronização em lote idempotente.
3. **Fato bruto é imutável.** Snapshot de saldo, leituras e movimentações não são alterados; correção é estorno, não `DELETE`. Triggers no banco reforçam isso.
4. **Parâmetro é congelado na auditoria.** Mudar uma faixa de criticidade hoje não altera o resultado de uma auditoria antiga.
5. **Nada muda sem histórico.** Status, reaberturas e cadastros têm autor, data e valores anterior/novo (`audit_logs`).

## Funcionalidades

- **Auditorias**: criação, agenda (calendário mês/semana/dia), equipe, setores (livres ou atribuídos), ciclo de status com máquina de estados.
- **Saldo**: importação por planilha (CSV/XLSX) com mapeamento de colunas sugerido automaticamente, ou por integração com ERP (driver HTTP genérico e driver *mock* para demonstração).
- **Contagem**: leitura por código de barras (câmera ou coletor), contagem cega, recontagem por edição, modo offline com sincronização, e contagem visual por foto com IA (opcional, desligada por padrão).
- **Divergências e encerramento**: apuração por SKU, criticidade parametrizável, finalização, reabertura (somente Administrador) e relatórios (PDF/XLSX).
- **Indicadores**: central do gestor, conformidade por marca e UF, rankings de lojas e produtos, evolução por loja, não conformidades da rede.
- **Desempenho de equipe**: jornada do auditor, metas, feedbacks e nota de desempenho.
- **Cadastros**: lojas, produtos (catálogo único com múltiplos códigos de barras), regionais, marcas, usuários, com importação em massa.
- **Notificações**: sino na interface, push web (VAPID), e-mail (SMTP/HTTP) e WhatsApp (driver HTTP ou Evolution API), com regras e preferências por usuário.
- **Segurança e acesso**: 7 perfis (Administrador, Gestor de Auditoria, Auditor, Ajudante, Gestor de Loja, Gestor Regional, Diretoria), 3 escopos (global, regional, loja) e permissões por ação.
- **Trilha de auditoria**: toda ação relevante grava em `audit_logs`, com tela de consulta.

## Tecnologias

| Camada | Tecnologia |
|---|---|
| Frontend | JavaScript (ES Modules), HTML5, CSS3, sem framework nem bundler · PWA com service worker e IndexedDB |
| Backend | Node.js 22, Express 4, arquitetura em camadas (rotas → controllers → services → repositories) |
| Validação / segurança | zod, JWT com refresh rotativo, bcrypt, helmet, CORS, rate limit |
| Banco | PostgreSQL 16, migrations com `node-pg-migrate`, SQL explícito (sem ORM) |
| Arquivos e relatórios | exceljs, pdfkit, archiver, multer |
| Integrações opcionais | OpenAI (contagem visual), Evolution API (WhatsApp), SMTP, Web Push, Redis (cache) |
| Infra | Docker Compose, Nginx |
| Testes | Test runner nativo do Node (unitários e de integração), Playwright (E2E) |

## Arquitetura

```
Navegador (SPA + PWA) ──▶ Nginx ──▶ API Express ──▶ PostgreSQL
                                        │
                                        ├─ jobs opcionais (poller de ERP, fila de notificações)
                                        └─ drivers (e-mail, WhatsApp, ERP, IA, cache, storage)
```

Camadas do backend: **routes** (HTTP e permissões) → **controllers** (finos) → **services** (regras de negócio) → **repositories** (SQL). Os *drivers* têm implementação real e *mock*, escolhida por variável de ambiente, o que permite rodar tudo localmente sem credenciais externas.

### Estrutura de diretórios

```
.
├── backend/
│   ├── src/{config,controllers,errors,jobs,middlewares,repositories,routes,serializers,services,utils,validators}
│   ├── scripts/            utilitários (testes de e-mail e WhatsApp, migrações de catálogo)
│   └── test/{unit,integration}
├── frontend/
│   ├── index.html · manifest.webmanifest · service-worker.js
│   └── src/{core,components,pages,services,styles,utils}
├── db/
│   ├── migrations/         70 migrations (schema)
│   ├── seeds/              seeds idempotentes + dev/demo.js (dados fictícios)
│   └── backup.mjs · restore.mjs
├── e2e/                    roteiros Playwright
├── docs/                   arquitetura, modelo de dados, regras de negócio, segurança, notificações
├── docker-compose.yml · docker-compose.prod.yml
└── .env.example
```

Mais detalhes em [`docs/01-arquitetura.md`](docs/01-arquitetura.md), [`docs/02-modelo-de-dados.md`](docs/02-modelo-de-dados.md), [`docs/04-regras-de-negocio.md`](docs/04-regras-de-negocio.md) e [`docs/design-system.md`](docs/design-system.md).

## Requisitos

- Node.js 22 ou superior
- Docker e Docker Compose (para o PostgreSQL; ou um PostgreSQL 16 próprio)

## Instalação e execução

### 1. Configurar o ambiente

```bash
cp .env.example .env
```

Edite o `.env` e preencha os valores marcados com `<...>`: senha do banco, `JWT_SECRET`, `JWT_REFRESH_SECRET` e `SEED_ADMIN_PASSWORD`. Para gerar os segredos:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Nunca versione o `.env`. O `.env.example` não contém credenciais reais.

### 2a. Tudo com Docker

```bash
docker compose up -d --build     # migrations e seeds rodam no entrypoint do backend
```

Frontend em <http://localhost:8080>, API em <http://localhost:3000>. Perfis opcionais: `--profile dev-mail` (Mailpit, SMTP de teste) e `--profile whatsapp` (Evolution API).

### 2b. Sem Docker para a aplicação (desenvolvimento)

```bash
# banco (exemplo): PostgreSQL em container, publicado em 127.0.0.1:5433
docker compose up -d postgres

# ajuste DATABASE_HOST=127.0.0.1 e DATABASE_PORT=5433 no .env, e STORAGE_LOCAL_PATH=./uploads

cd backend
npm ci
npm run migrate:up       # cria o schema
npm run seed             # perfis, permissões, parâmetros e administrador inicial
npm run seed:demo        # opcional: lojas, produtos, usuários e auditorias fictícias
npm run dev              # API em http://localhost:3000

# em outro terminal
cd frontend
npm run dev              # http://localhost:8080, com proxy /api para a API
```

### Acesso inicial

- Administrador: e-mail `SEED_ADMIN_EMAIL` e senha `SEED_ADMIN_PASSWORD` do seu `.env`. O primeiro acesso exige troca de senha.
- Usuários de demonstração (após `seed:demo`): senha `StockLensDemo2026`, e-mails em `@example.com` listados no final da saída do comando. Os endereços usam domínio reservado, então nenhum e-mail real é enviado.

## Banco de dados

O schema é criado só por migrations (`db/migrations`, ordem numérica). Principais entidades:

| Grupo | Tabelas |
|---|---|
| Acesso | `usuarios`, `perfis`, `permissoes`, `usuarios_perfis`, `refresh_tokens`, `audit_logs` |
| Cadastros | `lojas`, `regionais`, `marcas`, `produtos`, `produtos_codigos_barras` |
| Auditoria | `auditorias`, `auditoria_areas`, `auditoria_participantes`, `auditoria_status_historico` |
| Saldo | `auditoria_importacoes`, `auditoria_snapshots`, `auditoria_snapshot_itens` |
| Contagem | `auditoria_contagens`, `auditoria_contagem_itens`, `auditoria_scans` |
| Resultado | `auditoria_itens_resultado`, `auditoria_movimentacoes`, `auditoria_indicadores` |
| Notificações | `notificacoes`, `notificacao_tipos`, `notificacao_regras`, `notificacao_envios` |

Modelo completo em [`docs/02-modelo-de-dados.md`](docs/02-modelo-de-dados.md). Backup e restauração: `db/backup.mjs` e `db/restore.mjs` (a restauração exige o banco de destino explícito).

## Exemplos de uso da API

Prefixo `/api/v1`. Autenticação por JWT (`Authorization: Bearer <token>`).

```bash
# saúde
curl http://localhost:3000/health

# login
curl -X POST http://localhost:3000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","senha":"<sua-senha>"}'

# usuário logado e permissões
curl http://localhost:3000/api/v1/auth/me -H "Authorization: Bearer $TOKEN"

# listar auditorias
curl "http://localhost:3000/api/v1/auditorias" -H "Authorization: Bearer $TOKEN"
```

Listagens respondem com `{ "data": [...], "meta": ... }` (paginação por cursor); erros trazem código estável. O login devolve `access_token` e `refresh_token`. Catálogo de rotas em [`docs/05-api.md`](docs/05-api.md).

## Testes

```bash
cd backend
npm run test:unit        # sem banco
npm run test:integracao  # exige banco com migrations e seeds (use um banco de teste, nunca o de uso real)
npm run lint

cd ../frontend
npm test                 # lógica pura, sem navegador
npm run check            # sintaxe de todos os módulos
```

Observações sobre os testes de integração: os de push web exigem `VAPID_PUBLIC_KEY` e `VAPID_PRIVATE_KEY` no `.env` (gere com `require('web-push').generateVAPIDKeys()`). Quatro testes (dois sobre a contagem de eventos do catálogo de notificações e dois de validação manual de itens sem consenso) falham hoje por estarem desatualizados em relação às regras atuais; estão registrados como pendência.

## Telas

| Auditorias | Indicadores | Minhas auditorias (celular) |
|---|---|---|
| ![Auditorias](docs/img/auditorias.png) | ![Indicadores](docs/img/indicadores.png) | ![Minhas auditorias](docs/img/minhas-auditorias-mobile.png) |

## Integrações opcionais

Todas as integrações são desligadas por padrão e configuradas só por variáveis de ambiente (ver `.env.example`): `ERP_DRIVER` (`mock` ou `http`), `EMAIL_DRIVER`, `WHATSAPP_DRIVER`, `VAPID_*` (push), `VISUAL_COUNT_ENABLED` com `OPENAI_API_KEY`, `CACHE_DRIVER`.

## Melhorias futuras

- Substituir os pollers de processo único por uma fila de jobs.
- Migrar o frontend para um bundler com divisão de código e tipagem (TypeScript).
- Importação de saldo por conectores de ERP adicionais além do driver HTTP genérico.
- Painel de observabilidade (métricas e traces).
- Internacionalização (hoje a interface é somente em português do Brasil).

## Licença

[MIT](LICENSE).
