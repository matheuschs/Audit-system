# 05 — Contrato da API REST

Base: `/api/v1` · Autenticação: `Authorization: Bearer <access_token>` (exceto `/auth/login`,
`/auth/refresh` e `/auth/logout`). `GET /api/v1` responde `{ sistema: "StockLens", versao: "v1" }`.
As rotas de saúde (`/health`, `/health/ready`) ficam **fora** da base, na raiz do servidor.

## Convenções

**Envelope de listagem** (paginação keyset onde há volume):
```json
{ "data": [...], "meta": { "limit": 50, "cursor": "eyJpZCI6NDIx", "tem_mais": true } }
```

**Envelope de erro** — sempre com código estável para o frontend tratar:
```json
{ "error": { "codigo": "TRANSICAO_INVALIDA", "mensagem": "...", "detalhes": [ ... ] } }
```

**Códigos HTTP**: `400` validação · `401` sem token · `403` sem permissão/escopo · `404` inexistente
ou fora do escopo · `409` conflito de estado/concorrência · `422` regra de negócio não satisfeita
· `429` rate limit · `502` sistema externo indisponível (`SERVICO_EXTERNO_INDISPONIVEL`).

**Idempotência**: `POST /scans` usa `client_uuid` no corpo (leitura repetida volta em
`duplicados`); a foto da pendência é idempotente por leitura (`:clientUuid`) e a análise de foto
por IA por `capture_uuid`. Não existe header genérico `Idempotency-Key` — a idempotência é do
contrato de cada rota que precisa dela.

**Permissões**: cada rota declara a sua via `authorize(...)`; quando a lista traz mais de uma,
basta **qualquer uma** (`authorizeTodas` é a exceção, e está indicada onde é usada). O perfil
ADMIN passa por qualquer `authorize`; `exigirPerfil` checa o perfil vinculado direto, sem esse
atalho, e está indicado nas rotas que o usam.

---

## Autenticação

```
POST   /auth/login                  { email, senha }  → { access_token, refresh_token, expira_em,
                                       usuario{id,nome,email}, permissoes[], vinculos[], deve_trocar_senha }
POST   /auth/refresh                { refresh_token } → nova sessão (rotativo: o token apresentado é revogado)
POST   /auth/logout                 { refresh_token? } → 204 — revoga o refresh token informado
POST   /auth/logout-all             (autenticado) revoga todas as sessões → { sessoes_encerradas }
GET    /auth/me                     (autenticado) { usuario, permissoes, vinculos }
POST   /auth/trocar-senha           (autenticado) { senha_atual, senha_nova } — encerra todas as
                                       sessões; o cliente precisa autenticar de novo
```

Sem `authorize`: são rotas do próprio usuário. `/auth/login` tem dois limites (por IP e por
IP+e-mail) e `/auth/refresh` um por IP — ver "Rate limiting".

**Revalidação do access token.** O JWT dura 15 min, mas a cada requisição autenticada o servidor confere
(com cache em memória de `SESSAO_REVALIDACAO_TTL_SEGUNDOS`, padrão 15 s) que o usuário segue ativo e
não excluído, que a sessão (claim `fam`, a família do refresh token) não foi encerrada e que perfis,
escopos e permissões do token são os atuais. Se não forem, a resposta é `401` e o cliente renova a
sessão (`/auth/refresh`) ou volta ao login. Desativar/excluir o usuário, mexer nos vínculos, logout,
logout-all e troca/reset de senha invalidam o cache no processo que fez a escrita (efeito na requisição
seguinte); em outros processos a janela máxima é o TTL. Tokens emitidos antes desta versão não têm `fam`
e só passam pelas demais checagens.

**Bloqueio por tentativas de login.** Cinco senhas erradas do mesmo **e-mail a partir do mesmo IP**
bloqueiam esse par por 15 min: as tentativas seguintes (mesmo com a senha certa) respondem
`401 CONTA_BLOQUEADA`. O contador é o mesmo para e-mail cadastrado e inexistente (não há linha no banco
para quem não existe), então a sequência de respostas não revela se a conta existe, e quem erra de um IP
não bloqueia o dono da conta em outro. O estado fica em memória do processo (reiniciar o serviço o zera);
cada falha e cada recusa por bloqueio continua gravada na trilha (`LOGIN_FALHA`, motivo
`SENHA_INCORRETA`/`EMAIL_INEXISTENTE`/`BLOQUEADO`). Um login bem-sucedido zera o par.

**Senha provisória.** Enquanto `deve_trocar_senha` for verdadeiro (cadastro novo ou reset por administrador),
o servidor só atende `GET /auth/me`, `POST /auth/trocar-senha` e `POST /auth/logout` (e `/auth/refresh`, que
é público e não prende o usuário); qualquer outra rota responde `403` com `error.codigo =
SENHA_PROVISORIA_PENDENTE`. O cliente leva o usuário à tela de troca de senha ao receber esse código; depois
da troca todas as sessões são encerradas e o usuário entra de novo com a senha nova.

## Cadastros

```
GET    /lojas                       ?q&regional_id&marca_id&uf&cidade&status&tipo_loja&cursor&limit   loja.listar
POST   /lojas                       loja.criar — codigo_loja e nome_loja obrigatórios (e UF); demais campos
                                     opcionais, inclusive lider_responsavel (nome do responsável da loja, texto)
GET    /lojas/opcoes/responsaveis   ?perfil  usuários ativos {id,nome,email} para responsável/gestor
                                     (loja.criar | loja.editar); ?perfil=GESTOR_REGIONAL só lista quem tem o perfil
GET    /lojas/minha                 ?status  lojas do PRÓPRIO vínculo do usuário — sem permissão de cadastro.
                                              Devolve TODAS (percorre as páginas); antes cortava em 100 e a
                                            loja nº 101 sumia da aba Produtos
                                     (alimenta seletores de loja, ex. Produtos); nunca a rede inteira
GET    /lojas/:id                   loja.listar
PUT    /lojas/:id                   loja.editar — parcial; campos obrigatórios não podem ser removidos
DELETE /lojas/:id                   loja.excluir — soft delete

GET    /lojas/importacoes/modelo                           planilha modelo (XLSX)        loja.importar
POST   /lojas/importacoes                                  multipart: arquivo
POST   /lojas/importacoes/:importacaoId/analisar           { mapeamento? }
POST   /lojas/importacoes/:importacaoId/validar            { linhas[] } revisadas pela tela
POST   /lojas/importacoes/:importacaoId/confirmar          { linhas[] } — grava
GET    /lojas/importacoes/:importacaoId                    estado da sessão de importação
GET    /lojas/importacoes/:importacaoId/relatorio          XLSX das linhas não importadas

Catálogo ÚNICO (migration 52): nenhuma rota de produto recebe `loja_id`, exceto `resolver`.
GET    /produtos                    ?q&categoria&ativo&critico&provisorio&sem_codigo_barras&cursor&limit   produto.listar
                                     ativos primeiro: o provisório do saldo não esconde o catálogo
GET    /produtos/resumo             produto.listar — { total, ativos, provisorios, sem_codigo_barras }
POST   /produtos                    produto.criar — corpo sem loja; 409 CODIGO_PRODUTO_EM_USO se a SKU já existe
DELETE /produtos                    produto.importar + perfil ADMIN — apaga o catálogo INTEIRO (soft delete, RN-50)
                                     → { produtos, codigos_barras }; 409 CATALOGO_EM_USO com auditoria em andamento
GET    /produtos/resolver/:codigo   ?loja_id  resolve código de barras/código de produto (produto.listar);
                                     a loja só entra pelos prefixos de EAN dela
GET    /produtos/categorias         nomes de `produtos.categoria` — só login, sem permissão de cadastro
GET    /produtos/:id                produto.listar
PUT    /produtos/:id                produto.editar
DELETE /produtos/:id                produto.editar — desativa
POST   /produtos/:id/codigos-barras { codigo_barras, tipo?, principal?, fator_conversao? }   produto.editar
DELETE /produtos/codigos-barras/:codigoId                                            produto.editar

GET    /produtos/importacoes/modelo                  planilha modelo (XLSX)                 produto.importar
POST   /produtos/importacoes                         multipart: arquivo + somente_com_estoque? (vale para todas as lojas)
                                                     — valida, NÃO grava
POST   /produtos/importacoes/:importacaoId/confirmar grava o que a validação aprovou

GET    /usuarios                    ?q&perfil&ativo&cursor&limit   usuario.listar — completo só para quem tem
                                     `usuario.editar` (Admin); sem ela, só candidatos a equipe (ver abaixo)
GET    /usuarios/perfis             catálogo de perfis              usuario.listar
GET    /usuarios/permissoes         catálogo de permissões          perfil.gerenciar
POST   /usuarios                    usuario.criar — { nome, email, senha?, matricula?, telefone?, ativo?,
                                     perfis?[{perfil, escopo_tipo, escopo_id?}] }; sem senha ⇒ provisória gerada
GET    /usuarios/:id                usuario.listar — fora do conjunto de candidatos, 404 para quem não administra
PUT    /usuarios/:id                usuario.editar — { nome?, email?, matricula?, telefone?, ativo? }
DELETE /usuarios/:id                usuario.excluir — desativa
POST   /usuarios/:id/perfis         perfil.gerenciar — { perfil, escopo_tipo (GLOBAL padrão), escopo_id }
                                     GLOBAL não aceita escopo_id; REGIONAL e LOJA exigem
DELETE /usuarios/:id/perfis/:vinculoId   perfil.gerenciar
POST   /usuarios/:id/resetar-senha  usuario.resetar_senha — { senha? }; sem senha ⇒ provisória gerada

**Diretório restrito (sem `usuario.editar`).** Auditor e Gestor de Auditoria têm `usuario.listar` para montar
equipe, não para administrar usuários. Para eles `GET /usuarios` devolve só os **candidatos a equipe** (ativos,
com algum perfil, sem ADMIN/Diretoria; `ativo=false` é ignorado) e só os campos do seletor — `id`, `nome`, `email`,
`matricula`, `ativo` (sempre `true`) e `vinculos: [{ perfil }]` (sem telefone, último acesso, senha provisória nem
escopo) — e `GET /usuarios/:id` fora desse conjunto responde `404`. Quem tem `usuario.editar` segue com o cadastro
completo.

GET    /usuarios/importacoes/modelo                       XLSX     usuario.criar E perfil.gerenciar (authorizeTodas)
POST   /usuarios/importacoes                              multipart: arquivo
POST   /usuarios/importacoes/:importacaoId/analisar       { mapeamento? }
POST   /usuarios/importacoes/:importacaoId/validar        { linhas[] } (até 5.000)
POST   /usuarios/importacoes/:importacaoId/confirmar      { linhas[], privilegiados_confirmados?[linha_numero] }
GET    /usuarios/importacoes/:importacaoId                estado da sessão
GET    /usuarios/importacoes/:importacaoId/relatorio      XLSX das linhas não criadas
GET    /usuarios/importacoes/:importacaoId/credenciais    XLSX das senhas provisórias — UMA vez, só o
                                                          autor, por até 30 min; depois 404

GET    /regionais    loja.listar   POST /regionais  loja.criar   PUT /regionais/:id  loja.editar
       { codigo, nome, email?, uf?, gestor_usuario_id? } — uf só Nordeste (MA|PI|CE|RN|PB|PE|AL|SE|BA),
       gestor_usuario_id é usuário com perfil GESTOR_REGIONAL; no PUT, que aceita também ativo,
       null limpa e omitir preserva
GET    /marcas       loja.listar   POST /marcas     loja.criar   PUT /marcas/:id     loja.editar
       { codigo, nome } (PUT aceita também ativo)
GET    /regionais/minhas  ·  GET /marcas/minhas
       mesmo conteúdo, para filtros de telas de leitura: loja.listar | indicador.visualizar |
       indicador.historico_loja (a Diretoria vê o filtro sem ter acesso ao cadastro de Lojas)
```

Fluxo e regras das importações de lojas e de usuários: `docs/lojas-importacao.md` e
`docs/usuarios-importacao.md`. A de usuários exige **as duas** permissões porque decide e
concede perfil/escopo por linha — o que, no cadastro individual, só `POST /:id/perfis` faz.

### Prefixo EAN (regra EAN → SKU)

Desde o catálogo único (migration 52) o prefixo `lojas.prefixos_ean` **só resolve o bip** (SKU embutida
no EAN, RN-10). A rota `PUT /lojas/:id/prefixos-ean` e a geração automática de EAN saíram; a leitura
continua conferindo os 13 dígitos. `GET /auditorias/:id/contagem/catalogo` devolve só as SKUs do saldo
da auditoria (`total_produtos` = SKUs do snapshot) mais `prefixos_ean` da loja.

### Importação de SKUs em massa

Duas fases, e a separação é o ponto: `POST /produtos/importacoes` guarda o
arquivo (com hash SHA-256, como a importação de saldo), confere linha a linha
contra o arquivo E contra o cadastro, e devolve a prévia — **sem gravar nada**.
Só `POST /produtos/importacoes/:id/confirmar` grava, numa transação, e antes de
gravar ele relê o arquivo e reconsulta o banco: entre validar e confirmar,
alguém pode ter cadastrado o mesmo SKU pela tela.

A sessão pertence a quem a enviou e vale 24 h (como as de lojas e usuários): outro usuário recebe
404; sessão com mais de 24 h é recusada com `IMPORTACAO_EXPIRADA`, e a sem dono (anterior a esta
regra) com 404. O Admin confirma sessão de terceiros que tenha dono.

