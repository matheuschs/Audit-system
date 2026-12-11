# Revisão de segurança — achados e correções

Data: 19/10/2026 · Escopo: backend, frontend, nginx, compose, dependências · Método: leitura de código e configuração,
testes automatizados novos, validação no navegador. **Nenhum teste invasivo foi feito em produção.**

Severidades: **CRÍTICA** · **ALTA** · **MÉDIA** · **BAIXA** · **INFO**.

## Resumo

| Severidade | Encontradas | Corrigidas | Parciais | Abertas | Aceitas |
|---|---|---|---|---|---|
| CRÍTICA | 0 | — | — | — | — |
| ALTA | 2 | 2 | 0 | 0 | 0 |
| MÉDIA | 12 | 7 (S-03, S-04, S-05, S-07, S-08, S-11, S-18) | 1 (S-06) | 4 (S-09, S-10, S-13, S-22) | 0 |
| BAIXA / INFO | 8 | 3 (S-14, S-15, S-16) | 0 | 0 | 5 (S-12, S-17, S-19, S-20, S-21) |

Nenhuma vulnerabilidade **crítica** foi confirmada. O `npm audit` chegou a marcar 2 críticas (`tar`, via `bcrypt`, e
`proxy-addr`); as duas foram eliminadas (atualização do `express` e `bcrypt` 6). Restam 4, nenhuma crítica (ver S-06).

## Achados

