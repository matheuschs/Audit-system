# Threat model — StockLens (STRIDE)

Método: STRIDE sobre as fronteiras de [architecture.md](architecture.md). `Status`: **Mitigada** (controle existente e testado),
**Corrigida** (corrigida nesta revisão, com teste), **Aberta** (decisão ou obra pendente, ver [security-review.md](security-review.md)).

Probabilidade/Impacto: B(aixa) · M(édia) · A(lta).

## Ativos

| Ativo | Por que importa |
|---|---|
| Contas, senhas (bcrypt), sessões | tomar uma conta é tomar o que ela alcança |
| Matriz de permissões e escopos | define quem vê/altera o quê em cada loja |
| Resultado da auditoria, contagem, ajustes de quantidade, divergências, justificativas, não conformidades (visão derivada do resultado) | decisões e consequências financeiras; contagem **cega** não pode vazar ao auditor |
| Evidências (fotos, PDFs) | prova da tratativa; podem conter pessoas e dados de loja |
| `audit_logs` | prova de quem fez o quê; precisa ser imutável |
| Cadastro de lojas (CNPJ, endereço, dados comerciais/PDV), regionais, marcas e produtos por loja | dado comercial |
| Usuários (nome, e-mail, telefone); nomes de líder/gerente, telefone e e-mail das lojas; e-mail do gestor regional | dado pessoal (LGPD) |
| Notificações e fila de envio (`notificacoes`, `notificacao_envios`: destino e conteúdo) e regras de envio | conteúdo pode citar auditoria e divergência; regra decide quem recebe mensagem em nome da empresa |
| Desempenho do auditor (jornada, metas, feedback) | avaliação de pessoas |
| Segredos: JWT, DB, SMTP, Evolution, OpenAI, VAPID, ERP | acesso a sistemas externos e custo |

## Ameaças