A categoria da planilha (coluna `Categoria`/`Seção`/`Quebra 2`, RN-65) entra nos produtos novos e
completa os já cadastrados que estão **sem** categoria; a confirmação devolve `categorias_preenchidas`
e a prévia traz `linhas_categoria`. Categoria já existente não é alterada.

As três rotas exigem `produto.importar` — permissão distinta de `produto.criar`.
Por padrão, só ADMIN e GESTOR_AUDITORIA têm as duas; o Auditor não tem nenhuma.

Regras que a resposta reflete:

- **SKU já cadastrado não é sobrescrito.** A linha volta com `situacao:
  "EXISTENTE"`, é contada em `linhas_existentes` e o produto atual fica
  intocado. Alterar produto existente é pela tela de Produtos. A exceção é o
  EAN na coluna do código, abaixo.
- **EAN de 14 dígitos na coluna do código** (nov/2026, ver RN-10 em
  `docs/04-regras-de-negocio.md`): código de 14 dígitos com zero à frente (ou de
  13, se o Excel comeu o zero) e dígito verificador correto perde o zero e vale
  como SKU e código de barras de 13 dígitos, sem depender de prefixo. O
  SKU já cadastrado sem esse EAN volta com `situacao: "VINCULAR_EAN"` e ganha o
  código na confirmação; EAN que já é de outro produto conta como `EXISTENTE`. A
  importação de saldo aplica a mesma leitura do código.
- **Linha com erro não bloqueia as boas** — diferente da importação de saldo,
  onde uma linha ruim corromperia o estoque teórico inteiro. Aqui cada linha é
  um cadastro independente: as recusadas voltam em `previa` com o motivo, para
  correção e reenvio.
- **`pode_confirmar`** só é `true` quando existe ao menos uma linha nova, a
  completar ou com EAN a vincular. Sem nenhuma, a confirmação devolve
  `422 NENHUM_PRODUTO_NOVO`.
- Colunas de quantidade/estoque são reconhecidas e devolvidas em
  `resumo.colunas_de_saldo` — não viram campo de produto. Saldo pertence ao
  snapshot de UMA auditoria, não ao catálogo. A exceção é o filtro
  `somente_com_estoque=true`: importa só as linhas com estoque, exige a coluna
  "Estoque" (sem ela, `422 COLUNA_ESTOQUE_AUSENTE`) e vale também na
  confirmação, que relê o arquivo. A tela de Produtos sempre envia `false`:
  o catálogo leva a planilha inteira, com estoque zero e negativo.
- **Produto provisório é completado**, não ignorado: o SKU que a importação de
  saldo criou inativo (só código e descrição) é completado e ativado pela linha
  (`produtos_completados` na resposta da confirmação).
- A confirmação devolve `importacao`, `total_linhas`, `produtos_criados`,
  `produtos_completados`, `produtos_com_ean_vinculado`, `skus_corrigidos`,
  `codigos_barras_criados`, `linhas_existentes`, `linhas_erro` e `previa`.

A operação inteira entra na trilha (`entidade: produto_importacoes`): `CRIAR` no
envio e `ATUALIZAR` na confirmação, esta com autor, arquivo, hash e os totais.
São duas entradas agregadas, não uma por produto — 238 linhas `CRIAR` afogariam
o evento que interessa.

## Configuração

```
GET    /configuracoes               ?escopo_tipo&escopo_id        perfil ADMIN + configuracao.listar
PUT    /configuracoes/:chave        { valor, escopo_tipo?, escopo_id? }   perfil ADMIN + configuracao.editar
                                     escopo GLOBAL|REGIONAL|LOJA|AUDITORIA; GLOBAL não aceita escopo_id,
                                     os demais exigem
GET    /criticidades                ?loja_id&regional_id&base=CUSTO|VENDA   configuracao.listar | auditoria.listar
POST   /criticidades                criticidade.gerenciar
PUT    /criticidades/:id            criticidade.gerenciar
GET    /motivos-divergencia         ?tipo&todos=true   configuracao.listar | auditoria.listar
POST   /motivos-divergencia         motivo.gerenciar
PUT    /motivos-divergencia/:id     motivo.gerenciar
GET    /motivos-devolucao           ?tipo&todos=true   configuracao.listar
                                     motivos de DEVOLVIDA/REPROVADA de etapa — só leitura, sem CRUD
```

> 18/11/2026 (RN-57): as duas rotas não aceitam mais `justificativa.registrar` nem `auditoria.aprovar`
> (permissões que ninguém tem). Nenhuma tela lê esses motivos hoje: eram os motivos da justificativa
> e da devolução de etapa, que saíram do sistema.

`/configuracoes` usa `exigirPerfil(ADMIN)` além da permissão: a tela continua fechada mesmo que
a permissão volte a outro perfil. Por padrão as listas só trazem os itens ativos; `todos=true`
inclui os inativos.

## Auditorias — ciclo de vida

```
GET    /auditorias                  ?q&loja_id&codigo_loja&regional_id&uf&marca_id&cidade&tipo
                                    &status&auditor_id&criticidade
                                    &data_inicio&data_fim&cursor&limit           (seção 40)   auditoria.listar
                                    status aceita lista separada por vírgula
POST   /auditorias                  auditoria.criar — { loja_id, data_prevista, tipo?, categorias?,
                                       descricao?, hora_inicio_prevista?, hora_fim_prevista?,
                                       usa_areas?, observacoes?, auditores?[], conduzir_sozinho? }  (seção 42)
                                       com ≥1 pessoa que conte já nasce AGENDADA; `conduzir_sozinho: true` inclui
                                       quem cria também como AUDITOR (RN-71; exige `auditoria.contar`, senão 422
                                       SEM_PERMISSAO_CONTAR; vale RN-36 e PAPEL_INVALIDO_GESTOR_LOJA); tipo CICLICA exige categorias
                                       (1–20 de `produtos.categoria`), os demais tipos não as aceitam
                                     `setores?: [{ nome, tipo?: SETOR|CAIXA, linha?, rack?, auditores?: [usuario_id] }]` (até 50, pode vir
                                       vazio): auditoria contada por setores livres (RN-47) — `nome` é a coluna,
                                       `auditores` é só sugestão; o código (S01, S02…) é gerado; `usa_areas` é
                                       ligado sozinho; quem aparece num setor entra na equipe como AUDITOR;
                                       coluna+linha repetidas dão 400 VALIDACAO (na VD, rack+coluna+linha; `rack` em loja
                                       que não é VD dá 422 RACK_SO_EM_LOJA_VD, RN-51; `tipo: CAIXA` só aceita `nome` numérico, sem
                                       linha nem rack: 422 CAIXA_SO_NUMERO, RN-52). Marca `setores_atribuidos` e
                                       `setores_livres` na auditoria. Loja não ATIVA: 422 LOJA_INATIVA; loja com
                                       auditoria aberta: 409 AUDITORIA_ABERTA_NA_LOJA
GET    /auditorias/minhas           auditoria.listar — só as do próprio usuário (nunca de outro), em
                                    AGENDADA/PREPARANDO/EM_CONTAGEM/EM_RECONTAGEM (setores livres: também
                                    CONTAGEM_FINALIZADA/EM_ANALISE), onde ele é AUDITOR:
                                    { data: [{ id, numero, tipo, status, data_prevista, hora_*_prevista,
                                    setores_atribuidos, setores_livres, usa_areas, loja (nome),
                                    grupo: ATRASADA|HOJE|PROXIMA,
                                    meus_setores: [{ id, nome, linha, rack, tipo, minha_parte, setor_status }] }] }.
                                    Setores livres: todos os setores da auditoria. Setores atribuídos sem
                                    `setores_livres`: só aparece quem tem setor, e só os dele. Tela inicial
                                    do Auditor (`/minhas-auditorias`)
GET    /auditorias/:id              auditoria.listar — cabeçalho + progresso + indicadores (conforme status e perfil)
PUT    /auditorias/:id              auditoria.editar — apenas em RASCUNHO/AGENDADA/PREPARANDO; mesmos campos
                                     do POST menos loja_id, auditores e setores, todos parciais; hora_* aceitam
                                     `null` para remover o horário

GET    /auditorias/:id/historico-status         auditoria.listar

POST   /auditorias/:id/participantes           auditoria.equipe — { usuario_id, papel, area_id? }
                                               papel GESTOR|AUDITOR|OBSERVADOR|RESPONSAVEL_LOJA
DELETE /auditorias/:id/participantes/:participanteId   auditoria.equipe
POST   /auditorias/:id/areas                   auditoria.setor_gerir | auditoria.editar —
                                               { nome, linha?, codigo? (só modelo antigo), auditores?, ordem? }
                                               setores livres: nome = coluna; código S01… gerado
PUT    /auditorias/:id/areas/reordenar         auditoria.editar — { area_ids[] } (a posição é a nova ordem)
PUT    /auditorias/:id/areas/:areaId           auditoria.setor_gerir | auditoria.editar —
                                               { nome?, linha? (null apaga) } — ao menos um
DELETE /auditorias/:id/areas/:areaId           auditoria.setor_gerir | auditoria.editar — apaga o setor
                                               E as leituras dele (RN-64) e refaz o resultado; setores livres
POST   /auditorias/:id/areas/:areaId/iniciar   auditoria.contar — sinal de que o setor começou a ser contado
POST   /auditorias/:id/areas/:areaId/concluir  auditoria.area_concluir
PUT    /auditorias/:id/areas/:areaId/auditores        auditoria.equipe — { usuario_ids[] (≥1) }
                                               SUGESTÃO de quem conta o setor (setores livres: qualquer
                                               participante bipa em qualquer setor); só em RASCUNHO/AGENDADA/
                                               PREPARANDO (422 SETORES_FIXOS depois); auditor entra na
                                               equipe se não estava
POST   /auditorias/:id/areas/:areaId/trocar-auditor   auditoria.equipe — { sai_usuario_id,
                                               entra_usuario_id, motivo (10–500 caracteres) }
                                               até EM_CONTAGEM/EM_RECONTAGEM (422 TROCA_NAO_PERMITIDA depois);
                                               depois do início, a única mudança permitida na divisão
GET    /auditorias/:id/setores/sugestoes       auditoria.contar — { sugestoes: [{ nome, vezes }] }: setores que
                                               esta loja já usou em outras auditorias, sem os nomes já
                                               presentes nesta
POST   /auditorias/:id/setores                 auditoria.contar — { nome, tipo?, linha?, rack? } → 201 setor: quem conta cria
                                               o setor na hora de bipar. Só setores livres
                                               (422 SETOR_LIVRE_INDISPONIVEL) e só em EM_CONTAGEM/EM_RECONTAGEM
                                               (422 SETOR_FORA_DA_CONTAGEM); coluna+linha repetidas dão
                                               409 SETOR_DUPLICADO; quem cria já ganha parte no setor
```

> Não existe `DELETE /auditorias/:id` nem `GET /auditorias/:id/logs`: auditoria se encerra por
> `/cancelar`, e a trilha de uma auditoria é `GET /logs?auditoria_id=` (só ADMIN). As áreas são
> listadas por `GET /auditorias/:id/contagem/areas`, com o progresso de cada uma. Criar, renomear
> e reordenar setor só vale enquanto o cabeçalho é editável (`422 AREAS_NAO_EDITAVEIS` depois).

> **Setores livres (RN-47 e RN-48).** Nas auditorias com `setores_livres` (as criadas com
> `usa_areas: true` ou com o campo `setores` no `POST /auditorias`, mesmo vazio), `GET /auditorias/:id`
> devolve `areas` sem a área padrão, com `linha`, `auditores` (quem tem parte no setor: `usuario_id`,
> `nome`, `status`, `iniciada_em`, `concluida_em`) e `minha_parte`; **todo participante recebe todos os
> setores**. Criar, editar e remover setor vale até `EM_ANALISE` (`422 AREAS_NAO_EDITAVEIS` depois);
> coluna+linha repetidas devolvem `409 SETOR_DUPLICADO`. Iniciar não exige setor nem auditor por setor.
> Bipar ou tocar `.../iniciar` num setor dá à pessoa uma parte nele; `.../iniciar` num setor já
> terminado o reabre enquanto a contagem está aberta; `.../concluir` termina a parte de quem pede, e
> o setor só fecha quando a última parte ativa termina. `trocar-auditor` continua existindo, mas
> perdeu a função: qualquer um bipa em qualquer setor.
>
> **Só conta quem é da equipe.** Bipar, iniciar, concluir e criar setor pela contagem exigem ser AUDITOR
> ou GESTOR desta auditoria, não basta alcançar a loja (`403`, `detalhes.codigo = SETOR_NAO_ATRIBUIDO`).
> Quem tem `auditoria.finalizar_contagem` e não está na equipe entra nela como GESTOR ao começar a
> contar, com registro na trilha. Gerir setor por `/areas` com `auditoria.setor_gerir` sem
> `auditoria.editar` também exige ser da equipe, e sem a entrada automática.

## Importação e snapshot

