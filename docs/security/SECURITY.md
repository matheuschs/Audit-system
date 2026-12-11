# Política de segurança — StockLens

Documento prático, inspirado em NIST CSF e ISO/IEC 27001. **Não declara certificação nem conformidade formal.**

## Reportar uma vulnerabilidade

Escreva para **ti@example.com** com: o que foi visto, como reproduzir, o impacto e, se houver, a evidência.
Não teste em produção, não acesse dado de terceiros além do necessário para demonstrar o problema e não divulgue antes da correção.
Meta de resposta: 2 dias úteis; correção de ALTA/CRÍTICA: priorizada sobre qualquer entrega.

## Arquitetura e fronteiras

Ver [architecture.md](architecture.md) e [threat-model.md](threat-model.md). Achados e status: [security-review.md](security-review.md).

## Segredos

- Todo segredo vem de variável de ambiente (`.env` no servidor). **Nunca** no código, no frontend, em log ou em commit.
- `.env` está no `.gitignore` e nunca esteve no histórico; `.env.example` só tem nomes e valores de exemplo.
- Em produção o backend **recusa subir** com `JWT_SECRET` de exemplo ou igual ao `JWT_REFRESH_SECRET`.
- Gere segredos com `openssl rand -base64 48`. Segredos: `JWT_SECRET`, `JWT_REFRESH_SECRET`, `DATABASE_PASSWORD`, `MAIL_PASSWORD`,
  `EVOLUTION_API_KEY`, `OPENAI_API_KEY`, `VAPID_PRIVATE_KEY`, `ERP_API_KEY`, `EMAIL_HTTP_API_KEY`, `WHATSAPP_HTTP_API_KEY`.
- **Rotação imediata** se um segredo aparecer em commit, log, print ou conversa: trocar no servidor, reiniciar a API (invalida os JWT) e
  revogar a chave no provedor. Rotação periódica sugerida: a cada 12 meses e na saída de quem tinha acesso.
- Antes de commitar: `git status` e conferir que nenhum `.env`, `.pem` ou chave entrou.

## Desenvolvimento seguro

1. **Autorização no servidor, sempre.** Esconder um botão não protege nada. Toda rota: `authenticate` → `authorize(permissão)` → `validate(schema)`; todo
   recurso por id confere escopo (`auditoriaService.garantirAcesso`, `produtoService.garantirAcessoLoja`, `filtroEscopoSql`). Recurso fora do
   alcance responde **404**, não 403.
2. **Nunca** `Model.update(req.body)`: schema zod explícito com os campos aceitos; campos de poder (`role`, `perms`, `loja_id` de
   dono) ficam fora do schema de edição.
3. **SQL parametrizado.** Interpolar só constantes e allowlists (`z.enum` + mapa) — nunca `ORDER BY`/coluna vinda da requisição.
4. **Saída**: telas montam DOM com `textContent`/`el()`; não use `innerHTML`/`html:` com dado do servidor (`escapar()` existe para exceções).
5. **Upload**: passa por `middlewares/upload.js` (extensão + MIME + assinatura real). Nome do arquivo no disco é gerado.
6. **IA**: saída do modelo é dado não confiável — validar por schema, nunca decidir permissão/SQL/destinatário com ela; sem *tool calling* livre.
7. **Dependências**: `npm audit --omit=dev` a cada release; atualizar dentro da faixa; major só com teste. Lockfile versionado.
8. **Toda mudança de segurança** vem com teste em `backend/test/integration/seguranca.test.js`.
9. Revisão de código obrigatória para: autenticação, autorização, uploads, queries novas, integrações externas.

## Controles em vigor

JWT de 15 min + refresh rotativo com detecção de reuso · bloqueio de conta (5 falhas/15 min) · limites de taxa (login por IP+e-mail e por IP,
refresh, IA, upload, scans, exportação) · permissões + escopo RN-35 · contagem cega · CSP e cabeçalhos no frontend e na API · TLS e HSTS em
produção no proxy de borda (`stocklens_proxy`) · `audit_logs` imutável (trigger) com acessos negados e logins falhos · erro 500 genérico · portas do
banco/API só em `127.0.0.1` em desenvolvimento e sem porta publicada em produção (rede interna `rede-inventario`).

A máquina de desenvolvimento tem hoje um acesso temporário pela rede local (`stocklens_https`, porta 8443), fora do repositório: ver
[architecture.md](architecture.md).

## Logs e monitoramento

- **Log de aplicação** (pino): diagnóstico; redige `authorization`, cookie, senha, token.
- **`audit_logs`**: quem fez o quê (usuário, ação, entidade, IP, user-agent, contexto); imutável; visível só ao ADMIN (`/logs`).
- **Sinais que merecem alerta** (consultas prontas em `audit_logs`): vários `LOGIN_FALHA` do mesmo IP; `ACESSO_NEGADO` repetido do mesmo usuário
  (varredura de ids); `REUSO_DE_REFRESH_TOKEN`; picos de upload/importação; análises de foto acima do normal (HTTP 429 `LIMITE_IA_EXCEDIDO`).
  Ainda **não há alerta automático** — a trilha permite, a regra não existe.

## Banco e backup

- **Política a implantar/confirmar** (esta revisão não verificou se já existe rotina): backup diário do volume `pgdata` (`pg_dump`), guardado fora do servidor, com teste de restauração trimestral. Antes de migration que altere tabela crítica: `pg_dump` + plano de `migrate:down`.
- Menor privilégio: ver [db-least-privilege.sql](db-least-privilege.sql) (**pendente**, S-10).

## Acessos

Contas pessoais, nunca compartilhadas; perfil mínimo necessário; usuário que sai da empresa é desativado no mesmo dia (sessões revogadas
automaticamente). Revisão trimestral da lista de usuários e perfis ADMIN (hoje, mantenha o mínimo possível de administradores). Contas de teste
descartáveis nunca permanecem ativas.

## Incidentes

1. **Conter**: revogar sessões (`logout-all`/desativar usuário), rotacionar segredos expostos, bloquear IP no nginx se for o caso.
2. **Preservar**: não apagar `audit_logs` nem logs do container; copiar para local seguro.
3. **Avaliar**: qual dado, de quem, por quanto tempo. Se houver risco relevante a titulares: acionar o jurídico/DPO para a comunicação à ANPD e aos titulares (LGPD art. 48).
4. **Corrigir e testar**: correção + teste de regressão em `seguranca.test.js`.
5. **Registrar**: o que houve, causa, correção, lição — em `security-review.md`.

## Pendências conhecidas

S-09 (listagem de usuários sem escopo), S-10 (superusuário do banco), S-13 (token em storage do navegador), S-22 (Postgres nativo do
desenvolvedor escutando na rede), as 8 dependências apontadas pelo `npm audit` em 05/11/2026 (S-06) e, na máquina de desenvolvimento, o acesso
pela rede local (S-23, S-24), o container antigo da Evolution (S-25) e o QR code fora do `.gitignore` (S-26). Ver [security-review.md](security-review.md).
