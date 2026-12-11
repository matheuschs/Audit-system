# Arquitetura sob a ótica de segurança — StockLens

Mapa do que existe hoje (outubro/2026, conferido em 05/11/2026), feito lendo o código e a configuração, não a documentação.
Serve de base ao [threat model](threat-model.md) e à [revisão](security-review.md).

## Visão geral

```text
Usuário (navegador / PWA no celular do auditor)
  ↓ HTTPS (proxy de borda `stocklens_proxy` em produção — TLS + HSTS; HTTP em desenvolvimento)
Frontend — JS puro, módulos ES, sem framework (nginx, em HTTP, serve /src e proxia /api)
  ↓ /api/v1  (Authorization: Bearer <JWT>)
Backend — Node 22 + Express 4
  rota → authenticate → limitePadrao → authorize(permissão) → validate(zod) → controller → service → repository
  ↓
PostgreSQL 16 (dados + audit_logs imutável) · disco local (evidências/planilhas) · serviços externos
```

Serviços externos, todos chamados SÓ pelo backend:

| Serviço | Para quê | Credencial | Alvo da chamada vem de |
|---|---|---|---|
| OpenAI (Responses API, visão) | contar unidades numa foto | `OPENAI_API_KEY` | fixo (SDK) |
| SMTP / e-mail HTTP | notificações | `MAIL_*` / `EMAIL_HTTP_API_KEY` | env |
| Evolution API (WhatsApp) | notificações | `EVOLUTION_API_KEY` | env |
| ERP (`http`) | saldo e movimentação | `ERP_API_KEY` | env |
| Serviços de push dos navegadores | push web (VAPID) | `VAPID_PRIVATE_KEY` | **URL gravada pelo usuário** (ver S-02) |

Não há Redis por padrão (`CACHE_DRIVER=memory`); há worker de notificações e poller de ERP **dentro** do processo da API.

## Componentes e o que cada um garante

| Camada | Arquivo | Garantia |
|---|---|---|
| Cabeçalhos da API | `app.js` (`helmet`) | CSP, HSTS, nosniff, frame, COOP/CORP |
| CORS | `app.js` + `CORS_ORIGINS` | lista de origens; `credentials: true` |
| Corpo | `express.json({limit:'2mb'})` | teto de JSON; upload tem teto próprio no multer |
| Autenticação | `middlewares/authenticate.js`, `tokenService.js` | JWT HS256 (15 min), `iss`/`aud`/algoritmo fixados |
| Sessão | `authService.js`, `refreshToken.repository.js` | refresh opaco, hash SHA-256, rotação e detecção de reuso por família |
| Autorização | `authorize.js` (`authorize`, `exigirPerfil`), `permissaoService.js` | permissão por perfil + escopo (RN-35: loja/regional/global); `exigirPerfil` onde a permissão sozinha não basta (`/logs`, "Meu Desempenho") |
| Escopo por recurso | `auditoriaService.garantirAcesso`, `produtoService.garantirAcessoLoja`, `filtroEscopoSql` | recurso fora do alcance responde 404 |
| Validação | `validators/*.schema.js` (zod) | entrada tipada; chaves desconhecidas descartadas |
| Limites de taxa | `middlewares/rateLimit.js` | geral, login (IP+e-mail e IP), refresh, scans, export, IA, upload |
| Upload | `middlewares/upload.js`, `utils/assinaturaArquivo.js` | tipo, tamanho, assinatura real do conteúdo |
| Armazenamento | `config/storage.js` | nome gerado (UUID), defesa contra path traversal; leitura só via service |
| Erros | `middlewares/errorHandler.js` | resposta genérica no 500; nada de stack |
| Logs | `config/logger.js` (pino) | redação de senha/token/cookie/authorization |
| Trilha | `audit_logs` + triggers de imutabilidade | gravada em ~40 pontos, incluindo `ACESSO_NEGADO` e falhas de login |

## Módulos da API e como cada um é protegido

Todas as rotas abaixo ficam atrás de `authenticate` + `limitePadrao` (`routes/index.js`); só `/auth`, a raiz da API e o health check ficam fora.