```
GET    /auditorias/importacoes/modelo           planilha padrão (a MESMA de GET /produtos/importacoes/modelo)
GET    /auditorias/:id/importacoes             { data: [importações desta auditoria] }
POST   /auditorias/:id/importacoes             multipart: arquivo → 201 { importacao, colunas, amostra,
                                                 mapeamento_sugerido, colunas_nao_mapeadas,
                                                 campos_obrigatorios_faltando, separador_decimal_sugerido,
                                                 campos_disponiveis[] }
POST   /auditorias/:id/importacoes/:importacaoId/validar   { mapeamento, separador_decimal? (","|"."; omitido ou "" = vírgula, o padrão configurado) }
                                                 → { importacao, pode_aplicar, total_linhas, linhas_validas,
                                                 linhas_ignoradas_sem_saldo, resumo, produtos_nao_cadastrados,
                                                 casados_por_ean, politica_produto_desconhecido,
                                                 primeiras_ocorrencias }
POST   /auditorias/:id/importacoes/:importacaoId/aplicar   cria o snapshot (nova versão) → { snapshot{id,
                                                 versao, total_skus, total_quantidade, total_valor_custo,
                                                 total_valor_venda, hash, gerado_em}, produtos_criados,
                                                 itens_ignorados, itens_fora_categoria }
GET    /auditorias/:id/importacoes/:importacaoId/ocorrencias   ?severidade=ERRO|AVISO&cursor&limit
GET    /auditorias/:id/importacoes/:importacaoId/linhas        ?busca&situacao=OK|AVISO|ERRO
                                                 &ordenar=linha_numero|situacao_problemas&cursor&limit
GET    /auditorias/:id/snapshot                     ?q&cursor&limit
GET    /auditorias/:id/snapshot/resumo              totais, hash, versão
```

> `separador_decimal_sugerido` (`","`, `"."` ou `""`) é só uma sugestão para a tela pré-selecionar:
> vota apenas em valor inequívoco e vem vazio quando o arquivo não permite saber (amostra de
> inteiros, ou só `1.234`/`12.345`, que podem ser milhar ou decimal de 3 casas). Na validação,
> `separador_decimal` omitido vale sempre a vírgula (padrão configurado), nunca a sugestão. Limite
> conhecido: com a vírgula escolhida, `1.234` é lido como milhar (1234); em arquivo de ponto decimal
> com 3 casas, informe `"."`. Valor que contradiz o separador (`12.5` em modo vírgula) é erro
> `NUMERO_FORMATO_AMBIGUO` na linha.

Tudo aqui exige `auditoria.importar`. Em `EM_CONTAGEM`/`EM_RECONTAGEM`, porém, o Auditor (que tem
essa permissão desde a RN-58) não recebe saldo (RN-07): `GET .../snapshot` e `GET .../importacoes/:id/linhas`
respondem `403 SALDO_OCULTO`, e `GET .../snapshot/resumo` devolve só `total_skus` com `saldo_oculto: true`. O saldo entra em
`RASCUNHO`, `AGENDADA` ou `PREPARANDO` — importar em `RASCUNHO` leva a auditoria direto para
`PREPARANDO`, sem exigir equipe; quem exige auditor é o início da contagem.

**SKU sem estoque é ignorado.** Linha com quantidade `<= 0` não entra no snapshot e é contada em
`linhas_ignoradas_sem_saldo` — não é erro, e a tela mostra o total para a pessoa conferir.

## Integração ERP (Fase 8+, seções 7 e 38)

```
POST   /auditorias/:id/erp/saldo/sincronizar          cria snapshot (origem 'API'), como /aplicar
POST   /auditorias/:id/erp/movimentacoes/sincronizar  busca e grava movimentações novas (origem 'ERP')
GET    /auditorias/:id/erp/sincronizacoes             ?tipo=SALDO|MOVIMENTACAO  histórico de tentativas
```

> Ambos exigem a permissão `erp.sincronizar` **e** o parâmetro de loja ligado
> (`erp.saldo_via_api_habilitado` / `erp.movimentacao_tempo_real_habilitada`,
> ambos `false` por padrão — nenhum ERP real foi definido ainda, ver Q8 em
> `docs/08-parametrizacoes.md`). Sem o parâmetro ligado, a resposta é 422, não
> 403: falta configuração, não autorização. A sincronização de movimentações
> também roda sozinha em segundo plano (`ERP_POLL_ENABLED=true`) para toda
> loja com o parâmetro ligado — o endpoint manual serve para forçar um ciclo
> fora do intervalo, ou para testar antes de ligar o automático.

## Transições

```
POST   /auditorias/:id/agendar                 auditoria.editar
POST   /auditorias/:id/iniciar                 auditoria.iniciar — congela snapshot + parâmetros → EM_CONTAGEM
POST   /auditorias/:id/cancelar                auditoria.cancelar — { motivo (20–2000 caracteres) };
                                               de RASCUNHO até EM_ANALISE (AGUARDANDO_* só em dado antigo)
GET    /auditorias/:id/pendencias-encerramento auditoria.listar — lista tudo que falta (checklist, RN-30)
POST   /auditorias/:id/finalizar               auditoria.finalizar — { justificativa? } → FINALIZADA
                                               (18/11/2026, RN-57; ver "Encerramento" abaixo)
```

> **Até 18/11/2026** não existia `POST /auditorias/:id/finalizar`: o encerramento (RN-31) acontecia
> dentro de `POST /aprovacoes`, ao aprovar a última etapa. Com a aprovação fora do fluxo (RN-57), o
> encerramento passou a ser essa rota. Ver "Encerramento" abaixo. `/reabrir` fica lá também, ao lado
> de `/reaberturas` (RN-33).

## Contagem — endpoints cegos

> Nenhuma resposta desta seção contém quantidade esperada, custo ou preço.

```
GET    /auditorias/:id/contagem                contagem ativa + progresso + últimas leituras
                                               ?area_id → últimas leituras do SETOR (de todos), cada uma
                                               com usuario_nome, usuario_gestor, area_nome, area_linha;
                                               sem ele, as últimas leituras do próprio usuário;
                                               `meu_total` { unidades, skus, unidades_setor, skus_setor };
                                               `minha_pausa` { ativa, iniciada_em } ou null
GET    /auditorias/:id/contagem/progresso      só o agregado (polling barato); traz também `pausada` (pausa geral);
                                               sem contagem ativa, 422 SEM_CONTAGEM_ATIVA
GET    /auditorias/:id/contagens               histórico de contagens da auditoria
GET    /auditorias/:id/contagem/areas          progresso por área ("setor"), uma linha por área
                                               (`total_contado` = SKUs distintos; `unidades_contadas` = soma das unidades bipadas; a tela mostra "n produtos de m SKUs")
GET    /auditorias/:id/contagem/auditores      quanto cada auditor bipou
GET    /auditorias/:id/contagem/catalogo       ?cursor&limit(≤1000, padrão 1000)&desde
                                               · If-None-Match: <etag> (ou ?desde=<etag>) → 304
                                               catálogo enxuto p/ cache offline: { etag, total_produtos,
                                               prefixos_ean, data: [{id, codigo_produto, descricao,
                                               descricao_reduzida, unidade_medida, foto_url,
                                               codigos_barras[{codigo, fator}]}], meta }
GET    /auditorias/:id/contagem/buscar         ?q (mín. 2 caracteres)  busca pontual quando o auditor digita
POST   /auditorias/:id/contagem/scans          LOTE — o endpoint de maior volume
                                               (207; `ignorados[]`: QR code e afins, descartados em silêncio)
POST   /auditorias/:id/contagem/pausar         { observacao? }
POST   /auditorias/:id/contagem/retomar
POST   /auditorias/:id/contagem/minha-pausa    auditoria.contar — pausa PESSOAL do auditor (idempotente);
                                               409 CONTAGEM_PAUSADA se o Gestor pausou a auditoria inteira
DELETE /auditorias/:id/contagem/minha-pausa    auditoria.contar — retoma a pausa pessoal
GET    /auditorias/:id/contagem/recontagem     auditoria.contar — lista da recontagem do auditor: produto e
                                               setor onde procurá-lo, e `contado` (já bipado nesta rodada).
                                               Em setores atribuídos, só os itens dos setores dele; nunca
                                               saldo nem o que ele contou antes (RN-07/17)
GET    /auditorias/:id/contagem/meus-itens     ?cursor&q&area_id&apenas_meus
GET    /auditorias/:id/contagem/pendencias     PRODUTO_NAO_ENCONTRADO, agrupado por código → { loja_id, data:
                                               [{ codigo_lido, total_leituras, quantidade, primeiro_scan_id,
                                               primeira_leitura_em, ultima_leitura_em, auditores, fotos,
                                               notas[{ observacao, autor, criado_em, produto_sugerido }] }] };
                                               fora de EM_CONTAGEM até AGUARDANDO_APROVACAO (na prática
                                               até EM_ANALISE desde 18/11/2026, RN-57),
                                               422 FORA_DA_JANELA_DE_TRATATIVA (vale para vincular,
                                               descartar, foto e nota)
POST   /auditorias/:id/contagem/pendencias/:scanId/vincular
                                               { produto_id, aplicar_a_todos_do_codigo? }
POST   /auditorias/:id/contagem/pendencias/:scanId/descartar
                                               { motivo, aplicar_a_todos_do_codigo? }
GET    /auditorias/:id/contagem/leituras-recusadas
                                               auditoria.analisar | finalizar_contagem — ?estado=ABERTA|RESOLVIDA|DESCARTADA
                                               → { abertas, data: [{ id, client_uuid, estado, codigo_lido,
                                               quantidade, lido_em, usuario{id,nome}, setor{id|null,nome,existe},
                                               motivo_recusa, mensagem_recusa, resolvida_em, resolucao_motivo, scan_id }] }
                                               (RN-70; sem saldo nem divergência)
POST   /auditorias/:id/contagem/leituras-recusadas
                                               auditoria.contar — o aparelho sobe o que o servidor recusou em
                                               definitivo: { dispositivo_id?, leituras: [{ client_uuid, codigo_lido,
                                               quantidade?, tipo_entrada?, lido_em, area_id?, area_nome?,
                                               motivo_recusa, mensagem_recusa? }] } (até 500) → 201
                                               { aceitos[], duplicados[] }; idempotente por client_uuid;
                                               o usuário vem do token; 409 AUDITORIA_ENCERRADA se FINALIZADA/CANCELADA
POST   /auditorias/:id/contagem/leituras-recusadas/:leituraId/vincular
                                               auditoria.analisar | finalizar_contagem — { area_id }: grava a leitura
                                               como leitura normal no setor, com a autoria de quem bipou
                                               → { id, estado: "RESOLVIDA", scan_id };
                                               409 CONTAGEM_NAO_ABERTA | LEITURA_JA_RESOLVIDA, 422 SETOR_CONCLUIDO
POST   /auditorias/:id/contagem/leituras-recusadas/:leituraId/descartar
                                               auditoria.analisar | finalizar_contagem — { motivo } (10+ caracteres)
                                               → { id, estado: "DESCARTADA" }; 409 LEITURA_JA_RESOLVIDA
POST   /auditorias/:id/contagem/scans/:clientUuid/foto
                                               multipart: arquivo (+ observacao?) — foto do produto
                                               bipado sem SKU. Só quem bipou; idempotente por
                                               leitura; leitura já resolvida → { ignorada: true }
                                               201 { ignorada: false, evidencia_id, duplicada: false };
                                               reenvio e leitura resolvida respondem 200
POST   /auditorias/:id/contagem/scans/:clientUuid/nota
                                               auditoria.contar — { observacao? (até 500), produto_sugerido_id? },
                                               ao menos um dos dois (400 VALIDACAO): quem bipou explica a leitura
                                               sem cadastro, com ou sem foto. Só quem bipou (403); produto
                                               sugerido precisa ser ativo e da loja (404); reenviar atualiza a
                                               nota. Sugerir NÃO vincula: a leitura segue pendente até o gestor
                                               confirmar. → 201 { ignorada: false, nota_id }; leitura já
                                               resolvida → 200 { ignorada: true, motivo: LEITURA_JA_RESOLVIDA,
                                               scan_status }
POST   /auditorias/:id/contagem/estornar       { scan_id, motivo, dispositivo_id? }
POST   /auditorias/:id/contagem/estornar-lote  auditoria.contar — "Apagar histórico" de um setor:
                                               { area_id, motivo, usuario_id?, todos?, dispositivo_id? }
                                               estorna as leituras ainda valendo (RN-13); o auditor só as
                                               dele; `todos`/outra pessoa exige auditoria.finalizar_contagem
                                               → { estornadas, progresso }
POST   /auditorias/:id/finalizar-contagem      { scans_pendentes_no_dispositivo?, fechar_setores_abertos? }
                                               `fechar_setores_abertos: true` (setores atribuídos): o Gestor
                                               confirmou finalizar com setor aberto; os abertos fecham como
                                               estão e o fato vai para a trilha
                                               fecha contagem + calcula resultado (transação)
                                               Faltas devolvem 422 PENDENCIAS, com a lista completa (inclui `LEITURAS_RECUSADAS`, RN-70). Setores
                                               livres: leitura sem cadastro não bloqueia (fica na fila de
                                               pendências até antes de fechar a auditoria, RN-30, e vai para a
                                               trilha); nas demais, segue o parâmetro de bloqueio

POST   /auditorias/:id/contagem/foto/analisar               multipart: arquivo + { codigo_produto,
                                                             capture_uuid, area_id?, contagem_id? } → 201
POST   /auditorias/:id/contagem/foto/:analiseId/confirmar   multipart: arquivo + { confirmed_quantity (0–100) };
                                                             o limite real é `visual_count.max_itens_por_foto`
                                                             (padrão 50), congelado na auditoria: 422 QUANTIDADE_INVALIDA
GET    /auditorias/:id/contagem/foto/acumulado              ?codigo_produto&area_id&contagem_id
POST   /auditorias/:id/contagem/foto/finalizar-sku          { codigo_produto, area_id, contagem_id,
                                                              quantidade_total, dispositivo_id? } → 201
```

As quatro rotas `contagem/foto/*` são a contagem visual por IA (`docs/10-contagem-visual-ia.md`):
só `auditoria.contar` — a foto vira evidência de escopo SCAN sem exigir `evidencia.enviar`, que o
Auditor não tem. `analisar` tem limite próprio (`limiteIA`) e, com `VISUAL_COUNT_ENABLED` desligado,
devolve `422 CONTAGEM_VISUAL_DESABILITADA`.