| ID | Sev. | Categoria (OWASP) | Onde | Descrição | Impacto | Correção | Status |
|---|---|---|---|---|---|---|---|
| S-01 | ALTA | A01 Broken Access Control (BOLA/IDOR) | `produtoService`, `produto.repository`, `cadastro.controller` | Produtos pertencem a uma loja, mas nenhuma operação conferia o escopo: `GESTOR_AUDITORIA` (de uma loja/regional) lia, criava, editava e desativava produtos de qualquer loja informando o id; `AUDITOR` lia o catálogo e resolvia códigos de qualquer loja; a importação de SKUs aceitava `loja_id` alheio. | Leitura e adulteração do catálogo de lojas fora do escopo | `garantirAcessoLoja` (escopo do vínculo **ou** participante de auditoria da loja) em listar/obter/criar/editar/desativar/códigos/categorias/resolver/importar; listagem sem `loja_id` filtra pelo escopo; recurso fora do alcance responde 404 | **Corrigida** · 12 testes |
| S-02 | ALTA | A10 SSRF | `push.schema`, `pushService` | O `endpoint` da inscrição push é uma URL escolhida pelo usuário que o **servidor** chama (web-push). Aceitava qualquer `https://…`. | Requisições do backend a serviços internos/metadados de nuvem | `utils/pushEndpoint.js`: só https, sem credencial/porta, apenas `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`; revalidado no envio (inscrição antiga inválida é removida) | **Corrigida** · testes unitário e de integração |
| S-03 | MÉDIA | A05 Misconfiguration / A03 XSS (defesa em profundidade) | `nginx.conf`, `nginx.prod.conf`, `servidor-dev.js` | O frontend não enviava CSP nem `X-Frame-Options`/`Permissions-Policy`; o token fica em `localStorage`. | Um XSS futuro leria o token; clickjacking | CSP restritiva (`script-src 'self'`, sem inline, `frame-ancestors 'none'`, `object-src 'none'`), nosniff, referrer, permissions-policy (câmera só `self`); repetida em cada `location` (nginx não herda `add_header`). Validada: **0 violações em 10 telas** | **Corrigida** |
| S-04 | MÉDIA | A07 Authentication Failures | `rateLimit.js`, rotas | Login limitado só por IP+e-mail (quem varre muitas contas com uma senha nunca repetia a chave); `refresh`, análise de foto (paga) e uploads sem limite próprio. | Password spraying; custo da OpenAI; consumo de memória | `limiteLoginPorIp` (40 falhas/15 min), `limiteRefresh`, `limiteIA` (20/min), `limiteUpload` (40/min); tudo configurável por env | **Corrigida** · teste |
| S-05 | MÉDIA | A04 Insecure Design / upload abuse | `upload.js` | Só o `Content-Type` e a extensão declarados eram conferidos; o tipo gravado e devolvido no download era o declarado. | HTML/binário disfarçado de imagem ou planilha | `utils/assinaturaArquivo.js`: assinatura real (JPEG/PNG/WebP/PDF; `.xlsx` = zip; texto sem byte nulo); o tipo **detectado** passa a valer | **Corrigida** · 4 testes de integração + unitários |
| S-06 | MÉDIA | A06 Vulnerable Components | `backend/package-lock.json` | `npm audit --omit=dev`: 14 vulnerabilidades. | DoS (multer, nodemailer), spoofing de IP em `proxy-addr` | Atualizados: `multer` 2.2→2.4, `nodemailer` 10.0→10.1, `express` 4.22.3 (+`body-parser`, `qs`, `proxy-addr` 2.0.8), `brace-expansion` e **`bcrypt` 5→6** (hashes existentes seguem válidos). **14 → 4**, nenhuma crítica. | **Parcial** (abaixo) |
| S-07 | MÉDIA | A09 Logging / robustez | `errorHandler.js` | JSON malformado ou corpo > 2 MB virava `500 ERRO_INTERNO` e era logado como erro do servidor. | Falso alarme e sinal de "quebrei" ao atacante | Mapeado para 400/413/415, sem vazar a mensagem do parser | **Corrigida** · 2 testes |
| S-08 | MÉDIA | A01 Broken Access Control | `cadastros.routes.js` | Regressão minha, de hoje: `GET /produtos/categorias` e `/regionais\|marcas/minhas` ficaram sem permissão nenhuma. | Qualquer usuário logado via categorias de qualquer loja e a estrutura comercial | `categorias` passa pelo escopo da loja (S-01); `/minhas` exige uma permissão de leitura de indicadores/lojas | **Corrigida** |
| S-09 | MÉDIA | A01 Broken Access Control | `usuarioService.listar` | `GESTOR_AUDITORIA` (que tem `usuario.listar`) lista **todos** os usuários da rede — nome, e-mail, perfis — sem recorte de escopo. | Exposição de dado pessoal fora do escopo (LGPD: minimização) | — | **Aberta** · exige decisão: o gestor precisa ver auditores de outras regionais para escalá-los? Se não, filtrar por escopo/participação |
| S-10 | MÉDIA | A05 Misconfiguration | `docker-compose.yml` | A API conecta ao Postgres com o usuário `POSTGRES_USER`, que é **superusuário**. | Uma injeção SQL ou RCE vira controle total do banco (incluindo desabilitar os triggers de imutabilidade) | Roteiro pronto em [db-least-privilege.sql](db-least-privilege.sql) (papel de aplicação sem DDL; papel de migração separado) | **Aberta** · exige janela e troca de `DATABASE_USER` no `.env` |
| S-11 | MÉDIA | A04 / DoS | `parserCsv`, `parserXlsx` | As importações de **saldo** e de **produtos** não tinham teto de linhas e o `.xlsx` não limitava o tamanho descompactado (zip bomb). | Esgotar memória/CPU da API com um arquivo pequeno | `utils/limitesImportacao.js`: teto de **200 mil linhas** por arquivo (`IMPORTACAO_MAX_LINHAS`) e conferência do diretório central do zip — recusa mais de 200 MB descompactados (`IMPORTACAO_XLSX_MAX_DESCOMPACTADO_MB`), compressão absurda, zip64 e estrutura enorme, sem descompactar nada | **Corrigida** · testes unitários e de integração. Limite conhecido: um zip pode mentir no diretório central; o teto de linhas e o limite do fallback em memória (8 MB) cobrem esse caso |
| S-12 | BAIXA | A01 | `tokenService` | O JWT de acesso carrega as permissões; revogar vale em até 15 min. | Janela curta de privilégio residual | Documentado no código; refresh é revogado na desativação | **Aceita** |
| S-13 | MÉDIA | A07 | `frontend/src/services/sessao.js` | Refresh/acesso em `localStorage` ("lembrar de mim") ou `sessionStorage`. | Um XSS roubaria a sessão | CSP (S-03) reduz muito; sem `innerHTML` dinâmico | **Aberta** · trocar para cookie `HttpOnly` exigiria CSRF token e refazer o login do PWA — decisão de produto |
| S-14 | BAIXA | A05 | `routes/index.js` | `GET /meta/enums` era público e lista permissões e vocabulário da trilha. | Mapa do modelo de acesso a anônimos | Exige login | **Corrigida** · teste |
| S-15 | BAIXA | LLM02 Insecure Output Handling | `AIVisualCountProvider` | `reason` (texto livre do modelo) sem teto, vai para o banco e para a tela. | Texto enorme/hostil | `max(300)`; já era renderizado como texto | **Corrigida** |
| S-16 | BAIXA | A03 | `cadastro.schema` | `foto_url` aceitava `javascript:` e `data:`. | Hoje só vai a `<img src>` (inerte), mas é armadilha | Só `http(s)` | **Corrigida** · teste |
| S-17 | INFO | A07 | `authService` | Bloqueio por conta (5 falhas → 15 min) permite travar uma conta de propósito. | Negação dirigida | Compromisso aceito: o limite por IP+e-mail e por IP já existe | **Aceita** |
| S-18 | MÉDIA | A05 | `docker-compose.yml` | Postgres (5432), API (3000), Evolution (8081) e Mailpit publicados em `0.0.0.0`; overlays de compose **somam** `ports`, então a produção herdava tudo. | Banco e API acessíveis na LAN/internet, contornando TLS e cabeçalhos do nginx | Bind em `127.0.0.1`; só 80/443 ficam abertos em produção. No override local (não versionado), `ports: !override` substitui a lista do base (que colidiria com o Postgres nativo) por só `127.0.0.1:5433` | **Corrigida e aplicada** (containers recriados; 5433 só em loopback) |
| S-22 | MÉDIA | A05 | máquina de desenvolvimento (fora do repo) | Existe um **Postgres nativo** do Windows escutando em `0.0.0.0:5432`, acessível pela rede local. | Banco com dados do projeto exposto na LAN | Não alterado (é instalação do sistema): em `postgresql.conf`, `listen_addresses = 'localhost'` e reiniciar o serviço; ou regra de firewall do Windows bloqueando a 5432 de entrada | **Observação — ação do dono da máquina** |
| S-19 | INFO | — | `servidor-dev.js` | O servidor de desenvolvimento serve qualquer arquivo sob `frontend/` (inclui `package.json`, `test/`). | Só em dev | — | **Aceita** (nunca vai a produção: lá é o nginx) |
| S-20 | INFO | A01 | — | **CSRF não se aplica**: a autenticação é `Authorization: Bearer`, sem cookies. | — | Decisão documentada; se o token migrar para cookie (S-13), CSRF passa a ser obrigatório | **Aceita** |
| S-21 | INFO | — | `rateLimit.js` | Contadores em memória do processo: com mais de uma réplica da API, os limites não são somados. | Limite efetivo = N × configurado | Usar store compartilhada (Redis) ao escalar | **Aceita** hoje (1 réplica) |

