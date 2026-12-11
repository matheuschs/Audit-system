# 07 — Riscos Técnicos e Mitigações

Ordenados por impacto no negócio. Um sistema de auditoria que produz número errado é pior que
nenhum sistema — a maior parte destes riscos é de **correção**, não de disponibilidade.

Estado revisado em 05/11/2026 contra o código (R-25 acrescentado em 09/12/2026): ✅ mitigado (com prova no código), 🔶 mitigado em
parte (o que falta está no próprio risco). Sem marca: risco preventivo ou que não pôde ser conferido
só pela leitura do código.

---

## R-01 — Vazamento da contagem cega · Impacto: CRÍTICO · 🔶 mitigado nas rotas de contagem (ver R-23)

**Risco:** o auditor descobre a quantidade esperada e "ajusta" a contagem para bater. Toda a
auditoria vira teatro. Basta um `F12` se a quantidade trafegar no JSON.

**Mitigação:**
1. A query SQL do endpoint de contagem **não seleciona** as colunas proibidas — a informação não
   sai do banco, não é uma questão de esconder na resposta.
2. Serializer com whitelist explícita (`backend/src/serializers/contagem.serializer.js`).
3. Middleware `blindCountGuard` em todas as rotas de contagem (inclusive contagem por foto e
   foto de produto sem SKU): varre recursivamente a resposta atrás de nomes e prefixos
   proibidos. Fora de produção derruba a requisição com `500 CONTAGEM_CEGA_VIOLADA`, para o
   defeito aparecer em teste; em produção remove o campo e loga o incidente com o caminho exato.
4. Teste de integração obrigatório que percorre recursivamente o JSON de resposta e falha se
   encontrar qualquer chave proibida (`test/integration/contagem.test.js`), mais o teste
   unitário do próprio guard.
5. Endpoints de resultado, timeline e evidências exigem `auditoria.analisar` ou
   `relatorio.visualizar`, que o AUDITOR não tem: ele recebe `403` **sempre**. As rotas de
   divergência deixaram de seguir essa regra em 03/11/2026 (RN-49): agora também aceitam
   `auditoria.ajustar_quantidade`, que o AUDITOR tem. Consequência em R-23.
6. `audit_logs` registra toda negação de permissão (`middlewares/authorize.js`) — inclusive a
   tentativa de um auditor ler um endpoint de resultado.
7. **Contagem visual por IA:** o modelo da OpenAI recebe só a foto e a identificação do
   produto, nunca saldo, contagem anterior ou divergência (`AIVisualCountProvider.js`).

**Risco residual:** um gestor com acesso legítimo comunicar valores verbalmente ao auditor.
Fora do alcance do software — mitigável apenas por processo.

---

## R-02 — Perda de bipagens por queda de conexão · Impacto: CRÍTICO · 🔶 mitigado em parte

**Risco:** o auditor bipa 800 itens no depósito sem sinal, a aba fecha, tudo se perde. A equipe
recomeça a contagem — custo real de horas e credibilidade.

**Mitigação:**
- Persistência em **IndexedDB antes de qualquer rede** (não `localStorage`: limite ~5 MB e
  gravação síncrona que trava a UI).
- A UI atualiza otimista; nunca espera resposta do servidor.
- `SyncEngine` com backoff exponencial + retomada automática nos eventos `online`/`visibilitychange`.
  Só sai da fila o que o servidor confirmou (`aceitos` ou `duplicados`).
- Indicador permanente de leituras pendentes na tela de contagem ("Enviando N", "N na fila").
- Finalização do setor exige "Nenhuma leitura deste setor pendente de sincronização"
  (`SetorFinalizarPage.js`).
- A foto, a observação ou a sugestão do produto sem cadastro também ficam no IndexedDB (store
  `fotos`, `fotoQueue.js`) até serem enviadas.
- Ao encerrar a contagem, a leitura que ainda não subiu do aparelho de quem encerra bloqueia a
  ação (`SYNC_PENDENTE`, `services/auditoria/guards.js`), inclusive nas auditorias de setores
  livres. As leituras presas em aparelhos de outros auditores não aparecem para esse bloqueio.

**Situação no código (05/11/2026):** o aviso `beforeunload` com fila não vazia, previsto aqui, **não
existe** na tela de contagem (só nas telas de importação de lojas e de usuários). Como a fila é
persistente, fechar a aba não perde leituras — elas sobem na próxima abertura —, mas o auditor não
é avisado de que saiu com pendências.