**Barreira de contagem cega.** Todo este bloco passa pelo middleware
`blindCountGuard`, que varre a resposta recursivamente antes de ela sair. Campo de
quantidade esperada, custo, preço, divergência ou valor derruba a requisição com
`500 CONTAGEM_CEGA_VIOLADA` fora de produção, e é removido com registro no log em
produção. A barreira é da **rota**, não do perfil: vale inclusive para o gestor,
porque a tela de contagem é a mesma (RN-07).

Pelo mesmo motivo, `GET /auditorias/:id` omite `total_quantidade` e os valores do
snapshot — devolvendo `snapshot.saldo_oculto: true` no lugar — quando a auditoria
está em `EM_CONTAGEM`/`EM_RECONTAGEM` e o solicitante é cego ao saldo: o Auditor (mesmo com
`auditoria.importar`) ou quem não tem essa permissão. O mesmo vale para `GET /auditorias`, para
`snapshot/resumo` e para as respostas de ciclo de vida e do relatório que trazem a auditoria.
`total_skus` permanece: é o denominador do progresso e não revela a quantidade de
produto nenhum (RN-08).

**Permissões.** `auditoria.contar` cobre bipar, consultar progresso, catálogo, listar
pendências, anexar foto e nota à própria leitura e estornar a *própria* leitura.
Resolver pendências (vincular, descartar), estornar leitura de outra pessoa
e encerrar a contagem exigem `auditoria.finalizar_contagem`. Pausar e retomar
exigem `auditoria.pausar`.
São a pausa da **auditoria inteira**, que trava a bipagem de todos: em setores atribuídos é só do
Gestor (`auditoria.pausar` saiu do perfil AUDITOR; o banco só reflete após `npm run seed`). O
Auditor pausa a si mesmo por `minha-pausa` (`auditoria.contar`), sem afetar os colegas.

**Resolução do código** (RN-10): código de barras primeiro, código de produto
depois; variações de zero à esquerda (UPC-A ⇄ EAN-13) são tentadas antes de
declarar a leitura como não identificada. O fator de conversão vem do código
bipado — bipar a caixa fechada (DUN-14, fator 12) soma 12 unidades.

**Estorno** (RN-13): não existe `DELETE`. O estorno grava uma leitura nova com
quantidade negativa e `estorna_scan_id` apontando para a original, que passa a
`ESTORNADO`. Índice único em `estorna_scan_id` impede estornar duas vezes; o
`CHECK (quantidade >= 0)` do agregado impede estornar além do contado
(`422 ESTORNO_ALEM_DO_CONTADO`).

### `POST /auditorias/:id/contagem/scans` — detalhamento

Requisição (lote, máx. 500 itens; `contagem_id`, `area_id`, `dispositivo_id` e `dispositivo_info`
opcionais; em cada leitura, `quantidade` tem padrão 1 e `tipo_entrada` é `SCANNER` (padrão), `MANUAL` ou `CAMERA`):
```json
{
  "contagem_id": 87,
  "area_id": 12,
  "dispositivo_id": "d3f1a9...",
  "scans": [
    { "client_uuid": "9f2c...", "codigo_lido": "7891234567890",
      "quantidade": 1, "tipo_entrada": "SCANNER", "lido_em": "2026-08-20T11:02:33.104Z" }
  ]
}
```

Resposta `207 Multi-Status` (parcialmente aceitável é a norma, não exceção):
```json
{
  "contagem_id": "87",
  "area": { "id": "12", "codigo": "GERAL", "nome": "Loja (geral)" },
  "aceitos":     ["9f2c...", "a71b...", "88ff..."],
  "duplicados":  ["4d02..."],
  "ignorados":   [],
  "nao_encontrados": [ { "client_uuid": "88ff...", "codigo_lido": "999999" } ],
  "rejeitados":  [ { "client_uuid": "12ab...", "codigo": "CONTAGEM_PAUSADA",
                     "mensagem": "A contagem está pausada." } ],
  "progresso": { "skus_contados": 932, "skus_esperados": 1163, "percentual": 80.14,
                 "skus_inesperados": 4, "pendencias": 1, "total_auditores": 3 }
}
```
O cliente só remove da fila do IndexedDB os UUIDs que aparecerem em `aceitos`, `duplicados` ou
`ignorados`. `rejeitados` volta para a fila ou vira alerta, conforme o código. Lote rejeitado inteiro
ou só com QR code vem sem `area` e com `progresso: null`.

> **Leitura não identificada aparece em `aceitos` E em `nao_encontrados`.** Parece
> redundante e não é: o servidor gravou a leitura (ela virou pendência, RN-10), então
> o dispositivo deve limpá-la da fila. Se ela saísse apenas em `nao_encontrados`, o
> aparelho reenviaria o mesmo código para sempre. `nao_encontrados` é o aviso na
> tela; `aceitos` é a instrução de fila.

Códigos de `rejeitados` — nenhum deles melhora com retentativa imediata:
`CONTAGEM_PAUSADA` (retomar e reenviar), `CONTAGEM_FECHADA`,
`CONTAGEM_DIVERGENTE` (o lote é de uma contagem anterior, já encerrada).
Em setores atribuídos também voltam `SETOR_OBRIGATORIO` (leitura na área padrão oculta — escolha um
setor) e `SETOR_CONCLUIDO` (o setor já terminou; sem setores livres, também quando a parte do auditor
terminou — com setores livres, a parte reabre no bipe). Quem não é da equipe (setores livres) ou não tem
parte no setor (sem setores livres) derruba o lote com `403` (`detalhes.codigo = SETOR_NAO_ATRIBUIDO`).
Com a contagem pausada (pausa geral), o lote inteiro
volta `CONTAGEM_PAUSADA` e o aparelho mantém as leituras na fila.

## Divergências e tratativa

```
GET    /auditorias/:id/resultado               ?q&classificacao&criticidade&status_tratativa
                                               &consenso&exige_justificativa&falta_justificar
                                               &requer_validacao&ordenar&cursor&limit
                                               (`falta_justificar=true`: exige justificativa e não tem
                                               nenhuma PENDENTE nem APROVADA — a reprovada não conta.
                                               Desde 18/11/2026 `exige_justificativa` é sempre false nos
                                               itens novos, então os dois filtros só acham dado antigo)
GET    /auditorias/:id/divergencias            o mesmo, já sem os conformes
                                               filtro `categoria` (nome de `produtos.categoria`, ou `__SEM_CATEGORIA__`)
GET    /auditorias/:id/divergencias/export.pdf PDF com todas as divergências (falta/sobra) separadas por categoria; ignora filtros;
                                               mesma permissão da lista, limite de exportação e registro na trilha
GET    /auditorias/:id/divergencias/resumo     contadores + financeiro por classificação
GET    /auditorias/:id/indicadores             RN-23/24/25 calculados do resultado gravado
                                               (aceita também indicador.visualizar)
GET    /auditorias/:id/jornada/timeline        { eventos } — timeline/replay da auditoria (Fase 9)
GET    /auditorias/:id/itens/:produtoId        detalhe: snapshot, movimentações, cada
                                               contagem, as leituras que a compuseram (com setor) e
                                               `ajustes[]` (as edições de quantidade)
PUT    /auditorias/:id/itens/:produtoId/quantidade
                                               Corpo: `{ quantidade, motivo? }` (só o total, 0 ou mais; é o que a tela de Divergências manda)
                                               OU `{ setores: [...], motivo? }` (por setor; Mapeamento) — um dos dois, nunca os dois.
                                               Em qualquer caso o ajuste vale no mapeamento, no lançamento e no PDF de divergências.
                                               auditoria.ajustar_quantidade | auditoria.analisar —
                                               { setores: [{ area_id, quantidade (> 0, até 4 casas) }],
                                               motivo? } — uma linha por setor onde a recontagem achou o
                                               produto (um dos setores contados: 422 SETOR_INVALIDO; sem
                                               repetir: 422 SETOR_REPETIDO); a quantidade final é a SOMA;
                                               lista vazia = não encontrado (zero) —
                                               recontagem por edição (RN-49); só setores livres
                                               (422 AJUSTE_SO_SETORES_LIVRES); de CONTAGEM_FINALIZADA a
                                               EM_ANALISE (422 FORA_DA_JANELA_DE_AJUSTE); sem
                                               auditoria.analisar, exige ser da equipe; recalcula → { item }
GET    /auditorias/:id/divergencias/setores    { data[] } — os setores contados na contagem normal (com leitura);
                                               `?produto_id=` traz em cada um `bipado` e `recontado` desse produto
GET    /auditorias/:id/mapeamento              por SKU: saldo_importado, total_bipado, divergencia, observacao e
                                               leituras[] (auditor, coluna, linha, unidades); + totais da
                                               auditoria (RN-49); do fim da contagem em diante, `parcial` até FINALIZADA
                                               (422 MAPEAMENTO_SEM_APURACAO durante a contagem)
GET    /auditorias/:id/mapeamento.xlsx         a planilha de gerenciamento com o mesmo conteúdo (total da
                                               auditoria no topo; SKU → auditor → setor); mesma regra de status

> Desde 03/11/2026 `divergencias`, `divergencias/resumo`, `indicadores`, `itens/:produtoId`,
> `mapeamento` e `mapeamento.xlsx` aceitam também `auditoria.ajustar_quantidade` (o AUDITOR). `divergencias` traz
> também o item editado que ficou conforme; cada item tem `contagens.ajustada`.

POST   /auditorias/:id/recontagem              auditoria.recontagem — { itens?: [produto_id], motivo?, observacao? }
                                               → cria contagem N+1 (só modelo antigo; setores livres
                                               devolvem 422 RECONTAGEM_POR_EDICAO)
                                               + `destinos?: [{ produto_id, area_ids[] }]` (setores atribuídos):
                                               setores escolhidos para a SKU que nunca foi bipada em setor
                                               algum; sem escolha, vai a todos. A SKU bipada volta ao(s)
                                               setor(es) onde foi bipada; só eles reabrem
                                               (`422 SETOR_INVALIDO` se o setor não é da auditoria)
GET    /auditorias/:id/recontagem/previa       auditoria.recontagem — sem gravar nada, para os itens
                                               que a recontagem automática pegaria: mostra por setor quantos itens recebe e quem conta
                                               (`setores[{ area_id, nome, total, auditores }]`), mais
                                               `sem_setor[]` (SKUs nunca bipadas, a direcionar via `destinos`);
                                               `setores_atribuidos: false` e vazio no modelo antigo
POST   /auditorias/:id/recalcular              auditoria.recalcular — recalcula (com advisory lock por auditoria)
POST   /auditorias/:id/analisar                auditoria.analisar — CONTAGEM_FINALIZADA → EM_ANALISE

GET    /auditorias/:id/movimentacoes           ?produto_id&apenas_consideradas   (leitura de resultado | movimentacao.registrar)
POST   /auditorias/:id/movimentacoes           movimentacao.registrar — { produto_id, tipo: ENTRADA|SAIDA,
                                               quantidade, ocorrido_em, origem?: MANUAL|ERP|NF, documento?,
                                               observacao? }
PATCH  /auditorias/:id/movimentacoes/:movimentacaoId   movimentacao.registrar — { considerada } — desconsidera sem apagar
```

Salvo indicação ao lado, as leituras deste bloco exigem `auditoria.analisar` **ou**
`relatorio.visualizar` (ver "Apuração — notas de contrato").

### Justificativas — RN-27/29

> **Removidas em 18/11/2026 (RN-57):** todas as rotas de escrita e avaliação deste bloco — o `POST` de
> justificativa por item, `/justificativas/lote`, o `PUT`, `/justificativas/pendentes`,
> `/justificativas/avaliar-lote` e `/justificativas/:justificativaId/avaliar` — e as permissões
> `justificativa.registrar` e `justificativa.avaliar`. Continuam só o `GET` das justificativas do item
> (histórico das auditorias antigas) e `POST /itens/:produtoId/validar` (validação manual, RN-20).
> O bloco abaixo fica como registro do contrato antigo.

```
GET    /auditorias/:id/itens/:produtoId/justificativas     (continua — leitura do histórico)
POST   /auditorias/:id/itens/:produtoId/justificativas     [removida em 18/11/2026]
                                               { motivo_id, observacao?, quantidade_justificada? }
                                               permissão justificativa.registrar
POST   /auditorias/:id/justificativas/lote     [removida em 18/11/2026]
                                               { produto_ids[] (1–200), motivo_id, observacao? }
                                               permissão justificativa.registrar. Justifica vários itens com o
                                               MESMO motivo, em nome de quem chama. Entra só o item que exige
                                               justificativa, ainda não tem uma PENDENTE/APROVADA e cujo motivo
                                               serve ao tipo (falta/não localizado × sobra/inesperado; AMBOS serve
                                               a todos). Falha de um item não derruba os outros →
                                               200 { registradas[], falhas[{ produto_id, codigo, mensagem }] }.
                                               UM aviso ao gestor por lote, não um por item
PUT    /auditorias/:id/justificativas/:justificativaId     [removida em 18/11/2026]
                                               idem, parcial — só o próprio autor, só status PENDENTE
POST   /auditorias/:id/justificativas/:justificativaId/avaliar     [removida em 18/11/2026]
                                               { decisao: APROVADA|REPROVADA, parecer? }
                                               permissão justificativa.avaliar (perfil diferente)
GET    /auditorias/:id/justificativas/pendentes     [removida em 18/11/2026]
                                               permissão justificativa.avaliar — fila das PENDENTES da auditoria
POST   /auditorias/:id/justificativas/avaliar-lote     [removida em 18/11/2026]
                                               { ids[] (1–200), decisao: APROVADA|REPROVADA, parecer? }
                                               parecer ≥5 caracteres ao reprovar. Cada uma passa pelas MESMAS
                                               regras de `avaliar` (permissão, separação de funções,
                                               transação própria); falha de uma não derruba as outras →
                                               `{ avaliadas: [id], falhas: [{ id, mensagem }] }`
POST   /auditorias/:id/itens/:produtoId/validar     (continua)
                                               { observacao? } — confirma item SEM_CONSENSO (RN-20)
```