### S-06 — o que sobrou no `npm audit` e por que não foi forçado

As 4 restantes (`exceljs`, `uuid`, `glob`, `node-pg-migrate`) só têm correção por **upgrade de versão maior** e a exposição em tempo de execução é nula ou pequena:

| Pacote | Gravidade | Por que não atua em produção | Caminho |
|---|---|---|---|
| ~~`tar`, `@mapbox/node-pre-gyp` (via `bcrypt`)~~ | ~~crítica/alta~~ | **resolvido** com `bcrypt` 6 (imagem Docker reconstruída e testada) | — |
| `glob`, `node-pg-migrate` | alta | ferramenta de migração rodada por operadores, não pela API | `node-pg-migrate` 9 (testar todas as migrations) |
| `exceljs`, `uuid` | moderada | `uuid` v3 só falha com `buf` informado; o código não usa | aguardar `exceljs` novo (a "correção" sugerida é um **downgrade**) |

## O que foi revisado e está bem

- **JWT**: HS256 fixado, `iss`/`aud`, segredo ≥ 32 caracteres, exemplo recusado em produção, segredos de acesso e refresh distintos.
- **Senhas**: bcrypt com custo configurável (12); comparação contra hash fictício quando o e-mail não existe — tempos medidos iguais (~390 ms).
- **Refresh token**: opaco, só o hash SHA-256 no banco, rotação a cada uso, reuso derruba a família (testado).
- **Auditorias**: `garantirAcesso` aplicado em ~40 pontos de serviço (contagem, resultado, tratativa, evidência, importação, ERP, notificações); recurso fora do alcance = 404.
- **SQL**: nenhum `ORDER BY`/`LIMIT` montado a partir de entrada; ordenações são allowlists (`z.enum` + mapa); fragmentos interpolados são constantes; paginação limitada a 200.
- **XSS**: o frontend monta DOM por `textContent`; o único `innerHTML` recebe SVG estático; e-mails escapam todo valor.
- **IA**: chave só no backend; saída validada por schema (`count` inteiro 0–10, enums); sem *tool calling*; a IA nunca finaliza auditoria, aprova ou envia nada; o auditor confirma.
- **Logs**: `authorization`, cookie, senha e tokens redigidos; erro 500 sem stack; `audit_logs` imutável por trigger e com `ACESSO_NEGADO`/`LOGIN_FALHA`.
- **Segredos**: `.env` ignorado e nunca presente no histórico do Git; `.env.example` sem valores reais.