**Risco residual:** o usuário limpar os dados do navegador. Mitigação parcial: sync frequente
(lotes de até 25 leituras a cada 4 s) mantém a janela de perda pequena.

---

## R-03 — Duplicidade por reenvio de lote · Impacto: ALTO · ✅ mitigado

**Risco:** timeout de rede após o servidor gravar; cliente reenvia; contagem duplica.
Produto com 12 unidades vira 24 e gera uma "sobra" inexistente.

**Mitigação:** `UNIQUE (contagem_id, client_uuid)` + `ON CONFLICT DO NOTHING`. O UUID é gerado no
dispositivo antes da primeira tentativa e nunca muda entre reenvios. A resposta devolve
`aceitos` e `duplicados` separadamente para o cliente limpar a fila corretamente.

**Prova:** constraint em `db/migrations/1700000008_contagem.js`, `ON CONFLICT` em
`repositories/scan.repository.js` e cobertura em `test/integration/contagem.test.js`.

---

## R-04 — Erro de arredondamento financeiro · Impacto: ALTO

**Risco:** `NUMERIC` mal usado ou aritmética em `float` produz centavos de diferença que, somados
em 50 mil SKUs, invalidam o relatório. Pior: o número está "quase certo", ninguém percebe.

**Mitigação:**
- `NUMERIC` em todas as colunas financeiras; **`FLOAT` proibido** por revisão de schema.
- Cálculo agregado feito **em SQL**, não em JavaScript (o Node não tem decimal nativo).
- Quando o cálculo precisar ocorrer em JS, usar inteiros de centavos ou `decimal.js`.
- Arredondamento só na borda: valores por item com 2 casas, `SUM` sobre valores já arredondados
  (define-se a ordem para que o total da tela sempre bata com a soma das linhas).
- Teste comparando `SUM(itens)` com o total materializado em `auditoria_indicadores`.

---

## R-05 — Dupla contagem física do mesmo item · Impacto: ALTO · 🔶 mitigado em parte

**Risco:** dois auditores contam a mesma prateleira. O sistema soma corretamente — e reporta
sobra que não existe. É erro de processo que o sistema legitima com um número.

**Mitigação:**
- Divisão por área com auditor designado (seção 37) — implementada como **contagem por setores**
  (`/auditorias/:id/setores`), com ordem reordenável e regra de sequência
  (`services/contagem/setorSequencia.js`).
- Alerta em tempo real: produto bipado em duas áreas distintas por auditores distintos gera aviso
  na tela do gestor.
- Relatório de "produtos contados em múltiplas áreas" antes de finalizar a contagem.
- A recontagem cega (contagem 2) é a rede de segurança final.

**Situação no código (05/11/2026):** o alerta em tempo real ao gestor e o relatório de produtos
contados em múltiplas áreas não foram encontrados no código. Nas auditorias de setores livres
(RN-47/48), o setor é aberto a toda a equipe, sem auditor designado, e não há recontagem cega:
ali a mitigação é ver na leitura o setor e quem bipou, a coluna de setores nas divergências e o
mapeamento (saldo, bipado, divergência e quem bipou em que coluna e linha). Nas auditorias anteriores, continua sendo a divisão por
setores e a recontagem cega. A divisão por área deixou de impedir a dupla contagem nas auditorias
novas.

---

## R-06 — Snapshot alterado após início · Impacto: CRÍTICO · 🔶 mitigado em parte

**Risco:** alguém reimporta o saldo no meio da auditoria (por engano ou má-fé) e a divergência
desaparece.

**Mitigação:** trigger de banco bloqueando `UPDATE`/`DELETE` em `auditoria_snapshot_itens` com o
snapshot congelado; `hash_conteudo` gravado no congelamento e reconferido no encerramento;
arquivo original preservado com SHA-256; guarda de status impedindo importação fora de `PREPARANDO`.

**Situação no código (05/11/2026):** os triggers existem (`db/migrations/1700000007_importacao_snapshot.js`)
e há teste do banco recusando a alteração (`test/integration/auditoria.test.js`). A guarda de
importação (`guards.podeImportarSaldo`) aceita `RASCUNHO`, `AGENDADA` e `PREPARANDO`. O
`hash_conteudo` é gravado e exibido, mas **a reconferência no encerramento não foi encontrada**:
`encerramentoService.js` não consulta o hash.

**Atualização (08/12/2026, migration 069):** o cabeçalho do snapshot congelado (`hash_conteudo` e
totais) passou a ser imutável por trigger e itens de versão substituída também; a reconferência do
hash no encerramento segue não existindo (risco aceito).