> **`registrar` e `avaliar` são permissões deliberadamente separadas** desde a
> Fase 1 (`justificativa.registrar` × `justificativa.avaliar`): quem explica
> a divergência não é quem aprova a própria explicação. Reprovar não permite
> reeditar — o fluxo é registrar de novo (`POST`), a linha reprovada fica
> como histórico.

### Evidências — RN-28

> **Envio e exclusão removidos em 18/11/2026 (RN-57)**, com as permissões `evidencia.enviar` e
> `evidencia.excluir`. Continuam a lista, o arquivo e o `.zip`, para ler as evidências antigas.
> A foto da contagem (`.../scans/:clientUuid/foto`, `auditoria.contar`) não é afetada.

```
GET    /auditorias/:id/evidencias              ?item_resultado_id&escopo=AUDITORIA|ITEM|JUSTIFICATIVA
GET    /auditorias/:id/evidencias/arquivo-zip                   todas as evidências num .zip (gravado
                                                                como EXPORTAR na trilha)
POST   /auditorias/:id/evidencias                              [removida em 18/11/2026] multipart (arquivo + descricao?), escopo=AUDITORIA
POST   /auditorias/:id/itens/:produtoId/evidencias              [removida em 18/11/2026] multipart, escopo=ITEM
POST   /auditorias/:id/justificativas/:justificativaId/evidencias  [removida em 18/11/2026] multipart, escopo=JUSTIFICATIVA
GET    /auditorias/:id/evidencias/:evidenciaId/arquivo          stream autenticado, nunca URL pública
DELETE /auditorias/:id/evidencias/:evidenciaId  [removida em 18/11/2026] { motivo (mín. 5) }   evidencia.excluir — soft delete
```

Leitura e download: `auditoria.analisar` | `relatorio.visualizar`. Envio (até 18/11/2026): `evidencia.enviar`.

Aceita `image/jpeg`, `image/png`, `image/webp`, `application/pdf`. O teto de
tamanho do multer é só infraestrutura — o limite que vale de fato (MB por
arquivo, máx. por item, tipos aceitos) é parâmetro **congelado** na auditoria
(RN-06) e conferido no service contra o buffer real. Toda evidência grava
`hash_sha256` do conteúdo recebido; o download devolve o hash no header
`X-Conteudo-Sha256` para conferência.

### Encerramento — RN-30/31 (desde 18/11/2026, RN-57)

```
POST   /auditorias/:id/finalizar                auditoria.finalizar (Auditor e Gestor de Auditoria)
                                                { justificativa? } — texto livre de contexto do
                                                encerramento, gravado em auditorias.justificativa_encerramento
                                                CONTAGEM_FINALIZADA (com saldo) ou EM_ANALISE → FINALIZADA
                                                → 200 { auditoria serializada }
GET    /auditorias/:id/pendencias-encerramento  o checklist (RN-30) que esta rota confere
```

Faz o mesmo encerramento transacional de antes (RN-31): trava a linha, confere o checklist,
materializa `auditoria_indicadores`, transiciona para `FINALIZADA` (evento `AUDITORIA_FINALIZADA`) e
o trigger congela o resultado. Um botão só, sem etapa de aprovação. Erros:

| Código | Quando |
|---|---|
| `422 STATUS_NAO_PERMITE` | auditoria fora de `CONTAGEM_FINALIZADA`/`EM_ANALISE` |
| `422 SEM_SALDO` | saldo ainda não importado (RN-54) |
| `422 PENDENCIAS` | checklist com pendência: contagem aberta, item sem consenso ou leitura não reconhecida sem tratativa — lista completa |

O texto é opcional; vazio ou só espaços não grava nada.

### Análise, aprovação e encerramento — RN-30/31 (contrato antigo, até 18/11/2026)

> **Removidas em 18/11/2026 (RN-57):** `POST /solicitar-justificativa`, `POST /encaminhar-aprovacao`
> e `POST /aprovacoes`, com as permissões `auditoria.solicitar_justificativa` e `auditoria.aprovar`.
> Continua só `GET /aprovacoes`, para ler as decisões das auditorias antigas. O bloco abaixo fica
> como registro.

```
POST   /auditorias/:id/solicitar-justificativa  [removida em 18/11/2026] auditoria.solicitar_justificativa
                                                EM_ANALISE → AGUARDANDO_JUSTIFICATIVA (se houver pendência)
POST   /auditorias/:id/encaminhar-aprovacao     [removida em 18/11/2026] auditoria.analisar — { justificativa? }
                                                exige zero pendências → AGUARDANDO_APROVACAO
GET    /auditorias/:id/aprovacoes               (continua) etapas_configuradas, proxima_etapa, decisões já tomadas
POST   /auditorias/:id/aprovacoes               [removida em 18/11/2026] auditoria.aprovar — { etapa: ANALISE|GESTOR|DIRETORIA,
                                                decisao: APROVADA|REPROVADA|DEVOLVIDA, observacao?, motivo_id? }
                                                → 201 { decisao, finalizada, auditoria }
```

`motivo_id` vem de `GET /motivos-devolucao`; o schema o deixa opcional e é o service que decide
se a decisão o exige (APROVADA nunca leva motivo).

> Aprovar a **última** etapa configurada finaliza a auditoria (RN-31) na
> mesma transação — materializa `auditoria_indicadores` e transiciona para
> `FINALIZADA` antes do `COMMIT`; não existe um segundo passo de "finalizar".
> `REPROVADA`/`DEVOLVIDA` reinicia a cadeia de decisões (a etapa seguinte
> precisa decidir de novo) e volta a auditoria para `AGUARDANDO_JUSTIFICATIVA`
> (DEVOLVIDA) ou `EM_ANALISE` (REPROVADA). Decidir uma etapa que não é a
> pendente devolve `409 ETAPA_INCORRETA`.

### Reabertura — RN-33

```
GET    /auditorias/:id/reaberturas              histórico, com o estado anterior congelado
POST   /auditorias/:id/reabrir                  { motivo (mín. 20 caracteres) } — só FINALIZADA
```

`auditoria.reabrir` não está em nenhum perfil operacional por padrão — reabrir
desfaz uma auditoria já encerrada, e o resultado/indicadores anteriores à
reabertura ficam congelados em `resultado_congelado` (não exposto pela API,
serve como prova arquivada). Reabrir também reinicia a cadeia de aprovação (sem efeito desde
18/11/2026). A auditoria reaberta volta a `EM_ANALISE` e é finalizada de novo por `POST /finalizar`.

### Pós-encerramento — RN-32

Depois de `FINALIZADA`, o resultado apurado, as evidências e os indicadores
materializados são imutáveis — bloqueado tanto no service (`422
AUDITORIA_ENCERRADA`) quanto por trigger no banco, como segunda barreira.
Nova justificativa também era recusada fora da janela de tratativa (até 18/11/2026; hoje não há
rota de justificativa). Reabrir é o único caminho de volta.

## Dashboards e relatórios (Fase 6)

Filtros de rede — os mesmos em todo endpoint desta seção que aceita filtro:
`periodo_inicio`/`periodo_fim` (AAAA-MM-DD, aplicados a `finalizada_em`; **ambos inclusivos**: o
dia de `periodo_fim` entra inteiro, no fuso da sessão do banco como o início — quem antes mandava o
dia seguinte para compensar passa a ganhar um dia a mais), `regional_id`,
`marca_id`, `uf` e `loja_id`. Nenhum é obrigatório; sem filtro, o recorte é só o escopo do token
(RN-35). A exportação de divergências aceita os mesmos, **menos** `loja_id`.

```
GET    /dashboard/executivo        ?(filtros de rede)  (seção 33)                       indicador.visualizar
GET    /indicadores/evolucao-conformidade ?periodo&de&ate&regional_id&loja_id&marca_id&uf&auditor_id&criticidade
                                                                                         indicador.visualizar
GET    /indicadores/ranking-lojas  ?...&ordenar=acuracidade|perda|conformidade_asc|conformidade_desc&limit(1-100, padrão 20)
                                                                                         (seção 31)  indicador.visualizar
GET    /indicadores/ranking-produtos ?...&tipo=perda|falta|sobra|reincidencia|risco&limit  (seção 30)  indicador.visualizar
GET    /indicadores/evolucao-loja/:lojaId  ?periodo_inicio&periodo_fim   série + tendência  (seção 32)
                                                          indicador.visualizar | indicador.historico_loja
POST   /indicadores/atualizar-reincidencia   força o refresh da view (configuracao.editar — só ADMIN por padrão)

GET    /relatorios/auditoria/:id             JSON completo do relatório final           relatorio.visualizar
GET    /relatorios/auditoria/:id/export      ?formato=xlsx|csv|pdf                       relatorio.exportar
GET    /relatorios/divergencias/export       ?formato=xlsx|csv|pdf&(filtros de rede acima)  relatorio.exportar
```

> Os CSV exportados (inclusive o CSV de relatórios e o compartilhado) gravam instantes em ISO 8601 UTC
> (`2026-12-08T14:30:00.000Z`). No Excel brasileiro o horário aparece 3 h à frente de Brasília (UTC-3).
> Para converter: importe a coluna pelo Power Query (Dados > De Texto/CSV), que lê o ISO 8601 como
> data/hora UTC, e use `DateTimeZone.SwitchZone(valor, -3)`; ou, com o texto já convertido em data/hora
> no Excel, subtraia 3 h (`=A2-3/24`).

> Não existe `GET /dashboard/auditoria/:id` nem `GET /indicadores/motivos`/`criticidade` como
> endpoints próprios. Ver as notas de "o que mudou" na Fase 6 em `docs/09-plano-de-fases.md` —
> o conteúdo do dashboard por auditoria já sai de `GET /auditorias/:id` e
> `GET /auditorias/:id/indicadores`; a distribuição por motivo e por criticidade sai embutida
> em `GET /dashboard/executivo` (`distribuicao_motivos`/`distribuicao_criticidade`).
> `formato=pdf` chegou na Fase 8+ (seção 39) — `pdfkit`, identidade visual própria (faixa azul
> de cabeçalho, cores de classificação), sem depender de headless browser.

**`ranking-lojas?ordenar=acuracidade`** traz a **melhor** acuracidade financeira média primeiro
(`DESC NULLS LAST`; a documentação antiga dizia "pior", o código nunca ordenou assim).
`ordenar=perda` traz a maior `divergencia_absoluta_custo` acumulada primeiro.
`ordenar=conformidade_asc` / `conformidade_desc` (30/10/2026, tela de Indicadores) ordenam pela
**conformidade em unidades** (RN-23) —, pior e melhor primeiro respectivamente;
são o que alimenta "Onde agir" e "Melhores" na aba Rede.
`acuracidade_sku_media` de cada loja é a média das auditorias **ponderada por `unidades_base`**
(era `AVG` simples até 07/12/2026), igual à Central e ao dashboard.

**`GET /dashboard/executivo` — recortes de conformidade (30/10/2026).** Além de
`conformidade_por_regional`, a resposta traz `conformidade_por_marca`
(`{ marca_id, marca_nome, conformidade, total_auditorias }`) e `conformidade_por_uf`
(`{ uf, conformidade, total_auditorias }`). Mesma fórmula (média ponderada por `total_skus`),
mesmos filtros e mesmo escopo RN-35 da regional; ordenados do pior para o melhor. Campos
aditivos — nada que a tela anterior lia mudou. `distribuicao_status_auditoria`,
`distribuicao_tipo_auditoria` e `distribuicao_criticidade` continuam sendo devolvidos, mas a tela
de Indicadores deixou de exibi-los (status já está na Central, em "Execução do Plano").

**`ranking-produtos?tipo=`** muda o que `valor` significa na resposta — não é sempre dinheiro:
`perda`/`sobra` somam R$ (valor absoluto da divergência); `falta` é uma **contagem** de
ocorrências de falta/não localizado, não valor; `reincidencia` é o número de lojas
*diferentes* onde o produto cruzou o limiar de reincidência (RN-26,
`reincidencia.min_ocorrencias`/`reincidencia.janela_meses`, configuráveis); `risco` (Fase 8+,
seção 29) é um score composto de 0 a 100 — soma ponderada de quatro sinais (frequência, valor
financeiro, quantidade divergente, recência), cada um normalizado por percentil **dentro do
recorte da própria consulta** (rede inteira por padrão; só de uma regional quando o chamador
filtra por `regional_id`). Pesos configuráveis em `score_risco.pesos` (objeto JSON com as
chaves `frequencia`/`valor`/`quantidade`/`recencia`, devem somar 1 — o sistema não valida a
soma, é o administrador que decide o que cada dimensão pesa). Sem IA, sem modelo treinado:
é aritmética simples e auditável sobre `mv_divergencias_confirmadas`.

**`evolucao-loja`** devolve, para cada auditoria finalizada da loja em ordem cronológica, o
ponto real (`acuracidade_financeira_custo`) e o ponto da reta de tendência
(`tendencia`, regressão linear por mínimos quadrados sobre a ORDEM das auditorias, não a
data — auditorias não são espaçadas uniformemente no tempo). `tendencia_inclinacao` é o
coeficiente angular: positivo melhora, negativo piora, `null` com menos de duas auditorias.