| ID | STRIDE | Ativo | Ameaça / vetor | Impacto | Prob. | Severidade | Proteção | Status |
|---|---|---|---|---|---|---|---|---|
| T-01 | Elevação | Produtos | Usuário com `produto.*` troca o id na URL e lê/edita/apaga produto de outra loja (BOLA) | A | A | **ALTA** | `garantirAcessoLoja` em todo acesso; 404 | Corrigida (S-01) |
| T-02 | Info/SSRF | Rede interna | Usuário grava `endpoint` de push apontando a serviço interno; o servidor o chama | A | M | **ALTA** | allowlist de hosts no cadastro e no envio | Corrigida (S-02) |
| T-03 | Info | Auditorias | Id de auditoria de outra loja | A | M | ALTA | `garantirAcesso` em ~40 pontos; testes por perfil. Painéis agregados (Central, Agenda, Não conformidades, indicadores, desempenho) recortam por `filtroEscopoSql` | Mitigada |
| T-04 | Elevação | Perfis | Auditor envia `role`/`perms`/`loja_id` extras ou chama rota admin | A | M | ALTA | zod descarta chaves extras; `authorize` por permissão; teste | Mitigada (teste novo) |
| T-05 | Falsificação | Contas | Força bruta / password spraying | A | A | MÉDIA | bloqueio por conta (5/15 min), limite IP+e-mail, **limite por IP** | Corrigida (S-04) |
| T-06 | Falsificação | Sessão | Reuso de refresh token roubado | A | B | MÉDIA | rotação, uso único, revoga a família | Mitigada (teste novo) |
| T-07 | Falsificação | JWT | `alg:none`, token adulterado | A | B | MÉDIA | `algorithms:['HS256']`, `iss`, `aud` | Mitigada (teste novo) |
| T-08 | Info | Usuários | Enumeração por mensagem/tempo do login | M | M | BAIXA | mesma mensagem; bcrypt contra hash fictício (tempos medidos iguais) | Mitigada |
| T-09 | Adulteração | Uploads | Arquivo que mente sobre o tipo (HTML como `.png`, binário como `.csv`, zip falso) | M | M | MÉDIA | extensão + MIME + **assinatura real** | Corrigida (S-05) |
| T-10 | Adulteração | Servidor | Path traversal por nome de arquivo | A | B | MÉDIA | nome gerado (UUID); `caminhoAbsoluto` confere prefixo | Mitigada |
| T-11 | Negação | API | Importação gigante / zip bomb esgota memória | M | M | MÉDIA | teto de bytes; **teto de 200 mil linhas; conferência do diretório central do zip** | Corrigida (S-11) |
| T-12 | Negação | Custo | Loop de análises de foto gasta crédito da OpenAI | M | M | MÉDIA | **limite de 20/min por usuário** | Corrigida (S-04) |
| T-13 | Negação | API | JSON malformado/enorme tratado como 500 | B | A | BAIXA | mapeado para 400/413, sem vazar mensagem do parser | Corrigida (S-07) |
| T-14 | Info | Frontend | XSS roubando o token do `localStorage` | A | B | MÉDIA | DOM por `textContent`; **CSP sem inline** | Mitigada + (S-03); token em storage segue aberto (S-13) |
| T-15 | Info | Frontend | Clickjacking, sniffing de tipo, vazamento de referrer | B | M | BAIXA | `X-Frame-Options`, `frame-ancestors`, nosniff, referrer-policy | Corrigida (S-03) |
| T-16 | Adulteração | IA | Prompt injection numa foto/nome de produto muda a contagem | M | M | MÉDIA | saída em schema (`count` 0–10, enums); IA não decide nada; `reason` com teto; usuário confirma | Mitigada |
| T-17 | Elevação | IA | IA acionando ferramentas, SQL ou envio de mensagem | A | B | — | não há tool calling; provider só devolve schema | Mitigada (por desenho) |
| T-18 | Info | Contagem cega | Auditor vê saldo/divergência durante a contagem | A | M | ALTA | `blindCountGuard` em todas as rotas de contagem | Mitigada |
| T-19 | Repúdio | Trilha | Apagar/alterar `audit_logs` | A | B | MÉDIA | triggers de imutabilidade; `ACESSO_NEGADO` e falhas registrados | Mitigada |
| T-20 | Info | Usuários | Gestor de Auditoria lista todos os usuários (nomes, e-mails) fora do escopo | M | A | MÉDIA | nenhuma (`usuario.listar` sem escopo) | Aberta (S-09) |
| T-21 | Elevação | Banco | Credencial da API é superusuário do Postgres | A | B | MÉDIA | nenhuma | Aberta (S-10) |
| T-22 | Info | Rede | Postgres/API/Evolution publicados em `0.0.0.0` | A | M | MÉDIA | **bind em 127.0.0.1** | Corrigida (S-18); exceção local em T-29 |
| T-23 | Info | Supply chain | Dependência vulnerável | M | M | MÉDIA | `npm audit`: 14 → 4 em 19/10, nenhuma crítica; em 05/11 voltou a 8, nenhuma crítica, com `multer`, `body-parser` e `zod` em uso na API | Parcial (S-06) |
| T-24 | Info | E-mail | Injeção de cabeçalho/HTML via campo de usuário | M | B | BAIXA | templates escapam; destinatários vêm do banco, não do corpo | Mitigada |
| T-25 | Info | Segredos | Segredo no repositório ou nos logs | A | B | — | `.env` ignorado e nunca esteve no histórico; logger redige | Mitigada |
| T-26 | Elevação | Sessão | Permissão revogada continua valendo até 15 min | M | M | BAIXA | JWT curto; refresh revogado na desativação | Aceita (S-12) |
| T-27 | Info | Contas, sessões | Na rede local, captura de senha e token pela 8080 (HTTP) ou interceptação na 8443, cujo certificado autoassinado o usuário aceita no aviso | A | M | a definir | TLS só na 8443; regra de firewall limitada à sub-rede local; acesso temporário | Aberta (S-23), só na máquina de desenvolvimento |
| T-28 | Negação/Repúdio | Trilha, login | Atrás do `stocklens_https`, todos os aparelhos têm o mesmo IP: um erra a senha e os limites por IP pesam para todos, e `audit_logs` não identifica o aparelho | M | M | a definir | nenhuma enquanto `TRUST_PROXY_HOPS` ficar em 1 | Aberta (S-24) |
| T-29 | Info | Evolution | Container antigo publica `0.0.0.0:8081`, contornando o bind de T-22 | A | B | a definir | chave de API própria; recriar o container aplica o bind em `127.0.0.1` | Aberta (S-25) |

## Fora de escopo desta revisão

- Penetração ativa contra produção (não executada; ver [pentest-plan.md](pentest-plan.md)).
- Segurança física dos dispositivos dos auditores e do servidor.
- Provedores externos (OpenAI, Meta/WhatsApp, e-mail) — só o lado do StockLens.