---

## R-07 — Parâmetro alterado muda auditoria antiga · Impacto: ALTO · ✅ mitigado

**Risco:** administrador ajusta a faixa "CRÍTICA" de R$ 1.000 para R$ 5.000. Relatórios de meses
anteriores mudam retroativamente. Auditoria deixa de ser prova.

**Mitigação:** `auditorias.parametros_congelados` (JSONB) preenchido no início. Todo cálculo usa a
cópia congelada. Teste: alterar configuração global e verificar que o recálculo de uma auditoria
finalizada produz resultado idêntico.

---

## R-08 — Importação lenta ou que estoura memória · Impacto: MÉDIO · ✅ mitigado

**Risco:** XLSX de 80 mil linhas lido inteiro em memória derruba o container.

**Mitigação implementada:**
- CSV por stream; XLSX com leitor por linha (`WorkbookReader` do `exceljs`).
- **Fallback em memória** só para XLSX de até 8 MB e só depois de o streaming falhar: o
  `WorkbookReader` do exceljs 4.4.0 falha (~70% das vezes, de forma não determinística) quando
  `xl/workbook.xml` é a última entrada do zip — e quem gera arquivos assim é o próprio exceljs,
  inclusive o modelo de planilha que o sistema oferece para baixar (`parserXlsx.js`).
- Teto de linhas por importação (`IMPORTACAO_MAX_LINHAS`, padrão 200 mil; usuários e lojas têm
  teto próprio de 1.000) — a leitura para no teto, sem varrer o resto.
- Defesa contra **zip bomb**: o diretório central do `.xlsx` é conferido antes de descompactar
  (tamanho total, nº de entradas, razão de compressão; Zip64 recusado) —
  `utils/limitesImportacao.js`. Assinatura binária do arquivo conferida no upload.
- Gravação do snapshot em lote com um único `INSERT ... SELECT FROM UNNEST(...)`.
- Limite de tamanho de upload configurável (`STORAGE_MAX_FILE_MB`; planilha aceita 5×).

**Não implementado** (previsto no planejamento original): carga via `COPY FROM STDIN` para tabela
de staging e processamento assíncrono com status consultável. A importação roda dentro da
requisição; o volume real da empresa não exigiu isso até aqui.

---

## R-09 — N+1 e degradação com volume · Impacto: MÉDIO

**Risco:** tela de divergências com 3 mil itens fazendo uma query por item.

**Mitigação:** repositórios devolvem dados já agregados (JOIN único); paginação keyset;
`EXPLAIN ANALYZE` obrigatório nas 10 queries principais durante a Fase 6; teste de carga com
massa de 50 mil SKUs e 200 mil scans antes do go-live; log de queries acima de 500 ms.

---

## R-10 — Relógio do dispositivo incorreto · Impacto: MÉDIO · 🔶 mitigado em parte

**Risco:** tablet com data errada produz cronologia de scans impossível e invalida a trilha.

**Mitigação:** `lido_em` (device) e `registrado_em` (servidor) gravados separadamente. **Toda
ordenação, relatório e cálculo usa `registrado_em`.** `lido_em` serve apenas para diagnóstico e
para ordenar leituras dentro de um mesmo lote offline. Divergência > 5 min gera aviso na sync.

**Exceção deliberada — jornada do auditor (Meu Desempenho):** para medir *quando o trabalho
aconteceu*, `registrado_em` mente (o auditor trabalha offline e sincroniza tudo no fim).
`services/calculo/jornada.js` (`instanteConfiavel`) usa `lido_em` **limitado** pelo servidor:
nunca depois da chegada (mais tolerância) nem antes do início da auditoria; fora disso o instante
é trocado pelo do servidor e a troca é contada e exibida, para virar chamado de manutenção do
coletor.

**Situação no código (05/11/2026):** o aviso na sync para divergência > 5 min não foi encontrado.

---

## R-11 — Sessão em dispositivo compartilhado · Impacto: MÉDIO · 🔶 mitigado em parte

**Risco:** tablet passa de auditor para auditor e as bipagens ficam atribuídas à pessoa errada,
destruindo a atribuição de responsabilidade.

**Mitigação:** access token de 15 min; botão "Trocar auditor" proeminente na tela de contagem que
sincroniza a fila e limpa a sessão; `dispositivo_id` gravado junto com `usuario_id` em cada scan;
bloqueio automático por inatividade configurável.