**Exportação** (`/export`) devolve o arquivo direto (`Content-Disposition: attachment`), não
um link — quem chama precisa do header `Authorization`, então não é uma URL clicável simples.
`relatorio.exportar` é permissão separada de `relatorio.visualizar` (o Gestor da Loja, por
exemplo, tem a segunda e não a primeira): consegue ver o relatório na tela, não consegue
baixar o arquivo.

## Central de Auditoria (Fase 8+)

O DASHBOARD da operação, mais a aba de ação que saiu de dentro dele. **Dois endpoints, não
doze** — um por tela, cada um cabendo numa resposta:

```
GET /central               ?periodo&de&ate&regional_id&loja_id&marca_id&uf&auditor_id&criticidade&status
GET /central/prioridades   ?(os mesmos filtros)
```

`GET /central` é o painel: nove consultas agregadas em paralelo no servidor, cacheadas com o
mesmo TTL do dashboard executivo (a chave separa o escopo do token e quem tem
`desempenho.organizacao_visualizar`, porque o bloco de desempenho muda com ela).
`GET /central/prioridades` é a fila da tela "Alertas" (antes "Prioridades de hoje").

> **Por que duas rotas, e não um bloco a mais na primeira.** As telas têm ciclos de vida
> diferentes: o Dashboard é olhado de relance, a fila é trabalhada item a item e recarregada a
> cada pendência resolvida. Juntas, resolver uma tratativa obrigaria a recalcular todos os
> gráficos. Os agregados que alimentam as duas são os MESMOS (`centralRepo.panoramaAuditorias`,
> `ncRepo.resumo`, `centralRepo.saudeLojas`), então o contador de
> atenção do painel nunca diverge do tamanho da fila.

> **Nenhuma lista no painel.** A Central devolve agregados, SÉRIES e amostras curtas — a
> análise histórica da conformidade é `GET /indicadores/evolucao-conformidade` (é análise, logo
> é dos Indicadores), a lista de divergências é `/nao-conformidades`, e o ranking completo de auditores é `/desempenho/equipe`. Clicar num cartão
> nunca abre uma lista com outro total, porque os contadores saem das MESMAS funções.

Permissão: `indicador.visualizar` — a mesma do painel executivo, **não uma nova**. Ela já separa
quem o negócio manda separar (ADMIN, GESTOR_AUDITORIA, GESTOR_REGIONAL, GESTOR_LOJA e DIRETORIA têm; o AUDITOR
não, e recebe 403 aqui, no servidor). O recorte por loja/regional sai do escopo do token
(RN-35), aplicado no WHERE de toda consulta; `loja_id`/`regional_id` só RESTRINGEM o que o
escopo já permitia — pedir uma loja fora do alcance devolve 200 com os blocos vazios, nunca o
dado de outro escopo.

**Filtros.** `periodo` aceita `hoje|7d|30d|90d|180d|365d|mes|mes_anterior|ano|personalizado`
(padrão `30d`; `personalizado` exige `de` e `ate`). `criticidade` é o "risco" do cockpit — a
faixa congelada na apuração (`BAIXA|MEDIA|ALTA|CRITICA`), aplicada só às consultas de ITEM.
`status` aceita lista separada por vírgula, mesmo formato de `GET /auditorias`.

**Período recorta o que é datado, nunca a fila** (RN-38): `concluidas`, `conformidade`,
`operacao`, `evolucao` e `nao_conformidades` respeitam a janela; `em_andamento`, `pendentes`,
`atrasadas` e `criticas` são a situação de AGORA. Por isso
`auditorias.tendencia_atraso` compara `venceram_no_periodo` (reconstruível) e não a fila — a
fila de um mês atrás não existe mais no banco.

> **Os limites de janela são lidos em UTC.** `services/calculo/periodo.js` monta o recorte como
> dia inteiro em UTC, mas a sessão do Postgres pode rodar em qualquer fuso, e `timestamptz::date`
> converte pelo fuso da SESSÃO — o que deslocava a janela em um dia em `America/Sao_Paulo`
> (`central.repository.diaUTC`/`truncUTC`). O mesmo vale para os baldes do gráfico: truncar em
> −03 fazia uma janela de 7 dias produzir 8 pontos.

Blocos de `GET /central`: `periodo` (`tipo`, `inicio`, `fim`, `anterior_inicio`,
`anterior_fim`), `filtros_aplicados`, `parametros` (`dias_alerta` e os limiares de
reincidência vigentes, para a tela explicar os números), `atencao` (contador por severidade + o
item de topo), `auditorias` (funil, planejado × realizado, SLA e tendências — o cumprimento de
prazo vem com numerador e denominador, `concluidas_no_prazo`/`concluidas_com_inicio`, e o tempo
ativo médio com o do período anterior), `plano` (as auditorias PREVISTAS para o período
pela situação de agora: `planejadas`, `concluidas`, `em_andamento`, `atrasadas`, `a_iniciar`,
`canceladas` — os cinco grupos somam `planejadas`), `operacao` (lojas, SKUs e auditores do
período), `evolucao` (`granularidade` + `pontos`), `conformidade`, `nao_conformidades`
(contadores, `tendencia_criticas`, `risco` e `reincidencia` do período — `ocorrencias` e
`percentual`), `impacto_financeiro` (`total`, `anterior`, `faltas`, `sobras`, `tendencia` — o
mesmo valor absoluto de `nao_conformidades`, separado pelo sinal), `tratativas` (concluídas ×
total das auditorias que entraram em análise no período, com o percentual anterior),
`saude_organizacao` (faixas + `melhores`, `piores`, `mais_divergencias`, `quedas`, `melhorias`,
`criticas_lista` — no máximo 5 lojas cada), `equipe`, `gestores`, `gerado_em`.

> Ausência de base nunca vira zero: `impacto_financeiro.total` é `null` sem auditoria
> FINALIZADA no período, e `tratativas.percentual` é `null` sem tratativa nenhuma — "0%" leria
> como nada concluído quando não havia nada a concluir.

**Granularidade de `evolucao`**: `hoje`/`7d` por dia; `30d`, `mes`, `mes_anterior` e `90d` por
semana; `180d`, `365d` e `ano` por mês. `personalizado` segue a janela pedida: até 14 dias por
dia, até 120 por semana, acima disso por mês. Cada ponto traz `instante`, `criadas`, `concluidas`, `divergencias`,
`conformidade` e, no grão de item, `nao_conformidades`, `criticas`, `faltas_custo` e
`sobras_custo` — a soma dos pontos fecha com os cartões.

**Blocos da Central executiva (redesign de 29/10/2026), todos aditivos:**

| Campo | O que é | Coerência garantida |
|---|---|---|
| `plano` | `planejadas` (data prevista no período) quebradas em `concluidas`, `em_andamento` (iniciada e aberta), `atrasadas` (não iniciada, prevista vencida), `a_iniciar`, `canceladas` | os cinco somam `planejadas` = `auditorias.planejadas` |
| `impacto_financeiro` | `total`, `anterior`, `faltas`, `sobras` (custo, valor absoluto) e `tendencia` (`menor_melhor`) | `total` = `nao_conformidades.valor_absoluto_custo` = `faltas + sobras`; `null` sem auditoria finalizada no período |
| ~~`tratativas`~~ | **Removido em 18/11/2026 (RN-57)** — o bloco saiu da resposta junto com o KPI "Tratativas concluídas" | — |
| `nao_conformidades.reincidencia` | `{ ocorrencias, percentual }` — NCs do período de produto reincidente na mesma loja (RN-26) | percentual sobre o mesmo universo de `nao_conformidades.total` |
| `nao_conformidades.criticas_anterior`, `.tendencia_criticas` | críticas do período anterior | mesma varredura de `ncRepo.resumo` |
| `auditorias.tempo_ativo_medio_seg`, `.tempo_ativo_medio_anterior_seg`, `.concluidas_com_tempo` | "quanto tempo leva para auditar uma loja": média, por auditoria finalizada no período, da SOMA do tempo ativo dos auditores (`auditoria_jornada_sessoes.segundos_ativo`, pausas e inatividade descontadas) — horas de trabalho, não o calendário entre abrir e fechar. Substitui `tempo_medio_conclusao_seg`/`tempo_medio_anterior_seg` (29/10/2026) | auditoria sem tempo ativo medido fica fora da média; `null` quando nenhuma tem. A Central chama `jornadaService.garantirCalculo` antes de ler |
| `auditorias.concluidas_no_prazo`, `.concluidas_com_inicio` | as contagens por trás de `cumprimento_prazo_percentual` | — |
| `evolucao.pontos[].nao_conformidades`, `.criticas`, `.faltas_custo`, `.sobras_custo` | grão de ITEM por ponto | a soma dos pontos fecha com os cartões (há teste) |

`personalizado` agora escolhe a granularidade pelo tamanho da janela (até 14 dias → dia; até
120 → semana; acima → mês) em vez de cair sempre em mês.

> `evolucao.pontos` vem de `generate_series`, não das linhas: um intervalo sem auditoria
> nenhuma precisa existir como zero, senão o gráfico "pula" o buraco e desenha uma subida onde
> houve uma parada. `conformidade` dentro do ponto continua `null` (e não 0) quando não houve
> auditoria finalizada — zero ali faria a conformidade despencar todo fim de semana.

> `equipe` e `gestores` são mutuamente exclusivos, e `null` **não** é "sem dados": é "esta
> informação não é sua". Quem tem `desempenho.organizacao_visualizar` (ADMIN e DIRETORIA) recebe
> `gestores` — uma linha por Gestor de Auditoria com os agregados da equipe dele, da MESMA função
> da tela da equipe (`organizacaoService.resumoPorGestor` → `montarResumoEquipe`) — e
> `equipe: null`; elas navegam Gestor → Equipe → Auditor (RN-37). Os demais recebem `equipe`,
> que exige `desempenho.equipe_visualizar` e vem de `equipeService.resumoEquipe`, a MESMA função
> da tela "Desempenho da Equipe" (para o Gestor de Auditoria, a equipe são os auditores das
> auditorias em que ele é o GESTOR). `equipe.top` traz no máximo CINCO auditores, o bastante
> para o gráfico comparativo do painel; o ranking inteiro continua em `/desempenho/equipe`, e
> sem a permissão os nomes nem saem da API.

### `GET /central/prioridades`

Três listas com propósitos distintos, na ordem em que a tela as lê:

| Bloco | Responde | Granularidade |
|---|---|---|
| `prioridades` | "o que faço em bloco?" | agregado, até 5 |
| `fila` | "em qual auditoria eu clico agora?" | uma linha por situação, até 25 |
| `alertas` | "onde o problema está se formando?" | diagnóstico nomeado, até 8 |

Mais `resumo` (idêntico ao `atencao` do painel, pelo mesmo cálculo), `periodo`, `parametros`
(`dias_alerta`, `dias_parado`) e `gerado_em`.

Cada item de `prioridades`/`alertas` traz `href` pronto — sempre uma rota real do módulo dono,
já filtrada (`/auditorias?status=…&data_fim=…`, `/nao-conformidades?criticidade=CRITICA`), nunca uma
âncora de volta para a própria Central.

Cada item de `fila` traz `loja`, `auditoria`, `severidade` (`critico|alto|medio|normal`),
`metrica` ("29 dias em atraso") e `acoes` — **já filtradas por permissão no servidor**. Sem
`auditoria.iniciar`, o atalho "Abrir para iniciar" não existe na resposta; um item sem nenhuma
ação disponível vem com `acoes: []`. Esconder no cliente não seria proteção nenhuma.

Uma auditoria cai em no máximo UM motivo de prazo (o mais grave), e pode ganhar um segundo item
quando tem divergência crítica pendente — são ações diferentes, em telas diferentes. Nenhum
motivo ocupa mais de 8 posições: sem esse corte, 30 auditorias atrasadas empurrariam para fora
a divergência crítica da posição 31, que é justamente a que ninguém pode deixar passar.

**Tarefas do Gestor por etapa (RN-46).** Quando a auditoria espera uma decisão, ela entra na `fila`
com o motivo da etapa e o botão que leva direto à tela onde se resolve:
`DECIDIR_RECONTAGEM` (`CONTAGEM_FINALIZADA` — recontar ou finalizar, abre as divergências) e
`FINALIZAR_AUDITORIA` (`EM_ANALISE` — "Finalizar auditoria", abre o encerramento). Valem as mesmas
regras de permissão das demais ações: sem a permissão da ação, o item vem com `acoes: []`.

> Até 18/11/2026 havia `JUSTIFICATIVAS_AGUARDANDO` (`AGUARDANDO_JUSTIFICATIVA`) e
> `APROVACAO_PENDENTE` (`AGUARDANDO_APROVACAO`). Com a RN-57 viraram `FINALIZAR_AUDITORIA`, que
> também cobre uma auditoria antiga que ainda esteja num desses status.

**`/indicadores/evolucao-conformidade`** escolhe a granularidade pelo `periodo` com a mesma
tabela da Central (`hoje`/`7d` por dia, `30d`/`mes`/`mes_anterior`/`90d` por semana,
`180d` em diante por mês; aqui `personalizado` cai em mês, porque a rota não passa os limites
da janela) e devolve, por ponto, a conformidade em unidades (RN-23, ponderada pela base) e o valor da reta de
tendência — a MESMA `regressaoLinear` de `evolucao-loja`, não uma segunda implementação.

## Agenda de Auditorias (RN-42)

Calendário das auditorias PROGRAMADAS — quando, onde, qual, quem e em que situação. Leitura
pura (só SELECT, sem cache e sem `audit_logs` — navegar a agenda é leitura, mesma regra da
Central), sobre as MESMAS auditorias de sempre.