## Limites desta revisão (honestidade sobre profundidade)

- As ~80 rotas de auditoria foram verificadas pelo padrão (`authorize` + `garantirAcesso` no service), não função por função; os testes de IDOR cobrem **produtos** por inteiro e a lógica de `garantirAcesso`/participante, não cada endpoint de auditoria.
- Rotas de `desempenho`, `rede`, `relatorios`, `indicadores` e `central` usam `filtroEscopoSql`; foram lidas por amostragem, não auditadas linha a linha.
- Não foi feito teste de carga, fuzzing, nem varredura DAST automatizada.
- Retenção/descarte de dados (LGPD) está **documentada**, não implementada.

## Mudanças posteriores a esta revisão (não revisadas)

Entraram no código depois de 19/10/2026 e **não** passaram por esta revisão — registradas aqui para a próxima, sem
avaliação de risco:

| Data | O que mudou | Superfície |
|---|---|---|
| 19/10 | Produção atrás do proxy de borda `stocklens_proxy` (`docker-compose.prod.yml`): TLS e HSTS saem do nginx do frontend para o proxy; Postgres e API sem porta publicada; `TRUST_PROXY_HOPS` | rede, IP do cliente no limite de taxa (S-04, S-18) |
| 20/10 | Prefixo de código de barras por loja (`PUT /lojas/:id/prefixos-ean`, `produto.editar`); importação de SKUs só com estoque | cadastro, escopo por loja |
| 21–22/10 | Regionais com e-mail opcional e gestor (`regionais.email`, `regionais.gestor_usuario_id`); tela de Marcas; importação completa das planilhas comercial e de PDVs (`/lojas/importacoes/*`, `loja.importar`) com nomes de líder/gerente, telefone e e-mail da loja | dado pessoal novo (ver [lgpd-checklist.md](lgpd-checklist.md)); upload de planilha |
| 29/10 | Central executiva (`services/central/blocosExecutivos.js`, `pages/central/executiva/`; commit `7678104`) | painel agregado; usa o mesmo `montarEscopo` da Central |
| 30/10 | Setores atribuídos e "Minhas auditorias": `GET /auditorias/minhas` (`auditoria.listar`), `PUT /auditorias/:id/areas/:areaId/auditores` e `POST .../trocar-auditor` (`auditoria.equipe`), pausa pessoal `POST`/`DELETE /auditorias/:id/contagem/minha-pausa`, `POST .../contagem/estornar-lote` (`auditoria.contar`, com `blindCountGuard`) | escopo da equipe; novas tabelas `auditoria_area_auditores`, `auditoria_pausas_pessoais` (dado de jornada, ver [lgpd-checklist.md](lgpd-checklist.md)) |
| 30/10 | Prévia de recontagem e fila de justificativas: `GET /auditorias/:id/recontagem/previa` (`auditoria.recontagem`), `GET .../justificativas/pendentes` e `POST .../avaliar-lote` (`justificativa.avaliar`) | decisão em lote sobre várias justificativas |
| 03–04/11 | Setores livres: `GET .../setores/sugestoes` e `POST .../setores` (`auditoria.contar`) | auditor cria dado da auditoria durante a contagem |
| 04/11 | Recontagem por edição: `PUT /auditorias/:id/itens/:produtoId/quantidade` (tabela `auditoria_ajustes_quantidade`); mapeamento `GET .../mapeamento.xlsx` | altera a quantidade que vale no resultado; a tabela é só de inclusão por convenção, sem trigger de imutabilidade |
| 06/11 | Mapeamento com saldo e divergência: `GET /auditorias/:id/mapeamento` e `.xlsx` (mesma permissão das divergências, inclusive `auditoria.ajustar_quantidade`) | expõe o saldo importado ao AUDITOR da equipe; só com a auditoria FINALIZADA, quando ele já vê o saldo nas divergências (RN-49) |
| 04/11 | Observação e sugestão de produto na leitura sem cadastro: `POST .../contagem/scans/:clientUuid/nota` (`auditoria.contar`, com `blindCountGuard`; tabela `auditoria_leitura_notas`, commit `b813caa`) | texto livre que vai à fila do gestor e ao e-mail de notificação; só quem bipou pode gravar |
| 05/11/2026 | Apagar o catálogo inteiro da loja: `DELETE /lojas/:id/produtos` (`produto.importar`; RN-50). Confere o escopo do vínculo, recusa com catálogo em uso e grava em `audit_logs` | operação destrutiva em massa |
| 04/11 | Acesso pela rede local para testar a câmera no celular: container `stocklens_https` (porta 8443, certificado autoassinado, **fora do repositório**) e firewall do Windows alterado | ver S-23 e S-24 abaixo |