**Situação no código (05/11/2026):** o access token de 15 min e o `dispositivo_id` por scan
existem; o botão "Trocar auditor" da tela de contagem e o bloqueio por inatividade não foram
encontrados (o parâmetro `desempenho.janela_inatividade_minutos` é de medição de jornada, não de
bloqueio de sessão). O "Trocar auditor" que existe hoje, em `detalheSetores.js`, é outra coisa: o
gestor troca o responsável de um setor atribuído.

**Revalidação da sessão (Dezembro/2026):** o access token continua sendo um JWT de 15 min, mas a
cada requisição o `authenticate` confere, com cache em memória por processo e TTL curto
(`SESSAO_REVALIDACAO_TTL_SEGUNDOS`, padrão 15 s), se o usuário segue ativo, se a sessão (família do
refresh token) segue viva e se perfis, escopos e permissões são os do token. Desativar, excluir,
mexer em vínculos, trocar senha ou sair vale na requisição seguinte no processo que fez a escrita e,
nos demais, em até o TTL. A conferência é UMA consulta ao banco, e requisições simultâneas do mesmo
token com cache frio dividem essa consulta (a carga em voo é compartilhada; erro não é guardado; o
cache tem teto de 5000 entradas).

**Bloqueio de login (Dezembro/2026):** o limite de falhas por CONTA (`usuarios.tentativas_login`) foi
trocado por um limite por e-mail + IP, em memória (`services/auth/bloqueioLogin.js`): 5 falhas
bloqueiam só aquele IP por 15 min, com a mesma resposta para e-mail existente ou não, e ninguém
trava a conta de outra pessoa de outro IP. Como isso deixa a força bruta distribuída por muitos IPs
contra UMA conta sem teto, há um contador global por e-mail: acima de `LOGIN_ATRASO_LIMIAR_FALHAS`
(30 em 15 min, todos os IPs) cada tentativa para aquele e-mail espera 1 s, 2 s, 4 s... até
`LOGIN_ATRASO_MAX_MS` (5 s), sem bloquear o dono, e um `LOGIN_FALHA` agregado
(`FORCA_BRUTA_DISTRIBUIDA`) é registrado uma vez por janela. Os contadores são por processo e os
Maps têm teto duro de 50 mil entradas (descarte do mais antigo).
**Risco residual aceito:** o teto duro permite que quem despeje 50 mil e-mails aleatórios empurre para fora (descarte do mais antigo) o contador global do e-mail alvo e zere o atraso progressivo dele. O custo para o atacante é alto (50 mil tentativas, cada uma cobrada pelo limite por IP), e o bloqueio por e-mail + IP segue valendo; por isso não há mitigação adicional.

---

## R-12 — Recontagem tendenciosa · Impacto: MÉDIO · 🔶 mitigado em parte

**Risco:** na 2ª contagem o auditor lembra o que contou antes e repete pelo hábito.

**Mitigação:** a 2ª contagem também é cega (não mostra nem a 1ª contagem); ordem da lista de
recontagem embaralhada; parâmetro opcional exigindo auditor diferente na recontagem
(`recontagem.exigir_auditor_diferente`).

**Situação no código (05/11/2026):** o embaralhamento existe (`contagem.embaralhar_lista_recontagem`,
`recontagemListaService.js`). O parâmetro `recontagem.exigir_auditor_diferente` **está declarado em
`config/parametros.js`, mas nenhum código do backend o lê**: mudá-lo não tem efeito. E tudo isto só
vale nas auditorias anteriores aos setores livres; nas novas não há segunda contagem cega (R-23).

---

## R-13 — Transação longa no encerramento · Impacto: MÉDIO

**Risco:** encerrar auditoria de 50 mil SKUs numa transação de 30 s trava o banco e pode dar timeout.

**Mitigação:** cálculo pesado feito **antes** da transação (recálculo idempotente do resultado);
a transação de encerramento apenas valida, materializa indicadores e troca status;
advisory lock impede execução concorrente; `statement_timeout` configurado.

---

## R-14 — Crescimento de `auditoria_scans` · Impacto: BAIXO (médio prazo)

**Estimativa:** 100 lojas × 4 auditorias/ano × 30 mil scans = ~12 milhões de linhas/ano.
Confortável para o PostgreSQL por vários anos.

**Mitigação preventiva:** schema já compatível com particionamento por `RANGE (registrado_em)`;
índices desenhados com a chave de partição; política de arquivamento (não exclusão) documentada.