```
GET /agenda           ?de&ate&loja_id&regional_id&auditor_id&gestor_id&situacao&tipo
GET /agenda/resumo     ?loja_id&regional_id&auditor_id&gestor_id&tipo&limite   (situacao é ignorado)
GET /agenda/opcoes
```

Permissão própria: `agenda.visualizar` (ADMIN, DIRETORIA, GESTOR_AUDITORIA, GESTOR_REGIONAL, GESTOR_LOJA — **não**
o AUDITOR, que tem `auditoria.listar` mas não deve enxergar o planejamento geral da rede/loja).
Escopo por `montarEscopo` (RN-35), o mesmo fragmento que a Central usa — nenhuma regra paralela.

**`GET /agenda`** — eventos da janela `[de, ate]` (`AAAA-MM-DD`, ambos obrigatórios, janela
máxima de 93 dias — cobre a grade mensal inteira com folga para navegação). `situacao` filtra por
`AGENDADA|EM_ANDAMENTO|ATRASADA|CONCLUIDA|CANCELADA` (RN-42), nunca o `status` bruto da
auditoria. Cada evento: `id, numero, descricao, tipo, status, situacao, data_prevista,
hora_inicio_prevista, hora_fim_prevista, dias_de_atraso (só quando ATRASADA), loja{id,
codigo_loja, nome_loja, regional}, auditores[], gestores[], total_skus, observacoes,
iniciada_em, created_at`. Ordenado por `data_prevista, hora_inicio_prevista NULLS LAST, id`.

**`GET /agenda/resumo`** — os quatro KPIs do topo mais "Próximas auditorias":

```json
{
  "hoje": "2026-09-11",
  "kpis": { "hoje": 2, "proximas": 11, "em_andamento": 3, "atrasadas": 1 },
  "proximas": [ /* eventos, situação sempre AGENDADA, data_prevista > hoje, até `limite` (padrão 8, máx 20) */ ]
}
```

> **Os quatro KPIs NUNCA são recortados por período** (mesmo princípio da RN-38 para a fila da
> Central): são a verdade de AGORA, não do mês que o calendário está mostrando. Só
> loja/regional/auditor/gestor/tipo os restringem; `situacao` é ignorado de propósito — os
> quatro números JÁ SÃO a contagem por situação. `hoje` (`data_prevista = CURRENT_DATE`) e
> `proximas` (`> CURRENT_DATE`) nunca contam a mesma auditoria duas vezes.

**`GET /agenda/opcoes`** — `{ lojas[], regionais[], auditores[], gestores[] }`, sempre DERIVADAS
das auditorias que o principal pode ver (nunca o catálogo inteiro de `/lojas`/`/usuarios` —
DIRETORIA e GESTOR_LOJA não têm `loja.listar`/`usuario.listar`). Alimenta os seletores da barra
de filtros: um Gestor de Loja nunca consegue selecionar, nem ver listada, uma loja fora do
próprio escopo.

Horário previsto (`hora_inicio_prevista`/`hora_fim_prevista`, `'HH:MM'`, ambos opcionais) entra
por `POST`/`PUT /auditorias` — ver a seção "Auditorias — ciclo de vida" acima.

## Não Conformidades (rede)

A tela de rede sobre divergência e tratativa (Planos de Ação foi removido em out/2026 — as rotas
`/planos-acao` não existem mais e respondem 404). Até aqui ela só existia DENTRO de uma
auditoria (`/auditorias/:id/divergencias`); quem precisava da pergunta atravessada — "o que está
atrasado na minha regional?" — não tinha para onde ir.

```
GET /nao-conformidades           ?(filtros de rede)&status_auditoria&classificacao&status_tratativa&q&ordenar&cursor&limit
GET    /nao-conformidades/lojas                 uma entrada por loja do escopo (RN-35) com a ÚLTIMA auditoria finalizada: acuracidade financeira e de SKU,
                                               divergências, críticas, impacto, variação desde a anterior e total de auditorias (aba Conformidade); filtros regional_id, uf, q
GET /nao-conformidades/panorama  ?(idem, sem paginação/ordenar)   resumo por gravidade + reincidência
```

"Filtros de rede" aqui são os da Central — `periodo` (padrão `30d`), `de`, `ate`, `regional_id`,
`loja_id`, `marca_id`, `uf`, `auditor_id`, `criticidade` — e não os `periodo_inicio`/`periodo_fim`
do painel executivo. `status_auditoria` e `classificacao`
(`FALTA|SOBRA|NAO_LOCALIZADO|INESPERADO`) aceitam lista separada por vírgula; `ordenar` aceita
`impacto_desc|impacto_asc|criticidade_desc|recente`.

Permissão: `auditoria.analisar` OU `relatorio.visualizar` — as MESMAS das rotas de resultado por
auditoria, nenhuma nova. O AUDITOR não tem nenhuma das duas e recebe 403; o recorte por
loja/regional continua saindo do escopo do token (RN-35).

**Somente leitura.** Justificar, anexar evidência e avaliar continuavam em
`/auditorias/:id/...` — cada item destas listas traz `auditoria.id` justamente para o link
funcionar. Duplicar a escrita aqui criaria dois caminhos para a mesma transição de estado.
Desde 18/11/2026 (RN-57) essas ações não existem mais; o link continua levando à auditoria. A tela
deixou de mostrar o cartão "Principais causas", e `/panorama` deixou de devolver `causas`.

**Recorte padrão** (RN-41): não conformidades parte de auditoria `FINALIZADA` (o apurado
congelado, mesmo recorte da Central); `status_auditoria` alarga esse universo para o que ainda
está em andamento. `/panorama` devolve `periodo`, `parametros`, `resumo` e `reincidencias` (`causas` saiu em 18/11/2026).

Paginação por cursor na lista, keyset sobre (ordenação, id) — a mesma disciplina de
`/auditorias/:id/divergencias`, e pelo mesmo motivo: uma divergência que "some" na página
3 é exatamente o item que não podia sumir.

`GET /auditorias` ganhou o filtro `criticidade` (`BAIXA|MEDIA|ALTA|CRITICA`): devolve as
auditorias que TÊM ao menos uma divergência daquela gravidade sem tratativa aprovada. É o que faz
o cartão "3 auditorias críticas" da Central abrir a lista com exatamente aquelas três.

## Histórico de conformidade da loja (Fase 8+, seção 32-B)

> **Tela retirada em 11/12/2026:** a página `/lojas/:lojaId/historico` saiu do frontend, porque a evolução da loja (`/indicadores/evolucao-loja/:lojaId`) a substituiu. Os endpoints abaixo continuam no backend, sem nenhuma tela que os chame hoje.

```
GET /indicadores/historico-conformidade/:lojaId          ?ano_inicio&ano_fim&categoria&tipo
GET /indicadores/historico-conformidade/:lojaId/filtros  anos e tipos que ESTA loja possui
GET /indicadores/historico-conformidade/:lojaId/export   ?formato=csv|xlsx|pdf (padrão csv)&(mesmos filtros)
```