## Status atual (verificado em 05/11/2026)

Verificação pontual, feita lendo o código e a máquina de desenvolvimento, sem teste invasivo. **Não é uma nova revisão**: os achados acima
ficam como foram registrados em 19/10/2026, e a produção não foi inspecionada.

| ID | Situação em 05/11/2026 |
|---|---|
| S-06 | **Piorou.** `npm audit --omit=dev` lista 8 (5 altas, 3 moderadas, nenhuma crítica). Além das 4 já conhecidas, há novas em dependências usadas em execução: `multer` 2.4.0 e `body-parser` 1.20.8 (DoS, correção sem versão maior) e `zod` 3.25.76 (memória; correção só na versão 4). `minimatch` vem por `node-pg-migrate` |
| S-09 | Segue aberta: `usuarioService.listar` não recebe escopo |
| S-10 | Segue aberta: no Postgres de desenvolvimento o papel da API (`stocklens_app`) é superusuário e dono das 58 tabelas. [db-least-privilege.sql](db-least-privilege.sql) foi atualizado, não aplicado |
| S-13 | Segue aberta: `sessao.js` usa `localStorage`/`sessionStorage` |
| S-18 | `docker-compose.yml` segue com bind em `127.0.0.1` para Postgres, API, Evolution e Mailpit, mas ver S-25. O `docker-compose.override.yml`, descrito como não versionado, está versionado desde `c0d9d12`; o frontend (8080) nunca teve bind restrito em desenvolvimento |
| S-22 | Segue aberta: `0.0.0.0:5432` escutando no host |

Observações novas, ainda sem severidade atribuída por revisão:

| ID | Onde | Descrição | Impacto | Status |
|---|---|---|---|---|
| S-23 | máquina de desenvolvimento (fora do repo) | Regras de firewall `StockLens 8080` e `StockLens 8443` liberam a sub-rede local, e as 2 regras de bloqueio "Docker Desktop Backend" do perfil Público estão desativadas, com o Wi-Fi em perfil Público. A 8080 serve o sistema em **HTTP**. A 8443 usa certificado autoassinado, que o usuário precisa aceitar no aviso do navegador | Login e dados trafegam sem TLS pela 8080 na rede local; aceitar o aviso na 8443 não distingue um interceptador | **Aberta** · temporária; desfazer ao fim do teste. Alcance a partir de outra máquina não testado |
| S-24 | `TRUST_PROXY_HOPS` + `stocklens_https` | Há dois proxies na frente da API (`stocklens_https` e nginx do frontend), e `TRUST_PROXY_HOPS` segue no padrão 1. Quem entra pela 8443 fica com o IP do `stocklens_https` (`172.18.0.6`, presente em `audit_logs`) | Limites por IP (login, refresh) são somados entre todos os aparelhos, e a trilha perde o IP real | **Aberta** · corrigir o valor enquanto o `stocklens_https` existir |
| S-25 | container `stocklens_evolution` | Criado em 24/09/2026, antes do bind em `127.0.0.1`, e nunca recriado: publica `0.0.0.0:8081`. A chave da API não é o valor de exemplo do compose | Evolution exposta além do host enquanto o firewall permitir; regressão local de S-18 | **Aberta** · recriar o container |
| S-26 | `.gitignore` | `backend/evolution-qrcode.png` não está ignorado e existe na árvore de trabalho, sem commit | QR de conexão do WhatsApp pode entrar num commit por engano | **Aberta** |