---

## R-15 — Armazenamento de evidências · Impacto: BAIXO · 🔶 mitigado em parte

**Risco:** fotos de celular (3–8 MB) em volume de container; perda em recriação do container.

**Mitigação:** abstração `config/storage.js` desde o início (local em dev, S3/MinIO em produção
sem alterar chamador); volume Docker nomeado; compressão de imagem no cliente antes do upload
(canvas, máx. 1600px / ~500 KB); SHA-256 para deduplicação e prova de integridade.

**Situação no código (05/11/2026):** a abstração existe, mas **só o driver local está
implementado** — `STORAGE_DRIVER` aceita `s3` na validação de `env.js`, mas não há driver S3 em
`storage.js`. Em produção, as evidências vivem no volume nomeado `uploads` do backend, que
precisa entrar na rotina de backup junto com o banco (`db/backup.mjs` só cobre o PostgreSQL). A
redução no aparelho (lado maior até 1600px, JPEG 0,8) estava confirmada na foto do produto sem SKU
(`pages/contagem/fotoProdutoSemSku.js`, removida em 12/11/2026 junto com a exigência da foto). O envio de evidência da tratativa
(`components/tratativa/UploaderEvidencia.js`) não reduz a imagem.

---

## R-16 — Câmera como leitor de código de barras · Impacto: BAIXO · ✅ mitigado (Fase 8+)

**Risco:** a `BarcodeDetector API` não existe em iOS Safari; taxa de erro alta em luz baixa de estoque.

**Mitigação implementada:** leitor USB/Bluetooth (que se comporta como teclado) continua sendo o
caminho principal e não exige nada especial do navegador; digitação manual é sempre disponível.

A câmera (`frontend/src/components/contagem/LeitorCamera.js`) tem **dois motores**:

1. `BarcodeDetector` nativa, quando o navegador a oferece (Chrome no Android) — acelerada pelo
   sistema, mais barata em bateria e com mais formatos.
2. `frontend/src/components/contagem/decodificadorEan.js`, decodificador próprio de EAN-13,
   EAN-8, UPC-A e UPC-E, quando não oferece — que é o caso de **todo iPhone**, porque todo
   navegador no iOS é WebKit e o Safari não implementa a API.

A versão anterior tinha só o motor nativo e escondia o botão onde a API faltava, deixando a frota
de iPhones sem câmera. O decodificador próprio fecha isso sem contrariar o "zero dependências" do
frontend (ver `docs/06-estrutura-de-pastas.md`): são ~400 linhas, sem WASM e sem pipeline de build,
porque as quatro simbologias de varejo são de largura fixa e todas têm dígito verificador.

**O que segura a taxa de erro** (o segundo risco do enunciado, "luz baixa de estoque"):

- Limiar de preto/branco por histograma **de cada linha**, não fixo — prateleira na sombra, em que
  o branco do papel chega como cinza 95, continua legível.
- Guarda inicial e final **mais zona de silêncio dos dois lados**, e dígito verificador GS1
  obrigatório. Medido: sem a guarda final, 4 falsos positivos em 3.000 quadros de ruído (todos
  UPC-E, o mais curto); com ela, 0 em 30.000. Ler o produto errado é pior que não ler.
- Lanterna quando o navegador expõe `track.getCapabilities().torch`.

**Requer contexto seguro.** `getUserMedia` só existe em HTTPS ou `localhost`; fora disso o
navegador nem expõe `navigator.mediaDevices`, `LeitorCamera.suportado()` devolve falso e o botão
não aparece — leitor físico e teclado seguem funcionando. Em produção, isso significa que o TLS do
proxy de borda (rede `stocklens_proxy`, ver `docker-compose.prod.yml`) não é opcional para quem quiser
usar a câmera — o mesmo vale para a foto do produto sem SKU e para a contagem visual por IA. Na
rede local de desenvolvimento, quem cumpre esse papel é o `stocklens_https`, na porta 8443 (R-24).

**Limitação que permanece:** códigos sem dígito verificador válido não são lidos pela câmera (por
desenho). Cadastro de produto com código interno arbitrário continua dependendo do leitor físico
ou da digitação, que não conferem nada.

---

## R-17 — Ambiente de desenvolvimento ausente · Impacto: BAIXO · ✅ resolvido

**Situação original (Fase 0):** Git presente; Node.js, Docker e PostgreSQL não instalados.