| Prefixo | Arquivo de rotas | Permissão (`authorize`) | Escopo dos dados |
|---|---|---|---|
| `/auditorias/*` | `auditorias.routes.js` | por ação (`auditoria.*`, contagem, tratativa, encerramento) | `auditoriaService.garantirAcesso` (vínculo ou participante); contagem cega por `blindCountGuard` |
| `/lojas`, `/regionais`, `/marcas` | `cadastros.routes.js` | `loja.listar` / `loja.criar` / `loja.editar` / `loja.excluir` / `loja.importar` | `lojaService` filtra por `filtroEscopoSql` |
| `/produtos/*` | `cadastros.routes.js` | `produto.listar` / `produto.criar` / `produto.editar` / `produto.importar` | `produtoService.garantirAcessoLoja` (S-01) |
| `/central`, `/central/prioridades` | `central.routes.js` | `indicador.visualizar` | `montarEscopo` (`services/central/comuns.js`) → `filtroEscopoSql` |
| `/agenda`, `/agenda/resumo`, `/agenda/opcoes` | `agenda.routes.js` | `agenda.visualizar` | `montarEscopo`, o mesmo da Central |
| `/nao-conformidades`, `/nao-conformidades/panorama` | `rede.routes.js` | `auditoria.analisar` ou `relatorio.visualizar` | `naoConformidadeService` por escopo |
| indicadores, histórico de loja, relatórios | `indicadores.routes.js`, `relatorios.routes.js` | `indicador.*`, `relatorio.visualizar` / `relatorio.exportar` | `filtroEscopoSql` |
| `/desempenho/*` | `desempenho.routes.js` | `desempenho.*`; `/desempenho/meu*` exige também o perfil `AUDITOR` | o próprio auditor; equipe/organização por hierarquia (`equipeService`, `organizacaoService`) |
| `/notificacoes/*` | `notificacoes.routes.js` | caixa de entrada: só o próprio usuário; regras, envios e testes: `notificacao.regras_gerenciar`; ciclo manual: `notificacao.verificar` | destinatário só recebe evento de loja ao seu alcance (`escopoAlcancaLoja`) |
| `/push/*` | `push.routes.js` | só o próprio usuário | endpoint restrito a serviços de push dos navegadores (S-02) |
| `/logs/*` | `logs.routes.js` | perfil `ADMIN` **e** `log.visualizar` | rede inteira (trilha) |
| `/usuarios/*` | `usuarios.routes.js` | `usuario.*`, `perfil.gerenciar` | **sem recorte de escopo na listagem** (S-09) |
| `/configuracoes`, `/criticidades`, `/motivos-*` | `parametrizacao.routes.js` | `configuracao.listar` / `configuracao.editar`, `criticidade.gerenciar`, `motivo.gerenciar` (leitura também por permissões de auditoria) | — |

## Fronteiras de confiança

1. **Internet → nginx/API.** Tudo que chega é hostil: cabeçalhos, corpo, nomes de arquivo, ids.
2. **Navegador → API.** O JWT é do cliente: confiável só depois de `verify`; as permissões nele valem até expirar (15 min).
3. **API → Postgres.** Consultas parametrizadas; fragmentos dinâmicos de SQL vêm só de constantes/allowlists.
4. **API → serviços externos.** Resposta externa é dado não confiável (a da OpenAI passa por schema zod).
5. **Conteúdo de usuário → telas e e-mails.** Telas montam DOM com `textContent` (sem `innerHTML` dinâmico); e-mail escapa tudo.
6. **Arquivo enviado → parser.** Planilha e imagem são entrada não confiável (ver S-11).

## Perfis (RN-35)

`ADMIN` · `GESTOR_AUDITORIA` · `AUDITOR` · `GESTOR_LOJA` · `DIRETORIA`. O vínculo (`usuarios_perfis`) tem escopo
`GLOBAL`, `REGIONAL` ou `LOJA`. A matriz perfil → permissões está em `PERMISSOES_POR_PERFIL` (`config/constants.js`).
Quem é **participante** de uma auditoria alcança aquela auditoria mesmo fora do escopo do vínculo.

## Ambientes

| | desenvolvimento | produção (`docker-compose.prod.yml`) |
|---|---|---|
| TLS | não | termina no proxy de borda (`stocklens_proxy`, externo a este repositório), que também envia HSTS; o nginx do frontend fala HTTP |
| Cabeçalhos do frontend | CSP + nosniff + frame + referrer + permissions | iguais (`frontend/nginx.conf`); HSTS vem do proxy de borda |
| Portas publicadas | `127.0.0.1` (Postgres, API, mail, Evolution); frontend `8080` em todas as interfaces | nenhuma: Postgres e API só na rede interna `rede-inventario`; o frontend é alcançado pelo proxy na rede `stocklens_proxy` |
| IP do cliente | 1 hop de proxy (`TRUST_PROXY_HOPS=1`) | `TRUST_PROXY_HOPS=2` (proxy de borda + nginx), para o limite por IP ver o cliente real |
| Segredos | `.env` (não versionado) | `.env` no servidor; JWT de exemplo é recusado no boot |

Em produção o backend recusa subir com `JWT_SECRET` de exemplo ou igual ao `JWT_REFRESH_SECRET`.

`frontend/nginx.prod.conf` (TLS + Let's Encrypt no próprio nginx) continua no repositório, mas o overlay atual
(`docker-compose.prod.yml`, desde 19/10/2026) não o usa: a imagem embute `frontend/nginx.conf`.

## Acesso pela rede local (`stocklens_https`)

Desde 04/11/2026 a máquina de desenvolvimento tem um acesso extra, para o navegador do celular liberar a câmera, que só funciona em HTTPS.
**Não faz parte do repositório nem dos arquivos de compose**: o container foi criado à mão, e a configuração e o certificado ficam em `.sl-https`,
na pasta do usuário.

```text
Celular na rede local
  ↓ HTTPS, porta 8443 (certificado autoassinado, gerado para o endereço local de teste)
stocklens_https — nginx, TLSv1.2 e 1.3, sem HSTS (rede stocklens_gv, reinicia sozinho: unless-stopped)
  ↓ HTTP
stocklens_frontend → stocklens_backend
```

O que isso muda na superfície de ataque (S-23, S-24 e S-25 em [security-review.md](security-review.md)):

- 8080 (HTTP) e 8443 (HTTPS) ficam alcançáveis pela sub-rede local, com o firewall do Windows alterado.
- `TRUST_PROXY_HOPS` segue em 1 com dois proxies na frente: pela 8443, a API enxerga o IP do `stocklens_https`, não o do aparelho.
- CSP e demais cabeçalhos continuam vindo do nginx do frontend.

É temporário, e o dono da máquina decide quando desfazer. Produção não usa nada disso.