**Convive com `evolucao-loja`, não a substitui.** As duas leem a mesma base congelada e
respondem perguntas diferentes: `evolucao-loja` é POR AUDITORIA (operacional — "como variou de
uma contagem para a outra"); esta é POR ANO com recorte por categoria (gerencial — "melhorou ou
piorou ao longo dos anos, e em quê"). As telas se cruzam por link.

**"Conformidade" é a acuracidade por UNIDADES da RN-23** (alterada em 01/12/2026) —
Σ menor(contado, saldo) ÷ Σ maior(contado, saldo) —, o mesmo número da Central, do dashboard, do
`ranking-lojas` e do e-mail de auditoria finalizada. **Mudança de contrato de números
(decisão do usuário):** até então o histórico (`serie[].pontuacao`, `resumo.conformidade_*`,
`categorias[]`, as exportações CSV/XLSX/PDF) contava SKUs conformes ÷ SKUs auditados, e por isso
destoava das demais telas (62,5% por SKU contra 91,35% por unidades para a mesma loja). Os nomes dos
campos não mudaram; mudou o que medem. Os contadores por SKU (`total_skus`, `skus_divergentes`,
`skus_falta`...) seguem na resposta como **contagens informativas**, e `serie[]`,
`categorias[].historico[]` e `auditorias[]` ganharam `unidades_corretas`/`unidades_base`
(`null` quando a auditoria antiga não tem a base gravada — nunca 0). Não há campo "por SKU"
da pontuação: nenhuma tela o consome.

**A agregação anual é média ponderada pela base, não média de percentuais.** Uma auditoria
dirigida de 300 unidades e uma geral de 40 mil não podem pesar igual no indicador do ano:
pondera-se `acuracidade_sku` por `unidades_base` (a mesma conta da Central). Na categoria, que não
tem indicador congelado, somam-se as unidades certas e envolvidas dos itens (menor e maior entre
`quantidade_final` e `quantidade_teorica_ajustada`) e divide-se no fim. Já a **acuracidade financeira** do ano é
média ponderada dos valores CONGELADOS de cada auditoria (peso: `valor_teorico_custo`) — não é
recalculada porque a base da RN-24 inclui o valor dos itens inesperados, que
`auditoria_indicadores` não guarda em coluna própria; recalcular produziria um número parecido,
porém diferente do congelado, e dois números quase iguais para a mesma coisa é pior que um.

**Categoria é `produtos.categoria`** — a única dimensão de categoria que o sistema tem (a mesma
que recorta a auditoria cíclica e alimenta `GET /produtos/categorias`). A resposta traz
`cobertura_categorias` (0..1): a fração dos itens auditados que tem categoria cadastrada. Sem
ela, um recorte sobre 2% do estoque pareceria representar a loja inteira.

**Não existe filtro de status**: por RN-31 só auditoria `FINALIZADA` tem indicador congelado,
então um select de status teria um único valor útil. O período é por ANO (não por data), porque
a agregação é anual — pedir dia/mês sugeriria granularidade que a resposta não tem.

**Ausência de dado nunca vira zero.** Ano dentro do intervalo sem auditoria volta com
`pontuacao: null` e não entra na regressão; com menos de dois períodos apurados a tendência é
`INDETERMINADA`, não "estável".

**Regra de estabilidade** (`services/calculo/conformidade.js`): a tendência sai de uma regressão
linear sobre a ORDEM dos períodos com dado; `|inclinação| < 2 p.p./ano` é ruído, não movimento.
Para categoria o limiar é 3 p.p. (menos itens, mais variação por acaso).

**Insights** (`services/calculo/insightsConformidade.js`) são derivados: cada um traz `codigo`,
`tom`, `texto` e `dados` com os números que sustentam a frase. A ordem é a de leitura — o que
exige ação primeiro, a ressalva sobre qualidade do dado por último.

**Permissão**: `indicador.visualizar` **ou** `indicador.historico_loja` para ver, e
`relatorio.exportar` para o arquivo (o Gestor da Loja tem a primeira e não a última). A segunda é
a permissão estreita do Auditor (RN-37): dá o histórico e a evolução de UMA loja do seu escopo,
sem abrir o painel executivo nem os rankings de rede, que seguem exigindo `indicador.visualizar`.
O alcance à loja é checado por `podeAcessarLoja` (RN-35)
**antes do cache**, e loja fora do escopo devolve **404, não 403** — confirmar que ela existe já
seria informação indevida. A consulta é gravada na trilha (`CONSULTAR`), com os filtros no
`contexto` da mesma linha.

## Trilha de auditoria do sistema (Fase 8+, seção 42)

Tudo aqui exige o perfil **ADMIN** (além de `log.visualizar`) — exclusivo do Administrador desde out/2026.
O mesmo vale para `GET`/`PUT /configuracoes`. As listas de criticidades e motivos usadas dentro
da auditoria continuam abertas pelas permissões de auditoria.

```
GET    /logs           ?q&modulo&acao&usuario_id&auditoria_id&entidade&entidade_id&de&ate&cursor&limit
GET    /logs/resumo    (mesmos filtros)  contadores para os indicadores da tela
GET    /logs/catalogo  módulos e ações com rótulo, para montar os filtros
GET    /logs/export    ?formato=csv|xlsx (padrão csv)&(mesmos filtros)
GET    /logs/:id       evento completo: comparação campo a campo, contexto, IP, user agent
```

**Só GET, e isso é contrato, não omissão.** A tabela `audit_logs` recusa `UPDATE` e `DELETE`
por trigger desde a migration `1700000003`; o repositório não tem método de alteração; o
router não tem verbo de escrita. São três camadas independentes dizendo a mesma coisa —
uma trilha que a própria aplicação consegue reescrever não prova nada (seção 42).

**A gravação não passa por estes endpoints.** Cada service registra o próprio evento pelo
`auditLog.repository`, dentro da mesma transação da operação — é por isso que não existe
`POST /logs`: um evento que pudesse ser criado por fora da operação que ele descreve não
seria prova de nada. `services/log/auditLogService.js` centraliza só a leitura.

**`modulo`** é a tradução de `audit_logs.entidade` (nome de tabela) para o vocabulário da
tela: `usuarios`, `lojas`, `produtos`, `auditorias`, `estoque`, `contagem`, `divergencias`,
`relatorios`, `configuracoes`, `seguranca`, `outros`. O mapa vive em `config/constants.js`
(`MODULO_POR_ENTIDADE`) porque o filtro é resolvido no `WHERE`. `outros` é o **complemento**
das entidades mapeadas, não uma lista — uma tabela criada por uma fase futura aparece nele
sem ninguém precisar editar o mapa.

**`q`** casa contra a coluna gerada `audit_logs.busca` (usuário + entidade + id + ação + os
300 primeiros caracteres de cada JSONB), indexada com GIN trigram (migration `1700000018`).
Não casa contra o rótulo resolvido por JOIN: isso obrigaria a materializar os joins da
tabela inteira antes de filtrar, que é justamente o que a paginação por cursor evita.

**`de`/`ate`** são datas (AAAA-MM-DD); `ate` vale até o **fim** do dia. Período invertido é
`400 VALIDACAO`, não lista vazia. Em `/logs/resumo`, ausência dos dois significa **hoje**
(a resposta devolve `periodo.hoje: true` para a tela rotular os cartões com honestidade).

**Exportação também é auditada** (seção 15): `/logs/export`, os dois `/relatorios/*/export`,
`/indicadores/historico-conformidade/:lojaId/export`, `/auditorias/:id/evidencias/arquivo-zip` e
`/auditorias/:id/mapeamento.xlsx` gravam `EXPORTAR` na trilha, com formato, total de linhas e filtros aplicados no `contexto`.
Até a Fase 8+ a ação `EXPORTAR` existia no enum e nenhum ponto do sistema a usava.

**O rótulo do registro afetado é resolvido na LEITURA**, por `LEFT JOIN` (usuário, loja,
produto, auditoria, e o usuário alvo de uma concessão de perfil). É deliberado: uma FK por
tabela alvo é impossível (`entidade_id` aponta para ~20 tabelas) e desnormalizar o nome no
`INSERT` deixaria a trilha exibindo para sempre o nome ANTIGO de um registro renomeado.

**Nunca grava credencial**: `auditLog.repository.sanitizar` substitui, na escrita, qualquer
chave que case `senha|password|secret|credencial|authorization|api_key` ou `token`/`jwt` como
palavra inteira. `hash` sozinho **não** entra na lista — o SHA-256 de arquivo importado e de
evidência anexada é prova de integridade, exatamente o que a trilha existe para guardar.

## Notificações

Documentação detalhada em `docs/notificacoes/` (arquitetura, catálogo de
eventos, regras de envio, SMTP, Evolution API, push, testes). Resumo dos
endpoints:

**Pessoais** (sem `permissao` — sempre filtrado por `principal.sub`):

- `GET /notificacoes?aba=&limite=&offset=` — a caixa de entrada; `aba` é
  `NAO_LIDAS` (padrão), `LIDAS`, `TODAS`, `CRITICAS`, `AUDITORIAS`, `ESTOQUE`,
  `USUARIOS` ou `SISTEMA`; `limite` 1–100 (padrão 20)
- `GET /notificacoes/contador` — números do sino
- `POST /notificacoes/:id/lida`, `POST /notificacoes/marcar-todas-lidas`
- `GET /notificacoes/preferencias` — "o que eu recebo" (leitura; os canais
  são definidos pelas regras administrativas, não mais aqui)
- `PUT /notificacoes/preferencias/canal/:canal`,
  `PUT /notificacoes/preferencias/evento/:tipo/:canal` — **descontinuados**,
  respondem `410 PREFERENCIA_GERIDA_PELO_ADMIN`

**Administrativas** (`notificacao.regras_gerenciar`, só ADMIN por padrão):

- `GET /notificacoes/regras` — o catálogo agrupado com as regras de cada evento
- `POST /notificacoes/regras`, `PATCH /notificacoes/regras/:id`,
  `DELETE /notificacoes/regras/:id` — CRUD de "evento → quem recebe → canal".
  `POST` recebe `{ tipoCodigo, alvoTipo: PERFIL|USUARIO|PARTICIPANTE|RELACAO,
  alvoValor, canalPush?, canalEmail?, canalWhatsapp? }`; `PATCH`, só os canais
- `GET /notificacoes/envios?tipo=&limite=` — histórico administrativo, destino
  mascarado; `limite` 1–200
- `POST /notificacoes/testes/email` (`{ para }`), `POST /notificacoes/testes/whatsapp`
  (`{ numero }`) — teste de configuração, destino sempre explícito
  A resposta do e-mail é `{ enviado, id_externo, aviso? }`: para endereço de domínio reservado
  (`@exemplo.local`, `@local.test`…) vem `enviado: false` e `aviso`, porque a trava de endereço de
  teste descarta antes de falar com o provedor.

**Outras:**

- `POST /notificacoes/verificar` (`notificacao.verificar`, ADMIN) — força um
  ciclo do worker agora
- `GET /auditorias/:id/notificacoes` (`notificacao.visualizar`) — histórico
  de uma auditoria específica

**Push web** (auto-serviço, sem `authorize` — o dono é sempre `principal.sub`):

- `GET /push/chave-publica` — chave VAPID pública para o navegador assinar
- `POST /push/subscricoes` — `{ endpoint, keys: { p256dh, auth } }`; o
  endpoint precisa ser de um serviço de push reconhecido
- `DELETE /push/subscricoes` — `{ endpoint }`

## Meu Desempenho e desempenho da equipe (Fase 9, RN-37)

```
GET  /desempenho/meu              ?periodo&de&ate   perfil AUDITOR (exigirPerfil) + desempenho.visualizar
GET  /desempenho/meu/home         ?periodo&de&ate   idem — home do Auditor: KPIs + proximas_auditorias (até 4)
                                                     + acesso{perfil, permissoes_efetivas, escopo_resumo}
GET  /desempenho/equipe           ?periodo&de&ate   desempenho.equipe_visualizar — ranking da equipe
GET  /desempenho/equipe/:auditorId  ?periodo&de&ate desempenho.equipe_visualizar | desempenho.organizacao_visualizar
POST /desempenho/metas            desempenho.meta_gerenciar — { usuario_id, metrica, alvo, periodo? (MENSAL
                                   padrão), vigencia_inicio?, observacao? } → 201
POST /desempenho/feedback         desempenho.feedback_registrar — { auditor_id, auditoria_id?, tipo:
                                   QUALIDADE|PRODUTIVIDADE|PRAZO|RECONHECIMENTO|GERAL, conteudo (10–2000) } → 201

GET  /desempenho/organizacao/pessoas/:usuarioId           ?periodo                  desempenho.organizacao_visualizar (RN-69)
                                   → { usuario, periodo, selos[], regional, auditor|null, gestor|null }; cada papel traz nota,
                                   selo, variacao, historico[6], motivo, criterios[], desempenho[{ rotulo, valor }];
                                   auditor.erros { estornos, nao_encontrados, ajustes, divergencias, por_auditoria[], lista[],
                                   tem_mais }; gestor.equipe[{ id, nome, nota, selo, estornos, nao_encontrados, ajustes }]
GET  /desempenho/organizacao/pessoas/:usuarioId/erros     ?periodo, tipo (estorno|nao|ajuste), deslocamento, limite
                                   → { itens[{ familia, tipo_rotulo, quando, auditoria, setor, objeto, detalhe }], tem_mais }
GET  /desempenho/organizacao/pessoas                      ?periodo (30d|90d|ano…)   desempenho.organizacao_visualizar (RN-69)
                                   → { periodo, minimo_auditorias, selos[], pessoas: [{ id, nome, perfil AUDITOR|
                                   GESTOR_AUDITORIA, regional, auditorias, nota|null, selo|null, variacao|null,
                                   historico[6], motivo, criterios[{ chave, nome, peso, valor_texto,
                                   referencia_texto, nota|null, selo|null, ajuda }] }] }
GET  /desempenho/organizacao/pessoas/:usuarioId/atividade   ?periodo&de&ate&cursor&limite   desempenho.organizacao_visualizar
                                   → { usuario, periodo, resumo{criou, editou, excluiu, estornou, mudou_status,
                                   exportou, bipadas}, itens: [{ id, quando, acao, acao_rotulo, entidade, registro,
                                   auditoria, antes, depois, contexto }], proximo_cursor }. 404 se o usuário não existe
GET  /desempenho/organizacao/gestores                     ?periodo   desempenho.organizacao_visualizar
                                   → { gestores: [{ id, nome, metricas{auditores, em_andamento, atrasadas,
                                   no_prazo_percentual, ultima_atividade} }] }
GET  /desempenho/organizacao/gestores/:gestorId/equipes   equipes daquele gestor
GET  /desempenho/organizacao/gestores/:gestorId/equipes/:tipo/:equipeId   ?periodo&de&ate
                                   tipo GESTOR|REGIONAL|LOJA — resumo daquela equipe
```

`periodo` aceita os mesmos valores da Central (`hoje|7d|30d|90d|180d|365d|mes|mes_anterior|ano|personalizado`,
padrão `30d`; `personalizado` exige `de` e `ate`).

**`acuracidade_sku_media` (resumo, evolução mensal e a nota da RN-69) é conformidade em UNIDADES** (RN-23),
ponderada por `unidades_base` das auditorias — a mesma conta da Central —, e não mais a média simples
das acuracidades por auditoria (mudança de 07/12/2026: uma auditoria de 10 unidades deixa de pesar como
uma de 52; **a nota 0–100 de pessoas pode mudar**). Auditoria sem base gravada fica fora da média; sem
nenhuma base o valor é `null`.

**`/desempenho/meu` nunca aceita id de outro usuário** — lê só `req.principal`, e é assim que
"nunca permitir acesso alterando `?auditor_id=`" é cumprido por ausência de parâmetro, não por
checagem. É a única família de rotas com `exigirPerfil(AUDITOR)`: sem ele, o atalho de ADMIN do
`authorize` deixaria o Administrador vendo uma "jornada de contagem" que ele nunca fez.

As demais rotas são sobre OUTRA pessoa e pedem permissões de gestor; o AUDITOR não tem nenhuma.
O escopo do alvo é checado no service (`garantirAuditorNoEscopo`), nunca só pela permissão. Para
o Gestor de Auditoria, a equipe são os auditores das auditorias em que ele é o GESTOR (quem
agenda entra como GESTOR); ADMIN, Gestor Regional e Gestor da Loja seguem pelo alcance de lojas.
A Diretoria propositalmente **não** tem `desempenho.equipe_visualizar` — chega ao auditor só
navegando Gestor → Equipe → Auditor por `desempenho.organizacao_visualizar`, que, por sua vez,
o Gestor de Auditoria não tem (ver a equipe de OUTRO gestor não é direito dele).

## Sistema

```
GET    /health          liveness (fora de /api/v1, sem login) → { status, uptime_segundos }
GET    /health/ready    banco conectado + migrations aplicadas → 200 ou 503 { status, checks }
GET    /api/v1/meta/enums   { perfis, escopos, permissoes, acoes_log, modulos_log, rotulos_acao_log }
                        — fonte única de vocabulário para o frontend (exige login)
```

---

## Rate limiting

| Grupo | Limite |
|---|---|
| `/auth/login` | 10 tentativas / 15 min por IP+email (e bloqueio de 15 min por e-mail+IP após 5 erradas, ver Autenticação) **e** `RATE_LIMIT_LOGIN_IP_MAX` (padrão 40) / 15 min por IP |
| `/auth/refresh` | `RATE_LIMIT_REFRESH_MAX` (padrão 120) / 15 min por IP |
| `POST .../scans` | 120 req/min por usuário (lotes de até 500 ⇒ 60k leituras/min) |
| Uploads (importações de saldo, SKU e loja; evidências; foto de pendência; confirmação de foto IA) | `RATE_LIMIT_UPLOAD_MAX` (padrão 40) / min por usuário |
| `POST .../contagem/foto/analisar` (IA) | `RATE_LIMIT_IA_MAX` (padrão 20) / min por usuário |
| Exports (`/relatorios/*/export`, `/logs/export`, histórico de conformidade) | 5 / min por usuário |
| Demais (tudo autenticado) | `RATE_LIMIT_MAX` (padrão 300) por `RATE_LIMIT_WINDOW_MS` (padrão 1 min), por usuário |

---

## Apuração — notas de contrato

**Permissões.** O bloco de resultado exige `auditoria.analisar` **ou**
`relatorio.visualizar`, e o perfil AUDITOR não tem nenhuma das duas. A exceção,
desde 03/11/2026, são as rotas de divergências listadas acima, que aceitam também
`auditoria.ajustar_quantidade`: para editar a quantidade ele precisa ver saldo,
lido e divergência. O resultado completo, a timeline e as evidências continuam
sem ele, e a tela de contagem segue cega — o `blindCountGuard` protege as rotas de
contagem, a permissão protege estas (RN-07/RN-35).

**Ordenação** (`?ordenar=`): `impacto_desc` (padrão), `impacto_asc`,
`quantidade_desc`, `criticidade_desc`, `produto`. O padrão é impacto financeiro
em valor **absoluto**: uma sobra de R$ 8.000 merece a mesma atenção que uma falta
de R$ 8.000 (RN-25). A paginação é keyset sobre a chave composta (expressão de
ordenação, id) — cursor por id sozinho devolveria itens repetidos e esconderia
outros numa lista ordenada por valor.

**`GET /indicadores`** devolve sempre líquida **e** absoluta, nas duas bases
(custo e venda), mais `acuracidade_custo_anomala`: divergência maior que o próprio
estoque trunca a acuracidade em 0% e levanta a bandeira, em vez de exibir um
percentual negativo (RN-24).

**`POST /finalizar-contagem`** passou a devolver `apuracao` (contadores do
cálculo) e `recontagem_gerada`. Fechar a contagem, apurar o resultado e abrir a
próxima contagem acontecem no mesmo `COMMIT`.

**Item inesperado** sai com `valores.custo_estimado: true` quando o custo não veio
do saldo desta loja (RN-21). O relatório precisa dizer isso: sem o aviso, o
impacto financeiro do item pareceria tão firme quanto o dos demais.