**Situação atual:** resolvido. Node.js 22+ (`engines` do backend) e PostgreSQL 16 instalados, e
Docker Desktop rodando o compose (`stocklens_postgres`, `stocklens_backend`, `stocklens_frontend`). Cuidados que
ficaram desta máquina:

- Node e PostgreSQL nativos **fora do `PATH`** — comandos precisam do caminho completo.
- Existe um PostgreSQL nativo na porta 5432 com dados reais; por isso o
  `docker-compose.override.yml` local (não versionado) publica o Postgres do container em
  `127.0.0.1:5433`, e o `.env` de execução nativa aponta para essa porta.
- Os containers só enxergam dependência nova de `package.json` depois de reconstruir a imagem
  do backend (`docker compose build backend`).

---

## R-18 — Backup e restauração · Impacto: CRÍTICO (Fase 7) · 🔶 restore por validar

**Risco:** sem backup, um erro de operação, uma falha de disco ou uma migration mal escrita apaga
o único registro de auditorias que, para efeito legal e operacional, são a prova do que foi contado.

**Mitigação:** `db/backup.mjs` — `pg_dump` em formato custom (`-Fc`, comprimido), com retenção
configurável (padrão 14 dias, `--manter=N`). `db/restore.mjs` — `pg_restore`, com duas travas
deliberadas: exige `--para=<banco>` explícito (sem valor padrão) e recusa restaurar por cima do
banco configurado em `DATABASE_NAME` sem a flag extra `--eu-sei-o-que-estou-fazendo`. Nenhum dos
dois agenda nada sozinho — não existe infraestrutura de cron neste projeto (mesma decisão já
registrada na Fase 6; os pollers de ERP e de notificações em `backend/src/jobs/` são `setInterval`
dentro da API, não um agendador genérico); em produção, um agendador do sistema operacional
(`cron`, Task Scheduler) chama `backup.mjs` diariamente. O backup cobre só o PostgreSQL: o volume
`uploads` (evidências, arquivos de importação, fotos) precisa de cópia própria (ver R-15).

**O que foi testado, e o que não foi.** `backup.mjs` rodou de verdade contra o banco de
desenvolvimento e produziu um arquivo válido (confirmado com `pg_restore --list`: todas as
tabelas, sequências e funções do schema presentes no arquivo). A restauração em si — criar um
banco novo e popular com os dados — **não foi exercitada de ponta a ponta**: a role de runtime
da aplicação (`stocklens_app`) não tem `CREATEDB`, e é assim de propósito — a mesma restrição de menor
privilégio que impede a aplicação de fazer qualquer coisa além do que ela precisa para operar.
Restaurar um backup é operação de DBA/operação, não de aplicação, e por isso exige uma credencial
separada com `CREATEDB` (ou superusuário) — que esta máquina de desenvolvimento não tinha à mão
no momento da revisão. **Antes de confiar neste procedimento em produção, alguém com essa
credencial precisa rodar `restore.mjs` uma vez de verdade e comparar os dados restaurados com a
origem** (nota de 05/11/2026: no Postgres do container de desenvolvimento, `stocklens_app` é hoje superusuário e tem `CREATEDB`, ver S-10 em `docs/security/security-review.md`; o menor privilégio descrito acima é o desenho, ainda não aplicado ali) — não é uma formalidade, é a única forma de saber que o par backup/restore realmente
fecha o ciclo.

---

## R-19 — Regra do prefixo de EAN divergir entre aparelho e servidor · Impacto: ALTO · 🔶 mitigado em parte

**Risco:** desde 20/10/2026 cada loja pode cadastrar até 10 prefixos de código de barras; um
EAN-13 que começa com o prefixo da loja tem a SKU embutida nos dígitos seguintes
(`7891033 | 51146 | 4`). A regra existe duas vezes — `backend/src/utils/prefixosEan.js` e o
espelho `frontend/src/utils/prefixosEan.js`, que o aparelho usa para resolver o bip offline. Se
uma mudar sem a outra, aparelho e servidor discordam sobre o mesmo bip: a contagem cai em um
produto no celular e em outro no servidor, sem erro visível. E sem o prefixo como trava, os
dígitos de qualquer EAN seriam lidos como SKU, e como a maioria dos números de 5 dígitos é SKU de
verdade, a leitura cairia no produto errado em silêncio.

**Mitigação:** prefixo obrigatório como trava (sem prefixo cadastrado, nada é extraído); formato
validado (4 a 10 dígitos); dígito verificador GS1 conferido (`utils/codigoBarras.js`); testes dos
dois lados — `backend/test/unit/prefixosEan.test.js`, `backend/test/integration/prefixoEan.test.js`
e `frontend/test/prefixosEan.test.js`. Os comentários dos dois arquivos apontam um para o outro.

**Risco residual:** nada impede, mecanicamente, alterar um arquivo e esquecer o outro — os testes
de cada lado só pegam a divergência se cobrirem o mesmo caso.

---

## R-20 — Contagem visual por IA: número errado, custo e dependência externa · Impacto: MÉDIO · 🔶 mitigado em parte

**Risco:** a contagem por foto (`docs/10-contagem-visual-ia.md`) depende de um serviço pago e
externo (OpenAI Vision). O modelo pode contar errado (produtos sobrepostos, luz ruim, mais de uma
SKU na foto), a chamada pode falhar ou demorar, e um uso descontrolado gera custo.

**Mitigação:**
- Desligada por padrão (`VISUAL_COUNT_ENABLED=false`); ligada sem `OPENAI_API_KEY`, o servidor
  não sobe (`env.js`). Modelo configurável (`OPENAI_VISION_MODEL`), nunca hardcoded.
- **A IA sugere, o auditor confirma:** nenhuma quantidade é gravada sem `confirmar()` explícito
  do próprio auditor que capturou a foto (`VisualCountingService.js`).
- Resposta estruturada e validada com zod: até `visual_count.max_itens_por_foto` unidades por foto
  (padrão 50 desde 03/11/2026; teto absoluto de 100 no banco), qualidade, confiança e recomendação
  de nova foto; limites de itens por foto, tentativas e tamanho de imagem são parâmetros
  (`visual_count.*`), congelados por auditoria. Conferida contra a OpenAI real com uma foto de 18
  unidades (commit `7246e4e`). Contar muitos itens idênticos é onde o modelo mais erra; o valor
  confirmado pelo auditor fica gravado ao lado do da IA.
- Rate limit próprio por usuário (`RATE_LIMIT_IA_MAX`), timeout (`OPENAI_TIMEOUT_MS`).
- Contagem cega preservada: o modelo nunca recebe saldo, contagem anterior ou divergência, e a
  rota passa pelo `blindCountGuard` (R-01).
- Isolamento: só `services/ia/AIVisualCountProvider.js` importa o SDK `openai`.

**Risco residual:** em produção, o backend precisa de saída de rede para a API da OpenAI (por
isso a `rede-inventario` não é `internal: true`), e a foto do estoque sai do ambiente do Grupo
Exemplo. Esse envio a terceiro já aparece no inventário de dados de
`docs/security/lgpd-checklist.md` e precisa ser levado em conta antes de ligar a funcionalidade em
produção.

---

## R-21 — Jobs dentro do processo da API · Impacto: MÉDIO (ao escalar)

**Risco:** `jobs/erpPoller.js` e `jobs/notificacaoPoller.js` são `setInterval` no mesmo processo
da API. Com mais de uma réplica do backend, cada réplica roda os pollers — sincronização de ERP
duplicada e detecção de condições pendentes repetida.

**Mitigação atual:** os dois começam desligados (`ERP_POLL_ENABLED`, `NOTIFICACAO_POLL_ENABLED`);
a fila de envio é a tabela `notificacao_envios`, com chave de idempotência `UNIQUE` +
`ON CONFLICT DO NOTHING` (`services/notificacao/chaveDedupe.js`), desenhada justamente para que
duas réplicas detectando a mesma condição não gerem aviso duplicado; o
encerramento gracioso para os pollers antes de fechar o pool. A topologia de produção hoje é de
**uma réplica só** — nesse cenário o risco não se materializa.

**Pendente, se escalar:** lock distribuído (advisory lock ou Redis) em volta de cada ciclo, ou
worker separado — o mesmo item que ficou pendente no backlog do cache (`docs/01-arquitetura.md`, 1.2).

---

## R-22 — IP real do cliente atrás de dois proxies · Impacto: MÉDIO

**Risco:** em produção a API fica atrás de dois proxies (proxy de borda `stocklens_proxy` + nginx do
frontend). Com o `trust proxy` errado, `req.ip` vira o IP do proxy: o rate limit de login por IP
passa a bloquear todo mundo junto (ou ninguém), e o `audit_logs` grava o mesmo endereço para
todos os acessos — a trilha perde valor de prova.

**Mitigação:** `TRUST_PROXY_HOPS` (1 em dev, `2` fixado em `docker-compose.prod.yml`), lido por
`app.js` (`app.set('trust proxy', …)`). Backend e Postgres sem porta publicada em produção; em
dev, só em `127.0.0.1`.

**Risco residual:** mudar a topologia (tirar ou acrescentar um proxy) exige ajustar
`TRUST_PROXY_HOPS` junto — um valor alto demais deixa o cliente forjar o IP por
`X-Forwarded-For`. É o que acontece hoje na máquina de desenvolvimento, no sentido contrário: o
acesso por `stocklens_https` passa por dois proxies e `TRUST_PROXY_HOPS` segue em 1, então `req.ip` tende
a ser o do container `stocklens_https` (R-24).

---

## R-23 — Auditor enxerga saldo e divergência (RN-49) · Impacto: ALTO

**Risco:** desde 03/11/2026 a recontagem das auditorias de setores livres é a edição da quantidade
na tela de divergências. Para editar, o auditor vê saldo, lido e divergência, e pode ajustar o número
até bater com o saldo. É o cenário de R-01, depois de encerrada a contagem. Foi decisão do usuário
(comentário em `routes/auditorias.routes.js`, RN-49), não um defeito de implementação.

**Mitigação:**
- A tela e as rotas de contagem continuam cegas (`blindCountGuard`, R-01).
- A edição só vale em auditoria de setores livres, por quem é da equipe ou tem `auditoria.analisar`,
  e depois de encerrada a contagem (`resultadoService.ajustarQuantidade`, erros
  `AJUSTE_SO_SETORES_LIVRES` e `FORA_DA_JANELA_DE_AJUSTE`).
- Cada edição é uma linha nova em `auditoria_ajustes_quantidade`, com autor e valor anterior; as
  leituras não mudam, e o valor lido continua à vista ao lado do editado.
- Resultado completo, timeline e evidências continuam fora do alcance do auditor.

**Lacuna na leitura:** `auditoria.ajustar_quantidade` abre `GET /divergencias`,
`/divergencias/resumo`, `/indicadores`, `/itens/:produtoId`, `/mapeamento` e `/mapeamento.xlsx` **sem olhar o status
nem o tipo da auditoria**: os controllers só conferem o acesso à auditoria. Nas auditorias anteriores,
com recontagem por rodada, nada no caminho dessas rotas impede o auditor de ler o resultado da
contagem 1 durante a contagem 2, que RN-17 diz ser cega. Constatado por leitura do código, não
exercitado em execução.

---

## R-24 — HTTPS local improvisado (`stocklens_https`) · Impacto: MÉDIO (temporário)

**Risco:** para a câmera funcionar no celular na rede local, a máquina de desenvolvimento ganhou em
04/11/2026 o container `stocklens_https` (porta 8443), fora do repositório, e alterações no firewall do
Windows. Nada disso se reconstrói a partir do repositório, o certificado autoassinado vale para um
único IP, e o sistema fica alcançável por outros aparelhos da rede. Por haver dois proxies com
`TRUST_PROXY_HOPS=1`, o rate limit de login por IP e o `audit_logs` tendem a tratar todos os
aparelhos que entram por ali como um só endereço (R-22).

**Mitigação:** produção não usa este caminho (TLS no proxy de borda, R-22). Backend e Postgres
continuam publicados só em `127.0.0.1`.

**Como desfazer ao fim do teste:** `docker rm -f stocklens_https`; apagar as regras de firewall
`StockLens 8080` e `StockLens 8443`; reativar as regras de bloqueio do Docker no perfil
Público (`netsh advfirewall firewall set rule name="Docker Desktop Backend" dir=in profile=public new enable=yes`).
A configuração e o certificado ficam em `%USERPROFILE%\.sl-https`.

---

## R-25 — Exclusão de usuário e índices de FK · Impacto: BAIXO · ✅ mitigado

Apagar um usuário faz o Postgres varrer cada tabela com FK para `usuarios`; sem índice, `produtos` (~756 mil linhas) e `produtos_codigos_barras` (~650 mil) custavam ~760 ms por usuário (5 varreduras) e estouravam o statement timeout de 30 s no teardown dos testes. A migration 70 indexa essas 5 colunas (`created_by`, `updated_by`, `deleted_by`), com `CREATE INDEX CONCURRENTLY` (sem bloquear escrita) e índice parcial. **Regra:** FK nova para `usuarios` em tabela que vai crescer (acima de ~8 MB) leva índice; `indicesFkUsuarios.test.js` falha se faltar.
