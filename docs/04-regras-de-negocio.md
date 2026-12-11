# 04 — Regras de Negócio

Cada regra tem identificador estável (`RN-xx`), usado nos nomes dos testes automatizados
(`test/services/RN-18-calculo-divergencia.test.js`) e nas mensagens de erro da API.

---

## Importação e snapshot

**RN-01 — Mapeamento de colunas**
O sistema nunca depende dos nomes de coluna do arquivo. Todo arquivo passa por um mapa
`coluna_arquivo → campo_sistema`. Campos obrigatórios: `codigo_produto`, `quantidade`.
Opcionais: `descricao`, `custo_unitario`, `preco_venda`, `estoque_minimo`, `estoque_maximo`.
Colunas não mapeadas são preservadas em `dados_extras` (nada do arquivo é descartado).

**Planilha padrão (out/2026).** Saldo da loja (por auditoria) e SKUs (catálogo único da rede) usam o
MESMO modelo e o MESMO vocabulário de colunas (`services/importacao/planilhaPadrao.js`): SKU,
Nome do produto, EAN/GTIN, Categoria, Unidade, Saldo, Custo unitário, Preço de venda… Um único
arquivo serve para as duas importações — cada uma usa as colunas dela e ignora as outras. As duas
telas baixam o mesmo modelo. O código do produto é normalizado igual nas importações e na
bipagem (`utils/normalizacaoPlanilha.js`): sem espaços, maiúsculas e zeros à esquerda
preservados, notação científica e mais de 50 caracteres recusados com mensagem própria. CSV em
Windows-1252 (o "CSV" do Excel brasileiro) é detectado e lido sem corromper acentos.

**RN-02 — Normalização numérica**
O parser aceita `1.234,56`, `1234,56` e `R$ 1.234,56` com separador vírgula (e os simétricos com
separador ponto). O separador decimal vem do mapeamento; sem ele (cliente de API que não o informa),
vale o padrão `importacao.separador_decimal_padrao` (por omissão a vírgula), nunca a análise do
arquivo. Valor não parseável ⇒ erro bloqueante na linha, nunca conversão silenciosa para zero.
Valor cujo `.`/`,` contradiz o separador escolhido (`12.5`, `1.23`, `1.2.3` ou `1,234.56` em modo
vírgula, que seriam lidos ×10 ou ×100) também é erro bloqueante da linha, `NUMERO_FORMATO_AMBIGUO`,
com o valor original e o separador esperado; só o agrupamento de milhar válido (grupos de 3
dígitos, ex.: `1.234,56`) é aceito com o outro separador.
**Limite conhecido:** um valor com um único separador seguido de exatamente 3 dígitos (`1.234`,
`12.345`) é ambíguo (milhar ou decimal de 3 casas) e, com a vírgula escolhida, é lido como milhar
(1234). Em arquivo de ponto decimal com 3 casas, escolha o separador Ponto.
Célula NUMÉRICA de XLSX não passa pelo separador (já é número): antes, `12,5` digitado no Excel
virava 125 com o separador vírgula. A sugestão de separador (`separador_decimal_sugerido`, só para
a tela pré-selecionar; o usuário confirma) vota só nas colunas numéricas e só em valor inequívoco:
`1.234` e `12.345` (ambíguos) e milhar válido não votam; sem nenhum voto, ou em empate, a sugestão
é vazia e a tela pede a escolha.

**RN-03 — Validação antes de aplicar**
A importação roda em duas fases: **validar** (produz relatório de erros, não grava snapshot) e
**aplicar** (grava). O gestor só aplica depois de ver o relatório.

Erros **bloqueantes**: quantidade não numérica, código de produto vazio, em notação científica ou
longo demais, código duplicado no arquivo (e, fora da importação por arquivo, quantidade negativa).
**Avisos** (não bloqueiam): produto não cadastrado, custo zerado, preço zerado, descrição divergente
do cadastro, EAN inválido (o código de barras é ignorado e o SKU continua sendo a chave da linha).
Cada valor também precisa caber na sua coluna, e a **soma** do saldo (quantidade, valor de custo e
valor de venda) precisa caber nas colunas agregadas do snapshot: acima disso a importação é
recusada com `SALDO_TOTAL_FORA_DO_LIMITE` (422), na validação, em vez de estourar ao congelar o saldo.

**SKU sem estoque é ignorada (out/2026).** Na importação de saldo por arquivo, linha com
quantidade legível **≤ 0** não entra no snapshot e não gera erro nem aviso — só é contada em
`linhas_ignoradas_sem_saldo`, que a tela de importação mostra. O saldo vem do ERP com o cadastro
inteiro, e auditar SKU zerada só inflaria o snapshot. A checagem roda antes das demais, para uma
linha zerada não acusar duplicidade nem custo/preço inválido; quantidade ilegível continua erro
bloqueante. Consequência: um produto zerado no arquivo que for encontrado na loja aparece como
`INESPERADO` (RN-11). A sincronização de saldo pelo ERP (`erpSaldoService`) não usa esse filtro —
nela, negativo continua erro e zero é aceito.

**RN-04 — Produto não cadastrado na importação**
Comportamento configurável (`importacao.produto_desconhecido`):
`CRIAR_AUTOMATICAMENTE` (cria produto inativo para revisão) | `IGNORAR_LINHA` | `BLOQUEAR_IMPORTACAO`.
Padrão: `CRIAR_AUTOMATICAMENTE`, porque bloquear a auditoria por cadastro incompleto é pior que
auditar com um produto pendente de revisão.

Antes de aplicar a política, a linha cujo SKU não está no catálogo mas cujo EAN está é
**casada pelo EAN** (aviso `PRODUTO_CASADO_POR_EAN`) — não cria duplicado. E o produto criado
provisório por esta regra é **completado e ativado** pela importação de SKUs da loja, em vez de
ser ignorado como "SKU já existe" (situação `COMPLETAR`). O catálogo é **único**: o produto
provisório nasce uma vez para a rede toda (a mesma SKU em outra loja já o encontra), e a próxima
importação de SKUs completa o cadastro para todas as lojas.

**RN-05 — Snapshot congelado**
Ao transicionar para `EM_CONTAGEM`, o sistema grava `congelado_em` no snapshot e calcula
`hash_conteudo`. A partir desse instante, `UPDATE`/`DELETE` em `auditoria_snapshot_itens` é
bloqueado por trigger. Desde 01/12/2026 o saldo é importado **antes** de iniciar a contagem
(a **RN-54** foi revogada): `iniciar` recusa com `SEM_SNAPSHOT` se não houver saldo, e o congelamento
acontece ali. A API aceita importar em `RASCUNHO`, `AGENDADA` ou `PREPARANDO`
(`guards.podeImportarSaldo`). Importar leva a auditoria a `PREPARANDO`; reimportar gera
**nova versão** — a anterior é preservada.

**RN-06 — Congelamento de parâmetros**
No mesmo momento, todos os parâmetros efetivos (faixas de criticidade, tolerâncias, nº máximo de
contagens, regras de aprovação) são copiados para `auditorias.parametros_congelados`. Todo cálculo
posterior desta auditoria usa essa cópia, **nunca** a configuração vigente. Alterar um parâmetro
hoje não pode mudar o resultado de uma auditoria de meses atrás.

---

## Contagem

**RN-07 — Contagem cega (regra crítica)**
Enquanto `status ∈ {EM_CONTAGEM, EM_RECONTAGEM}`, nenhuma resposta de API destinada ao perfil
AUDITOR pode conter: `quantidade_snapshot`, `quantidade_teorica_ajustada`, qualquer
`quantidade_contagem_N`, `custo_unitario`, `preco_venda`, `divergencia_*`, `valor_*`.
Vale inclusive para o gestor enquanto ele estiver na tela de contagem.
Verificado por teste de integração que inspeciona o JSON serializado recursivamente.
*Decisão de 07/12/2026:* o Auditor vê **quantos SKUs** devem estar no estoque (`total_skus`), nunca a
quantidade de unidades, o custo, o preço nem os totais de valor. Isso vale para toda resposta durante
`EM_CONTAGEM`/`EM_RECONTAGEM`: detalhe e lista de auditorias (`snapshot.saldo_oculto: true`), resumo do
snapshot, itens do snapshot e linhas da importação (estes dois, `403 SALDO_OCULTO`) e o relatório. Quem decide é o
status da auditoria combinado com o perfil, em um só lugar (`saldoVisivel.js`): vê o saldo o Administrador e quem tem
`auditoria.importar` sem ser só Auditor (Gestor de Auditoria); não vê o Auditor nem quem não importa saldo (Gestor
de Loja). Quem acumula Auditor e Gestor de Auditoria vê, porque gere a auditoria.
*Revisão de 03/11/2026 (RN-49):* a cegueira vale na **tela de contagem**. Depois que a contagem é
encerrada, o AUDITOR passa a ver as **divergências** (`/divergencias`, `/divergencias/resumo`,
`/indicadores`, `/itens/:produtoId` e `/mapeamento.xlsx`, pela permissão
`auditoria.ajustar_quantidade`), porque a recontagem virou a edição da quantidade nessa tela. O
resultado completo, a timeline e as evidências continuam fora do alcance dele. Essas rotas conferem a
permissão e o acesso à auditoria, não o status: numa auditoria do modelo antigo em `EM_RECONTAGEM`, a
cegueira da recontagem depende da tela de contagem, não da API de divergências.

**RN-08 — Progresso sem vazamento**
O progresso exibido é `SKUs distintos já bipados / SKUs esperados no snapshot` — um número agregado
que não revela a quantidade esperada de nenhum produto individual. Contadores por produto mostram
**apenas o que foi contado**.

**RN-09 — Idempotência da bipagem**
Cada evento de leitura recebe um `client_uuid` (UUID v4) gerado **no dispositivo**, antes de
qualquer rede. O servidor aplica `ON CONFLICT (contagem_id, client_uuid) DO NOTHING`.
Reenviar o mesmo lote N vezes produz exatamente o mesmo resultado que enviá-lo uma vez.

**RN-10 — Resolução do código bipado**
Ordem de busca: (1) `produtos_codigos_barras.codigo_barras`; (2) `produtos.codigo_produto`.
Encontrado ⇒ soma `quantidade × fator_conversao` ao agregado.
Não encontrado ⇒ o scan é gravado com `produto_id = NULL` e `status = 'PRODUTO_NAO_ENCONTRADO'`.
**A leitura nunca é perdida.** Ela aparece numa fila de pendências que o gestor resolve
(vinculando a um produto, cadastrando o SKU no catálogo ou descartando) antes de finalizar a contagem
ou, com setores livres, antes de fechar a auditoria (RN-14). A fila aceita tratamento de `EM_CONTAGEM`
a `AGUARDANDO_APROVACAO`. Vincular depois de a contagem fechar soma a leitura ao agregado daquela
contagem, mas **não recalcula** o resultado: o item só muda no próximo recálculo (`POST /recalcular`
ou uma edição de quantidade, RN-49).

**Foto, observação ou sugestão (opcionais desde 12/11/2026).** Ao bipar um código sem cadastro, a tela de
contagem **não pede mais nada**: o bipe grave e o "não identificado" na lista avisam o auditor, a bipagem
segue e a leitura fica na fila de pendências do gestor, que vincula, cadastra o SKU ou descarta. (Entre
04/11 e 12/11/2026 a tela exigia foto, observação ou o produto sugerido antes do próximo bip.) Os
endpoints `.../scans/:clientUuid/foto` e `/nota` continuam existindo — a foto vira evidência de escopo
`SCAN`, a sugestão fica em `auditoria_leitura_notas` e só vale quando o gestor confirma — mas a tela de
contagem não os chama mais. O aviso `AUDITORIA_CODIGO_NAO_IDENTIFICADO` nasce nesses endpoints, então **não
dispara sozinho** com o bip. Variantes de código tentadas na busca:
UPC-A ⇄ EAN-13, EAN-13 ⇄ GTIN-14 e UPC-E → UPC-A — as mesmas no servidor e no aparelho.

**EAN na coluna do código (nov/2026).** O ERP pode exportar o EAN na coluna "Codigo" como GTIN-14, com um
zero na frente (`07891033053858`). Na importação de SKUs e na de saldo, um código de 14 dígitos que começa
com zero (ou de 13, se o Excel já comeu o zero) e cujo dígito verificador fecha perde o zero e vale como
**SKU e código de barras** de 13 dígitos, sem precisar de prefixo na loja. Sem dígito verificador correto,
continua sendo SKU como veio. SKU já cadastrado que não tem esse EAN **ganha o código de barras** ao ser
reimportado (situação `VINCULAR_EAN`), e o produto que entrou antes desta regra com o zero na SKU tem a SKU
corrigida nesse momento. EAN que já é de outro produto: a linha conta como "já existe", sem duplicar. Na
importação de saldo, o produto provisório não recebe o código de barras (deixaria de ser provisório); ele
é bipado pela SKU de 13 dígitos e recebe o código ao ser completado pela importação de SKUs.

**SKU code na importação de saldo (nov/2026).** Quando a coluna "Codigo" do saldo traz um EAN-13 válido, a linha
passa a ter como código a **SKU embutida nele** (SKU code) e o EAN fica como código de barras:
`7891033 | 87890 | 1` → SKU code `87890`. Vale primeiro o prefixo cadastrado na loja (`lojas.prefixos_ean`);
sem prefixo que case, o SKU code são os 5 dígitos de referência antes do verificador, sem zeros à esquerda
(`utils/codigoBarras.js`, `skuCodeDoEan`). Se o SKU code já existe no catálogo, a linha usa esse produto; se não, o
produto é associado pelo EAN ou criado conforme a política de produto desconhecido. Dois EANs do mesmo arquivo com
o mesmo SKU code geram erro de código duplicado. A bipagem não mudou: continua resolvendo pelo EAN cadastrado.

**Número que não é EAN-13 (nov/2026).** O número da coluna "Codigo" que não é EAN-13 (`10000096`, `1010`, GTIN-14 de
caixa) continua sendo a chave interna do produto, mas também é gravado como **código de barras** (tipo `GTIN`), sem SKU
code e sem aviso. Na tela Produtos a coluna "SKU" mostra só os 5 dígitos de dentro de um EAN-13 ("—" para esses
números), e o número aparece em "Códigos de barras". Código de barras informado em coluna própria e fora do padrão
(comprimento estranho, verificador errado) entra como `GTIN` com aviso; texto e número só de zeros são recusados.
Catálogo já existente: `backend/scripts/catalogo-codigo-como-codigo-de-barras.sql` grava o número como código de barras
dos produtos que ainda não têm nenhum.


**SKU embutida no EAN (prefixo por loja, out/2026).** Em muitos produtos o EAN-13 do fabricante carrega a
SKU da loja: `7891033 | 51146 | 4` = prefixo da empresa + referência do item (a SKU, com zeros à esquerda
quando menor) + dígito verificador. A loja guarda uma lista de prefixos (`lojas.prefixos_ean`); se o
código bipado tem 13 dígitos, dígito verificador correto e começa com um deles, a SKU (os dígitos entre o
prefixo e o verificador, sem zeros à esquerda) entra como **última variante** da busca — um EAN cadastrado
ou uma SKU igual ao código lido sempre vencem. O prefixo é a **trava**: sem ele, os dígitos de qualquer EAN
seriam tratados como SKU e, como a maior parte dos números de 5 dígitos é SKU de verdade, a leitura cairia
no produto errado sem aviso. Sem prefixo cadastrado, nada muda. O prefixo viaja com o catálogo offline
(e muda o ETag dele); servidor e aparelho aplicam a mesma regra.
**Desde o catálogo único (16/11/2026)** o prefixo só **resolve o bip**: a tela e a rota
`PUT /lojas/:id/prefixos-ean` saíram, e o sistema **não gera mais EAN a partir do prefixo** (o catálogo
não pertence a uma loja). Os prefixos já gravados continuam valendo na leitura; para mudar um, é por
banco. O EAN do produto vem da planilha de SKUs (com a regra do GTIN-14 acima) ou é cadastrado no
produto.

**Catálogo offline (16/11/2026).** O aparelho baixa só as SKUs do **saldo (snapshot) da auditoria** em
andamento — o catálogo da rede é grande, e o que a loja tem em estoque é o que importa em campo. Uma SKU
fora do saldo continua sendo resolvida pelo servidor quando há internet; sem internet, cai como "não
identificado" e vai para a fila de pendências. A busca digitada (`/contagem/catalogo/buscar`) procura no
catálogo inteiro.

**RN-11 — Produto inesperado**
Produto bipado que não existe no snapshot é contado normalmente e marcado
`esperado_nesta_contagem = false`. No resultado, recebe `classificacao = 'INESPERADO'`
(`quantidade_snapshot = 0`, divergência positiva). Não é erro: é achado de auditoria.

**RN-12 — Contagem por área**
Quando `usa_areas = true`, a quantidade contada de um produto é a **soma** de todas as áreas.
O mesmo produto pode ser contado em várias áreas por auditores diferentes. Quando
`usa_areas = false`, tudo cai na área `GERAL`.
Em auditoria com setores atribuídos, vale a RN-46.

**RN-13 — Estorno de leitura**
Correção nunca apaga. Gera um novo scan com `quantidade` negativa, `tipo_entrada = 'AJUSTE'` e
`estorna_scan_id` preenchido. O agregado é decrementado. Quantidade agregada nunca fica negativa
(`CHECK quantidade >= 0`); tentativa de estornar além do contado retorna erro.

**RN-14 — Finalização da contagem**
Bloqueada se: existir scan não sincronizado reportado pelo cliente; existir leitura com
`PRODUTO_NAO_ENCONTRADO` não tratada, se `contagem.bloquear_finalizacao_com_pendencias` estiver ligado
(valor vigente, não o congelado); alguma área não estar `CONCLUIDA` com `usa_areas = true` (a área
padrão não conta em auditoria com setores atribuídos).
Executa em transação única: fecha a contagem → consolida os agregados → recalcula
`auditoria_itens_resultado`.

Com `setores_livres = true`, quem tem `auditoria.finalizar_contagem` encerra **quando quiser**: código não
reconhecido não bloqueia (o parâmetro `contagem.bloquear_finalizacao_com_pendencias` não vale para elas), e
setor aberto fecha como está, após confirmação. A quantidade de leituras nessa situação fica na trilha, e
elas seguem na fila de pendências, a tratar antes de fechar a auditoria (RN-30). Só continua bloqueando a
leitura que ainda não subiu do aparelho de quem encerra (`SYNC_PENDENTE`), porque seria perdida, e a leitura recusada pelo aparelho que espera decisão do gestor (`LEITURAS_RECUSADAS`, RN-70).

**RN-46 — Setores atribuídos**
Vale só para auditorias com `auditorias.setores_atribuidos = true`, isto é, criadas pelo cadastro
com setores; as anteriores terminam no modelo antigo (RN-12, área `GERAL` contável, setores em
sequência). **Os itens 2, 3 e 4 abaixo foram revogados pela RN-47 nas auditorias com
`setores_livres = true`, que são todas as criadas a partir de 03/11/2026** — leia as duas juntas.
Nessas auditorias:
1. **Não existe "loja inteira".** Só os setores são contáveis; o total da loja é a soma dos setores.
   A área padrão "Loja (geral)" fica oculta e não recebe leitura (`SETOR_OBRIGATORIO`); ela só
   guarda o zero da contagem nº 1 usado pelo consenso da RN-18.
2. **O Gestor define os auditores de cada setor no cadastro** (`POST /auditorias` com
   `setores: [{ nome, auditores }]`). Vários auditores por setor e vários setores por auditor, em
   qualquer ordem — não há sequência obrigatória. A auditoria só inicia com auditor em todos os
   setores. Quem conta algum setor entra na equipe como AUDITOR (mesmas validações da RN-36).
3. **Cada auditor só acessa os seus setores**: bipar ou iniciar num setor que não é dele devolve
   `403 SETOR_NAO_ATRIBUIDO`; o Auditor só recebe os seus setores na API, com a própria parte.
4. **Divisão fixa depois do início**: mudar a lista de auditores devolve `422 SETORES_FIXOS`. O
   Gestor pode **trocar o auditor** de um setor com motivo de ao menos 10 caracteres (também CHECK
   no banco); a parte de quem sai é desativada e fica de prova, o que ele já contou continua
   valendo, e quem já terminou a parte não pode ser trocado.
5. **Fechamento**: cada auditor termina a SUA parte; o setor só fecha quando todos os auditores
   dele terminam, e setor terminado nunca reabre (a exceção é a recontagem, item 7).
6. **Finalizar com setor aberto**: o Gestor pode finalizar a contagem com setor ainda aberto,
   depois de confirmar (`fechar_setores_abertos`); os abertos fecham como estão e o fato é
   registrado na trilha.
7. **Recontagem roteada por setor**: cada SKU volta para o(s) auditor(es) do(s) setor(es) onde foi
   bipada (em vários setores, para todos). A SKU que nunca foi bipada vai a todos os setores ou
   aos que o Gestor escolher (`destinos`). Só os setores que receberam itens reabrem. A cegueira
   da RN-07 vale: o auditor vê o produto e o setor, nunca saldo nem o que contou antes.
8. **Pausa**: a pausa **pessoal** (`minha-pausa`) é do próprio auditor, gravada no servidor e
   descontada do tempo dele em "Meu Desempenho"; não trava os colegas. A pausa **geral** é só do
   Gestor (`auditoria.pausar` saiu do perfil AUDITOR — vale no banco após `npm run seed`):
   bloqueia a bipagem de todos, e a fila de leituras fica guardada nos aparelhos até a retomada.
9. **Tarefas do Gestor**: a fila de prioridades (Central/Alertas) passa a trazer a etapa que
   espera decisão dele — `DECIDIR_RECONTAGEM` (contagem finalizada), `JUSTIFICATIVAS_AGUARDANDO`
   e `APROVACAO_PENDENTE` — cada uma com o botão que leva direto à tela onde se resolve.
   *Alterado em 18/11/2026 (RN-57):* `JUSTIFICATIVAS_AGUARDANDO` e `APROVACAO_PENDENTE` viraram uma
   só, `FINALIZAR_AUDITORIA` ("Finalizar auditoria", para auditoria em `EM_ANALISE`), e
   `DECIDIR_RECONTAGEM` passou a dizer "recontar ou finalizar".

---

## Cálculo e classificação

**RN-47 — Setores livres (o auditor cria o setor na contagem)**
Vale para auditorias com `auditorias.setores_livres = true` — todas as criadas a partir de
03/11/2026 com o campo `setores` no `POST /auditorias`, mesmo vazio, como a tela de cadastro sempre
manda. Pela API, sem esse campo, a auditoria nasce no modelo antigo. É um AFROUXAMENTO da RN-46, não um modelo novo: `setores_atribuidos` continua ligado e
tudo o mais daquela regra (partes, fechamento, troca de auditor, roteamento da recontagem) segue
valendo sem alteração. Motivo: a equipe de inventário relatou que definir todos os setores — e quem
conta cada um — no cadastro dava trabalho e segurava o início da auditoria.

1. **O cadastro não exige setor nem equipe por setor.** O Gestor pode criar a auditoria com os
   setores que já conhece, com ou sem auditores, ou com nenhum setor. Revoga o item 2 da RN-46.
2. **O Auditor cria o setor durante a contagem** (`POST /auditorias/:id/setores`, permissão
   `auditoria.contar`, só em `EM_CONTAGEM`/`EM_RECONTAGEM`). O código é gerado (S01, S02…); o nome
   vem da lista de setores que aquela LOJA já usou em auditorias anteriores, ou é digitado. Nome
   repetido na mesma auditoria é recusado com `409 SETOR_DUPLICADO`, comparando sem acento e sem
   caixa — "Perfumaria", "perfumaria" e "Perfumária" são o mesmo setor.
3. **O setor é aberto DENTRO DA EQUIPE**: qualquer auditor *desta auditoria* bipa em qualquer
   setor dela, sem atribuição prévia. Revoga o item 3 da RN-46 quanto à atribuição por setor, mas
   **não** quanto a quem pode contar: contar exige ser participante ativo com papel `AUDITOR` (ou
   `GESTOR`, com a exceção de entrada da RN-48), e quem só alcança a loja pelo escopo (`garantirAcesso`) recebe `403`. No modelo atribuído essa
   trava vinha de graça da exigência de atribuição; aberto o setor, ela passou a ser explícita —
   sem ela, qualquer auditor da rede bipava em auditoria alheia e passava a constar como quem
   contou o setor, poluindo o ranking de desempenho, que é montado a partir dessas linhas. É
   também o que preserva as validações de entrada na equipe (usuário ativo, RN-36 autoauditoria,
   papel do Gestor de Loja): entrar na equipe continua sendo o único caminho para contar.
   Continua valendo o `SETOR_OBRIGATORIO`: bipar sem escolher setor é recusado.
4. **A "parte" nasce no primeiro contato**, não no planejamento: a primeira leitura (ou o
   "Começar", ou o "Terminei") cria a linha em `auditoria_area_auditores`. Ela continua sendo o
   registro de QUEM contou o setor e a base do fechamento — o setor só fecha quando todas as partes
   ativas fecham (item 5 da RN-46, intacto).
5. **Iniciar a auditoria não exige auditor em cada setor** (some o `SETOR_SEM_AUDITOR`), e a
   auditoria aparece em "Minhas auditorias" para todo AUDITOR da equipe, mesmo antes de ele ter
   qualquer parte. Revoga o item 4 da RN-46 quanto ao início.
6. **A troca de auditor vira registro, não tranca**: ela desativa a parte de quem sai, com motivo,
   e a linha fica de prova na trilha — mas quem saiu consegue voltar a bipar naquele setor (a parte
   renasce). É consequência direta de o setor ser aberto: barrar só aquele setor seria incoerente,
   já que a pessoa continua livre em todos os outros. **O controle efetivo para afastar alguém da
   auditoria é removê-lo da EQUIPE** (`DELETE /auditorias/:id/participantes/:id`), que desativa o
   vínculo e, pelo item 3, passa a barrar qualquer leitura dela.
7. **Só online.** A fila offline guarda o `area_id` do SERVIDOR em cada leitura; um setor criado sem
   rede teria id local, o lote seria recusado com 404 e o motor de sincronização — que trata 4xx
   como definitivo — pararia a fila do aparelho. O app bloqueia o caminho e explica, em vez de
   falhar no envio.
8. **Onde o SKU foi bipado** passa a ser exibido para quem analisa: na lista de divergências (coluna
   e, no detalhe, o setor de cada leitura), no encerramento (agregado "onde estão as divergências")
   e na lista de não conformidades. Sai da MESMA fonte que roteia a recontagem
   (`auditoriaRepo.setoresPorProduto`), para a tela nunca mandar procurar num setor para onde a
   recontagem não foi.

**RN-15 — Estoque teórico ajustado**
```
quantidade_teorica_ajustada = quantidade_snapshot
                            + Σ(movimentações ENTRADA consideradas)
                            − Σ(movimentações SAIDA  consideradas)
```
Sem movimentações registradas, ou com `divergencia.considerar_movimentacoes = false`,
`teorica_ajustada = snapshot`. Os três valores são gravados
separadamente e o relatório final mostra os três — nunca só o resultado.

**RN-16 — Divergência**
```
divergencia_quantidade = quantidade_final − quantidade_teorica_ajustada
```
`< 0` ⇒ **FALTA** · `> 0` ⇒ **SOBRA** · `= 0` ⇒ **CONFORME**
Casos particulares:
- `teorica > 0` e `final = 0` ⇒ **NAO_LOCALIZADO**
- `teorica = 0` e `final > 0` ⇒ **INESPERADO**

Tolerância opcional (`divergencia.tolerancia_quantidade` e `divergencia.tolerancia_percentual`,
padrão `0`, alternativas: basta uma acomodar a diferença): divergência dentro da
tolerância é classificada `CONFORME`, mesmo nos casos particulares acima, mas o valor real da
diferença **continua gravado**.

**RN-17 — Geração da recontagem**
*Não vale nas auditorias com `setores_livres`, onde a recontagem é a edição da quantidade (RN-49).*
Após a contagem 1, entram na contagem 2 todos os itens com classificação ≠ `CONFORME`, incluindo
`NAO_LOCALIZADO` e `INESPERADO`. A contagem 2 é `PARCIAL` e também **cega** — o auditor não vê
nem a quantidade do sistema nem o que ele mesmo contou antes.

**RN-18 — Resultado da recontagem**

| Situação | Resultado |
|---|---|
| `contagem_2 = teórica_ajustada` | `CONFORME_APOS_RECONTAGEM` — conta como conforme na acuracidade |
| `contagem_2 = contagem_1` (e ≠ teórica) | **DIVERGÊNCIA CONFIRMADA** — vale como final |
| `contagem_2 ≠ contagem_1` e `≠ teórica` | **SEM CONSENSO** — dispara 3ª contagem (RN-19) |

**RN-19 — Terceira contagem**
Depois da 2ª contagem, o item volta para a próxima quando:
- resultado da 2ª foi `SEM_CONSENSO`; **ou**
- o item segue divergente e o valor da divergência, na base configurada, cai numa faixa de criticidade
  congelada com `exige_terceira_contagem = true`; **ou**
- o item segue divergente e o produto tem `marcado_critico = true`; **ou**
- o gestor o incluiu na lista de `POST /recontagem`.

Atingido `contagem.maximo_contagens`, nenhum item é marcado para recontagem. O parâmetro
`contagem.terceira_obrigatoria_sem_consenso` não é lido pelo código: o primeiro caso vale sempre.

**RN-20 — Valor final com 3 contagens**
```
duas contagens iguais entre as três  → esse valor prevalece   (consenso = MAIORIA)
as três diferentes                   → prevalece a 3ª contagem (consenso = SEM_CONSENSO)
                                       + requer_validacao_manual = true
```
Item com `requer_validacao_manual` bloqueia o encerramento até um gestor confirmar explicitamente
(`POST /itens/:produtoId/validar`, `auditoria.analisar`). Um recálculo posterior volta a marcar o item,
porque a confirmação não fica gravada fora dessa coluna. Com `contagem.maximo_contagens` menor que 3, o
item sem consenso em duas contagens não recebe a marca e não bloqueia o encerramento.

**RN-21 — Valores financeiros**
Custo e preço vêm **sempre do snapshot congelado**, nunca do cadastro atual do produto.
```
valor_divergencia_custo = divergencia_quantidade × custo_unitario   (com sinal)
valor_divergencia_venda = divergencia_quantidade × preco_venda      (com sinal)

valor_falta_custo = Σ |valor_divergencia_custo| onde divergencia < 0
valor_sobra_custo = Σ  valor_divergencia_custo  onde divergencia > 0
```
Produto fora do snapshot (item `INESPERADO`) usa custo e preço do último snapshot congelado que contém
o produto; se não houver, usa zero. O custo do cadastro não entra na conta. Nos dois casos a coluna
`custo_estimado` do resultado fica `true`.

**RN-22 — Criticidade**
Determinada pela faixa em que `|valor_divergencia|` cai, na base configurada (`CUSTO` por padrão),
usando as faixas **congeladas** na auditoria. Item conforme não recebe criticidade.

**RN-48 — Setor como coluna e linha, e a bipagem (04/11/2026)**
Complementa a RN-47, nas auditorias com `setores_livres`:
1. **O setor é a coluna.** O nome do setor é o número da coluna; a **linha** é opcional
   (`auditoria_areas.linha`). Os dois saem no mapeamento (RN-49). Coluna+linha repetidas, sem acento
   e sem caixa: `409 SETOR_DUPLICADO`. As colunas já usadas na loja aparecem como sugestão.
2. **Criar, editar e remover setor** vale para auditor e gestor (`auditoria.setor_gerir`) até a
   auditoria sair da análise (`RASCUNHO` … `EM_ANALISE`). Apagar setor com leitura é permitido e leva
   as leituras junto (RN-64; antes dava `422 SETOR_COM_LEITURAS`). Quem não tem `auditoria.editar`
   precisa ser da equipe.
3. **O gestor também bipa.** O botão **Contar** fica sempre à vista no detalhe da auditoria e leva à
   mesma lista de setores dos auditores. A trava da RN-47 aceita o participante AUDITOR ou GESTOR, e
   quem tem `auditoria.finalizar_contagem` e alcança a loja sem estar na equipe entra nela como GESTOR
   ao começar a contar (registrado na trilha). A leitura dele sai marcada como "Gestor".
4. **Quem bipou e onde.** A leitura mostra o setor (coluna/linha) e quem bipou. Com `?area_id=`, o
   painel da contagem traz as últimas leituras do setor, de todos. O painel traz também `meu_total`:
   unidades e SKUs que a própria pessoa bipou (líquidos de estorno), no setor e no total — nunca
   saldo (RN-07).
5. **Só código de barras.** Leitura cujo conteúdo não é código de produto (QR code: URL, JSON, texto
   com espaço, `:` ou `/`) é **ignorada em silêncio** — não grava, não vira pendência e o aparelho a
   tira da fila (`ignorados` na resposta 207). Regra: `^[0-9A-Za-z][0-9A-Za-z._-]{0,39}$`.
6. **Apagar histórico.** `POST /contagem/estornar-lote` estorna de uma vez as leituras de um setor
   (RN-13: cada leitura recebe o seu lançamento negativo, nada é apagado da prova). O auditor apaga
   só as suas; as de todos (`todos: true`) ou de outra pessoa exigem
   `auditoria.finalizar_contagem`.
7. **Revisar setor terminado.** Enquanto a contagem está aberta, "Revisar" (`.../iniciar`) reabre um
   setor terminado para quem pediu; ele fecha de novo quando as partes abertas terminarem. Quem
   terminou a própria parte e volta a bipar num setor ainda aberto reabre a parte dele.
8. **Horários reais.** O horário previsto saiu do cadastro. Os horários de início e término são
   gravados sozinhos: os marcos da auditoria e, por setor e por pessoa, `iniciada_em` (primeiro bip
   ou "Começar", não muda ao reabrir) e `concluida_em`.

**RN-49 — Recontagem por edição e mapeamento (03/11/2026)**
Nas auditorias com `setores_livres`:
1. **Sem nova rodada de bipagem.** Encerrar a contagem não abre recontagem, e `POST /recontagem`
   devolve `422 RECONTAGEM_POR_EDICAO`.
2. **Editar a quantidade.** Na tela de divergências (SKU, setores, saldo, lido, divergência), o menu
   de três pontos de cada linha edita a quantidade do SKU:
   `PUT /auditorias/:id/itens/:produtoId/quantidade` `{ quantidade, motivo? }`. Podem auditor da
   equipe (`auditoria.ajustar_quantidade`) e gestor (`auditoria.analisar`), de `CONTAGEM_FINALIZADA`
   até `EM_ANALISE`, o que inclui a volta a `EM_ANALISE` por reprovação ou reabertura; fora disso,
   `422 FORA_DA_JANELA_DE_AJUSTE`. Em auditoria sem setores livres: `422 AJUSTE_SO_SETORES_LIVRES`.
3. **As leituras não mudam.** Cada edição é uma linha nova em `auditoria_ajustes_quantidade` (quem,
   quando, de quanto para quanto, motivo); vale a mais recente. A auditoria é recalculada na hora: a
   quantidade editada vira a `quantidade_final` do item (sobre o consenso das contagens, RN-18/RN-20),
   resolve o impasse de validação manual e tira o item da fila de recontagem. O item editado continua
   na lista de divergências mesmo que fique conforme, e o detalhe mostra o histórico das edições.
   O recálculo atualiza classificação, criticidade e `exige_justificativa`, mas **não revisa a tratativa**:
   justificativa já aprovada continua valendo para o item, mesmo que a divergência tenha mudado, e
   `status_tratativa` não é alterado. *Desde 18/11/2026 (RN-57) não há tratativa nova: `exige_justificativa`
   sai sempre `false`.*
4. **Mapeamento (reformulado em 06/11/2026; liberado antes da finalização em 16/11/2026).** Do fim da
   contagem (`CONTAGEM_FINALIZADA`) até `FINALIZADA`, o mapeamento sai **parcial**: serve de mapa de onde
   estão as divergências para a equipe ir atrás delas na recontagem, e a tela o relê a cada 15 s, então
   acompanha cada edição de quantidade ou nova leitura. A resposta traz `auditoria.status` e
   `auditoria.parcial`; a planilha de uma auditoria em andamento sai marcada "PARCIAL" e com o sufixo
   `-parcial` no nome. Durante a contagem não sai (ainda não há resultado): `422 MAPEAMENTO_SEM_APURACAO`.
   `GET /auditorias/:id/mapeamento` devolve, por SKU auditado — inclusive o que ninguém bipou e o que
   foi bipado fora do saldo —, o **saldo importado** (o do snapshot), o **total bipado**, a
   **divergência** e, por pessoa e setor, a quantidade bipada. `GET /auditorias/:id/mapeamento.xlsx`
   entrega a planilha de gerenciamento (botão **Exportar** da tela `/auditorias/:id/mapeamento`):
   no topo, o **total da auditoria** (saldo importado, total bipado, faltas e sobras, estas duas
   separadas); depois, um bloco por SKU → auditor → setor, em linhas agrupáveis no Excel.
   - A **divergência é a do resultado apurado** (`quantidade_final − quantidade_teorica_ajustada`), a
     mesma da tela de divergências; nada é recalculado. Quando ela difere de "bipado − saldo
     importado" (movimentação do saldo ou edição da quantidade, item 2), a coluna **Observação** diz
     por quê, para a planilha nunca discordar da tela.
   - O bipado soma as leituras líquidas de estorno: o estorno desconta de quem bipou a original, e
     quem teve tudo estornado num setor não aparece nele. Horário e marca de gestor não saem.
   - É lido na hora, sem arquivo guardado — depois de finalizada, leituras e setores são imutáveis
     (RN-32); antes disso os números ainda mudam. Durante a contagem: `422 MAPEAMENTO_SEM_APURACAO`.
   - Mesma permissão das divergências, o que inclui o AUDITOR da equipe (`auditoria.ajustar_quantidade`):
     ele vê saldo e divergência no mapeamento a partir do fim da contagem (parcial até finalizar).
   - A planilha de 4 colunas (sku, auditor, coluna, linha) deixou de existir: este formato a substitui
     no mesmo endereço `.xlsx`.

---

## Indicadores

**RN-23 — Conformidade (acuracidade) por UNIDADES (alterada em 01/12/2026)**
```
acuracidade = Σ menor(contado, saldo) / Σ maior(contado, saldo) × 100      (somado sobre todos os SKUs)
```
Antes (até 30/11/2026) a acuracidade contava SKUs (cada produto = 1, conforme ou não). Agora **pesa pela quantidade**: um SKU com 70 de saldo
e 10 bipadas entra com 10 unidades certas de 70 envolvidas, e derruba a conformidade muito mais que um SKU com 1 unidade de diferença.
Falta e sobra se tratam igual (as duas afastam o contado do saldo). O **inesperado** entra na base pelo que foi encontrado, o que
continua impedindo a métrica de ser inflada. Sem unidade nenhuma de nenhum lado (tudo 0 contra 0) a auditoria é 100%; sem itens, não há
acuracidade (`null`).
O nome da coluna segue `acuracidade_sku` (todo o sistema a lê); `unidades_corretas` (Σ menor) e `unidades_base` (Σ maior) guardam a
conta, e a **base é o peso** das médias entre auditorias (antes, o total de SKUs). A contagem de **SKUs divergentes continua**
existindo como informação. Todas as telas e mensagens que falam em "conformidade" ou "acuracidade" (Central, dashboard,
ranking de lojas, histórico da loja por ano/categoria e suas exportações, e-mail e notificações de auditoria finalizada)
usam esta definição; o índice de divergência por SKU (`indice_divergencia`) só aparece como contagem, nos alertas
de limite (RN de divergência crítica). As auditorias já finalizadas foram recalculadas pela migração 066 a partir dos itens congelados.

**RN-24 — Acuracidade financeira**
```
acuracidade_financeira = ( 1 − Σ|valor_divergencia| / valor_total_auditado ) × 100
```
`valor_total_auditado` = valor teórico ajustado a custo + valor dos itens inesperados a custo.
Calculada em duas bases (custo e venda). Resultado negativo é truncado em 0% e sinalizado
(indica divergência maior que o próprio estoque — anomalia grave que merece destaque, não
um número maquiado).

**RN-25 — Divergência líquida vs absoluta**
```
liquida  = Σ valor_divergencia            (faltas e sobras se cancelam)
absoluta = Σ |valor_divergencia|          (faltas e sobras se somam)
```
Os dois **sempre** aparecem juntos em qualquer tela ou relatório. Nunca exibir a líquida sozinha:
R$ 1.000 de falta + R$ 1.000 de sobra é uma auditoria ruim, não uma auditoria perfeita.

**RN-26 — Reincidência**
Produto é reincidente quando apresentou divergência confirmada em ≥ N auditorias finalizadas
da mesma loja nos últimos M meses (`reincidencia.min_ocorrencias` = 2,
`reincidencia.janela_meses` = 12, ambos configuráveis).

---

## Tratativa e encerramento

**RN-27 — Obrigatoriedade de justificativa**
> **Revogada em 18/11/2026 (RN-57)**: nenhum item exige mais justificativa (`exige_justificativa` é
> sempre `false`) e não há como registrar uma. O texto abaixo vale só para ler auditorias antigas.

Um item exige justificativa quando sua faixa de criticidade tem `exige_justificativa = true`.
`exige_justificativa` é gravado na linha do resultado no momento do cálculo, com as faixas congeladas
— mudar o parâmetro depois não altera o que já foi exigido.

**O que marca a pendência é `exige_justificativa` sem justificativa `APROVADA`, não `status_tratativa`.**
Nenhum código grava `status_tratativa = 'PENDENTE'`, embora o valor exista no CHECK e nos filtros: o item
fica `NAO_APLICAVEL` até a primeira justificativa, exigida ou não. Registrar leva a `JUSTIFICADA`; avaliar,
a `APROVADA` ou `REPROVADA`; reenviar depois de reprovada volta a `JUSTIFICADA`. Consequência: consultas da
Central que procuram tratativa aberta ou excluem `NAO_APLICAVEL` não contam o item exigido e ainda sem
justificativa. A justificativa pode ser registrada de `CONTAGEM_FINALIZADA` a `AGUARDANDO_APROVACAO`.

**RN-28 — Evidência e observação (opcionais desde 12/11/2026)**
> **Revogada em 18/11/2026 (RN-57)**: não se anexa mais evidência (rotas de envio e exclusão
> removidas; `exige_evidencia` sempre `false`). As evidências antigas continuam disponíveis para
> leitura e download.

A justificativa exige só o **motivo**. `exige_evidencia` (faixa de criticidade e motivo) e
`exige_observacao` (motivo) continuam gravados, mas o servidor não os impõe mais (antes recusava com
`EVIDENCIA_OBRIGATORIA` e `OBSERVACAO_OBRIGATORIA`). A loja ainda pode anexar e escrever. Tipos aceitos: JPEG, PNG, WEBP, PDF. Limite padrão 10 MB/arquivo,
5 arquivos por item (configurável). Todo anexo tem SHA-256 gravado. A quantidade coberta é opcional;
informada, precisa ser maior que zero e no máximo a divergência apurada
(`QUANTIDADE_ACIMA_DA_DIVERGENCIA`).

**RN-29 — Edição de justificativa**
> **Revogada em 18/11/2026 (RN-57)**: não há mais registro, edição nem avaliação de justificativa.
> As justificativas antigas ficam como estão, só para leitura.

Justificativa `PENDENTE` pode ser editada pelo autor. `APROVADA` ou `REPROVADA` não pode ser alterada
por nenhum caminho: reabrir a auditoria não muda o status da justificativa, embora a mensagem de erro
sugira isso. O que existe é registrar uma justificativa nova no item, que fica ao lado da anterior;
enquanto houver uma `APROVADA`, o item não volta a contar como pendente, mesmo com a nova ainda sem
avaliação. Toda edição grava `valores_anteriores`/`valores_novos` em `audit_logs`. Quem registrou não
pode avaliar a própria justificativa, e a reprovação exige parecer de ao menos 5 caracteres.

**RN-30 — Critério de encerramento (seção 57)**
> **Alterada em 18/11/2026 (RN-57)**: os itens 5 e 6 saíram (as pendências `JUSTIFICATIVAS_PENDENTES`
> e `APROVACOES_PENDENTES` não existem mais). O checklist confere só os itens 1 a 4, e a auditoria é
> finalizada por `POST /:id/finalizar`. "Antes da aprovação" e "Devolver ou reprovar" ficam só como
> histórico.

Uma auditoria só transiciona para `FINALIZADA` quando **todas** forem verdadeiras:
1. Contagem 1 finalizada (só pela máquina de estados: o critério não a testa à parte);
2. Nenhuma contagem `ABERTA` ou `PAUSADA`. Item com `exige_recontagem` para o qual nenhuma recontagem foi
   aberta não bloqueia;
3. Nenhum item com `requer_validacao_manual` pendente;
4. Nenhuma leitura `PRODUTO_NAO_ENCONTRADO` sem tratativa;
5. 100% dos itens com `exige_justificativa` possuem justificativa `APROVADA`;
6. Todas as etapas de aprovação configuradas registradas com decisão `APROVADA`.

Falhando qualquer uma, a API retorna `422` com a **lista completa** de pendências, não apenas a
primeira — o gestor precisa saber tudo que falta de uma vez.

**Antes da aprovação.** Encaminhar para aprovação (`POST /encaminhar-aprovacao`) já exige o item 5: justificativa
**aprovada**, não apenas preenchida (`422 JUSTIFICATIVAS_PENDENTES`). A aprovação da última etapa dispara
o encerramento na mesma requisição.

**Devolver ou reprovar** zera `auditoria_aprovacoes` (a decisão fica na trilha e no histórico de status),
com motivo de devolução obrigatório. **Justificativas já aprovadas não são desfeitas**: continuam
contando no item 5, e a auditoria devolvida pode ser reencaminhada sem nenhuma alteração.

**RN-31 — Atomicidade do encerramento**
Encerramento roda em transação única: valida pendências → materializa `auditoria_indicadores` →
grava status e histórico, e a partir daí o trigger congela o resultado.
Falha em qualquer etapa ⇒ `ROLLBACK` integral. Nunca existe auditoria meio finalizada.
A reincidência fica fora da transação: depois do `COMMIT`, a view `mv_divergencias_confirmadas` é
atualizada e o cache de dashboards invalidado; uma falha aí só vai para o log, sem desfazer o encerramento.

**RN-32 — Imutabilidade pós-encerramento**
> **Alterada em 18/11/2026 (RN-57)**: a regra continua; só que justificativas e evidências não são mais
> criadas, então o bloqueio delas protege apenas o que veio de auditorias antigas.

Com `status = 'FINALIZADA'`, são bloqueados por trigger: itens de resultado, justificativas (qualquer
status), evidências e indicadores. Snapshot congelado e scans têm trigger próprio, que vale desde o
congelamento e desde a gravação, e contagem que não está `ABERTA` não recebe leitura.
**Atualizado em 08/12/2026 (migration 069)**, também por trigger: `auditorias` em `FINALIZADA` não muda
(só `updated_at`/`updated_by`) e só sai por `EM_ANALISE` com a linha de `auditoria_reaberturas` gravada
na mesma transação; o cabeçalho do snapshot congelado (hash e totais) e os itens de versão substituída
por uma mais nova não mudam; `auditoria_ajustes_quantidade` é só-anexar (`DELETE` só pela exclusão do
setor em fase aberta, RN-64, ou pela exclusão geral, RN-68); `auditoria_movimentacoes` só altera
`considerada`, e não em `FINALIZADA`; `auditoria_contagem_itens` não muda em `FINALIZADA`; e a porta
`sl.apagando_setor` não apaga leitura de auditoria `FINALIZADA` (exige também a porta da exclusão
geral). `auditoria_contagens` segue sem trigger (proteção do service).
Única saída: **reabertura** (RN-33).

**RN-33 — Reabertura**
> **Alterada em 18/11/2026 (RN-57)**: a reabertura continua igual (volta a `EM_ANALISE`), e de lá a
> auditoria é finalizada de novo pelo botão "Finalizar auditoria". Etapas de aprovação e
> justificativas não fazem mais parte do fluxo.

Exige permissão específica `auditoria.reabrir` (não incluída no perfil Gestor de Auditoria por
padrão), motivo com ≥20 caracteres, e grava em `auditoria_reaberturas` uma **cópia integral em
JSONB** dos indicadores e itens antes da reabertura. Status volta para `EM_ANALISE`. As aprovações de
etapa são zeradas; as justificativas aprovadas permanecem como estavam (RN-29).
Auditoria reaberta é sinalizada visualmente em todo relatório e dashboard.

**RN-34 — Cancelamento**
> **Alterada em 18/11/2026 (RN-57)**: na prática o último status cancelável é `EM_ANALISE`;
> `AGUARDANDO_JUSTIFICATIVA` e `AGUARDANDO_APROVACAO` só existem em dado antigo.

Possível de `RASCUNHO` até `AGUARDANDO_APROVACAO`, ou seja, em qualquer status antes de `FINALIZADA`,
com motivo obrigatório (≥20 caracteres, também garantido por CHECK no
banco). Dados contados são preservados (nunca
apagados) e a auditoria fica visível no histórico com status `CANCELADA`, fora dos indicadores de
resultado; a Central só a conta como cancelada. O cancelamento não fecha a contagem que estiver ativa:
ela mantém o status `ABERTA` ou `PAUSADA`.

---

## Acesso

**RN-35 — Escopo de visibilidade**
| Perfil | Enxerga |
|---|---|
| ADMIN | tudo |
| DIRETORIA | tudo, somente leitura |
| GESTOR_AUDITORIA | auditorias das lojas/regionais em seu escopo |
| AUDITOR | auditorias em que é participante e as das lojas do seu escopo; só a equipe conta (RN-47, com setores livres). Telas de contagem e, desde 03/11/2026, de divergências (RN-07) |
| GESTOR_LOJA | auditorias da(s) sua(s) loja(s), em qualquer status; o servidor não recorta por status, e as divergências só existem depois de `CONTAGEM_FINALIZADA` porque só então há resultado |
| GESTOR_REGIONAL | auditorias e lojas da **sua regional** (vínculo sempre REGIONAL); acompanha, sem criar auditoria nem alterar cadastros (até 18/11/2026 também aprovava e avaliava justificativas; RN-57) |

O filtro é aplicado no servidor, nunca no frontend: nas listas, no repositório (cláusula `WHERE`
derivada do token); no acesso a uma auditoria, em `auditoriaService.garantirAcesso`, que aceita o escopo
ou a participação.

No detalhe da auditoria (`/auditorias/:id`), quem tem **só** o perfil AUDITOR (nenhum perfil de
gestão ou administração junto) não vê os cartões de snapshot, contagem, checklist de encerramento e
informações gerais (out/2026) — são visão de gestão. Continua vendo o guia de próximos passos e as
áreas/setores, que levam à contagem. É um recorte de interface; o que protege saldo e divergência
continua sendo a RN-07 no servidor.

**RN-36 — Auditor não audita a própria loja**
Um usuário com vínculo `GESTOR_LOJA` da loja X não pode ser adicionado como `AUDITOR` de uma
auditoria da loja X. Validação no momento de montar a equipe. Configurável
(`auditoria.impedir_autoauditoria`, padrão `true`), porque é um controle interno básico.
Vale também para a equipe informada já no cadastro (`POST /auditorias` com `auditores[]`): cada
auditor é validado antes da transação, e um recusado impede a auditoria de nascer.

Complemento: quem tem o perfil `GESTOR_LOJA` (de qualquer loja) só pode ser adicionado à equipe com
o papel `RESPONSAVEL_LOJA` — qualquer outro papel é recusado (`PAPEL_INVALIDO_GESTOR_LOJA`, 422),
porque o perfil não tem `auditoria.contar`. A tela já seleciona e trava o papel ao escolher esse usuário.

**RN-37 — Histórico e performance: perfil × escopo**
Detalha a RN-35 para as telas de histórico de lojas e de performance de auditores.

| Perfil | Histórico de lojas | Performance de auditores |
|---|---|---|
| ADMIN | todas as lojas, histórico completo | de todos; navega Gestor de Auditoria → Equipe → Auditor, além do ranking consolidado da rede inteira |
| DIRETORIA | todas as lojas; comparação entre regiões/lojas; tendências | navega Gestor de Auditoria → Equipe → Auditor (nunca a lista plana de todos os auditores de uma vez); só leitura, sem meta/feedback |
| GESTOR_AUDITORIA | todas as lojas do seu escopo; comparação e evolução | da **sua equipe**: os auditores que ele escalou, isto é, das auditorias em que ele é o GESTOR (lista plana com ranking), incl. atrasos, revisões e necessidade de treinamento; define metas e registra feedback |
| AUDITOR | apenas lojas do seu escopo (contexto antes de auditar) | somente a própria; sem ranking de auditores |
| GESTOR_LOJA | apenas a(s) sua(s) loja(s): evolução da conformidade, histórico, categorias que melhoraram/pioraram, não conformidades | da própria equipe (auditores que atuaram nas lojas do seu escopo), mesma lista/ranking do Gestor de Auditoria; não define meta nem registra feedback |

O acesso nunca é decidido só pelo perfil: é o par perfil × escopo (`usuarios_perfis.escopo_tipo` +
`escopo_id`) que define o conjunto de lojas visível. Dois auditores com o mesmo perfil podem
responder por conjuntos de lojas diferentes, então a lista de lojas sempre deriva do vínculo do
token, não do código do perfil.

Em código, a linha do AUDITOR é `indicador.historico_loja` — permissão separada de
`indicador.visualizar` justamente para dar o histórico de UMA loja do escopo sem abrir o painel
executivo e os rankings de rede. As demais linhas já eram cobertas por `indicador.visualizar` mais
o filtro de escopo da RN-35.

A coluna "performance de auditores" já está implementada (módulo de Desempenho). Duas permissões
distintas governam o acesso, de propósito: `desempenho.equipe_visualizar` é "ver a MINHA equipe"
(GESTOR_AUDITORIA/GESTOR_LOJA, filtrada pelo escopo do próprio vínculo — RN-35);
`desempenho.organizacao_visualizar` é "navegar QUALQUER equipe da organização"
(DIRETORIA/ADMIN) — nunca as duas juntas na mesma pessoa, para que a Diretoria jamais tenha o
atalho de menu para a lista plana de todos os auditores de uma vez. "Equipe", aqui, não é uma
tabela própria: a equipe de um Gestor de Auditoria são os auditores **que ele escalou** — os das
auditorias em que ele é participante com papel GESTOR (quem agenda entra assim na criação; outro
gestor adicionado à auditoria também passa a tê-los). Cada gestor tem uma equipe só, e os cartões
da Diretoria (auditores, em andamento, atrasadas, no prazo) contam apenas as auditorias dele
(decisão de 22/10/2026; antes a equipe era deduzida do vínculo REGIONAL/LOJA/GLOBAL, e gestores com
o mesmo alcance apareciam com a mesma equipe).

**"Meu Desempenho" (a própria jornada, `desempenho.visualizar`) é exclusiva do perfil AUDITOR** —
quem conduz a contagem, nunca quem só acompanha, gerencia ou lê consolidado (ADMIN incluído: essa
é a única tela do sistema em que o bypass geral de permissão do ADMIN não se aplica, garantido por
`exigirPerfil`, não só por `authorize`). "Desempenho da Equipe"/"Desempenho das Equipes"
(`desempenho.equipe_visualizar`/`desempenho.organizacao_visualizar`) não mudam: continuam
disponíveis para quem já as tinha.

---

**RN-38 — Central de Auditoria: leitura, nunca segunda apuração**

> **Alterada em 18/11/2026 (RN-57)**: o KPI "Tratativas concluídas" saiu da Central executiva (agora
> são 5 KPIs), e "Causa" deixou de ter fonte nova — só auditorias antigas têm motivo de justificativa
> aprovada.

A Central de Auditoria (`GET /central`) é o cockpit do Gestor de Auditoria. Ela **lê** o que as
fases anteriores já apuraram e congelaram (`auditoria_indicadores`, `auditoria_itens_resultado`,
`mv_divergencias_confirmadas`, `audit_logs`), compara com o período anterior e ordena por
urgência. Nenhum indicador é recalculado por uma segunda fórmula: um número que apareça na
Central diferente do que a tela da auditoria mostra é defeito, não "visão gerencial".

O vocabulário do cockpit mapeia no que o sistema já tem, sem estrutura paralela:

| Termo do cockpit | O que é neste sistema |
|---|---|
| Não conformidade | divergência confirmada (`auditoria_itens_resultado`, classificação ≠ CONFORME) |
| Gravidade / risco | `criticidade_codigo` congelada na apuração (RN-06) |
| Causa | motivo da justificativa **aprovada** (`motivos_divergencia`) — hipótese recusada não é causa |
| Reincidência | RN-26, sobre `mv_divergencias_confirmadas` |
| Conformidade | acuracidade por unidades (RN-23); o histórico da loja, o ranking de lojas, as mensagens de auditoria finalizada e o Desempenho/Equipes (nota 0–100 da RN-69) usam a mesma conta, ponderada por `unidades_base` (unificado em 07/12/2026) |

**Responsabilidade: a Central resume, os módulos detalham.** A Central devolve apenas
AGREGADOS, a série agregada do bloco Evolução e amostras curtas (as três maiores quedas, por exemplo)
— nunca lista de auditorias,
de divergências, de tratativas, de lojas, ranking completo de auditores ou trilha de
atividade. Cada uma dessas coisas tem tela própria, e repeti-las na Central criaria dois lugares
para o mesmo dado divergir. O contrato é: **um número na Central, com o link para a lista que o
explica**; e o número do cartão sai da MESMA consulta que a lista, para os dois nunca discordarem.

| A Central mostra | O detalhe vive em |
|---|---|
| auditorias em andamento / atrasadas / críticas / concluídas | `/auditorias` (filtrada por link) |
| conformidade e sua variação | `/dashboard` — Indicadores (série, comparações) |
| não conformidades e risco por gravidade | `/nao-conformidades` (menu e título "Conformidade") |
| lojas conformes / em atenção / críticas + 3 amostras | `/lojas` e `/indicadores/evolucao-loja/:id` |
| "X% da equipe no prazo" | `/desempenho/equipe` |
| — (removido) | `/logs` — trilha de eventos |

**Período recorta o que é datado, nunca a fila.** O filtro de período restringe auditorias
concluídas, conformidade, não conformidades e atividade. Os contadores de fila — em andamento,
atrasadas, críticas, tratativas abertas — são sempre a verdade de AGORA. Filtrá-los por período
faria "0 auditorias atrasadas" aparecer só porque alguém escolheu "hoje", que é exatamente o
número que um cockpit não pode errar. A comparação com o período anterior, quando existe, usa
uma medida reconstruível (quantas venceram DENTRO da janela), porque a fila de um mês atrás não
é derivável do estado atual do banco.

**Autorização.** `indicador.visualizar` — a mesma permissão do painel executivo, não uma nova.
Ela já produz a separação exigida: ADMIN, GESTOR_AUDITORIA, GESTOR_LOJA, GESTOR_REGIONAL e
DIRETORIA veem a Central, cada um restrito ao próprio escopo (RN-35, aplicado no WHERE de toda
consulta); o AUDITOR não tem a permissão e recebe 403 do servidor. Filtros de loja/regional apenas
RESTRINGEM o que o escopo já permitia — entram como mais uma condição do mesmo WHERE, então
pedir uma loja fora do alcance não devolve nada. O bloco de desempenho tem autorização própria e
duas formas: quem tem `desempenho.organizacao_visualizar` (ADMIN e DIRETORIA) recebe
"Desempenho dos gestores" — uma linha por Gestor de Auditoria com equipe, auditorias, atrasadas e
qualidade, em ordem de atenção, que leva à equipe daquele gestor (RN-37); quem tem só
`desempenho.equipe_visualizar` recebe a própria equipe (o Gestor de Auditoria, a que ele escalou).
Os números saem da MESMA função da tela da equipe (`montarResumoEquipe`), e a chave de cache da
Central separa quem tem cada permissão.

Desde 29/10/2026 a tela `/central` é a Central executiva: KPIs (entre eles Conformidade SKU, Não
conformidades críticas, Cumprimento do plano e Tratativas concluídas), os blocos Execução do Plano,
Qualidade da Auditoria e Impacto Financeiro, e Evolução mais Resumo Operacional. A API continua
devolvendo o bloco de desempenho descrito acima, que a tela deixou de exibir.

A fila de ação do dia (`/prioridades`) chama-se **"Alertas"** no menu e no título desde
22/10/2026 (antes "Prioridades de hoje"); rota e contador não mudaram.

---

**RN-39 — Prazo da tratativa — REVOGADA (out/2026)**

> Planos de Ação foi removido do sistema a pedido do negócio (tela, rotas, contadores da Central
> e prioridades "planos atrasados/vencendo"). A tratativa por auditoria (RN-27/28/29) continua
> igual; o prazo derivado abaixo deixou de ser exibido em qualquer tela. Mantido só como registro.
>
> **Em 18/11/2026 (RN-57)** a própria tratativa por auditoria (justificativa, evidência e aprovação)
> também saiu do sistema, e os prazos `notificacao.dias_justificativa_pendente` e
> `notificacao.dias_aprovacao_pendente` ficaram sem efeito.


Não existe coluna de prazo por item, e criar uma seria um segundo SLA convivendo com o que já
existe. O prazo de uma tratativa é calculado a partir do momento em que a auditoria entrou em
análise (quando a tratativa passa a ser possível), somando os MESMOS parâmetros que a
notificação de pendência já usa:

- item aguardando justificativa (`PENDENTE`/`REPROVADA`) → `notificacao.dias_justificativa_pendente`
- item aguardando avaliação (`JUSTIFICADA`) → `+ notificacao.dias_aprovacao_pendente`

Vencido o prazo, a tratativa é **atrasada**; dentro de `central.sla_dias_alerta` do vencimento,
está **vencendo**. O responsável exibido é o participante `RESPONSAVEL_LOJA` da auditoria (quem
justifica, RN-27) e, na falta dele, o `GESTOR` — o mesmo vínculo que a tela da auditoria já
mostra, não um campo novo.

O cumprimento de prazo da AUDITORIA segue a mesma régua já usada pela notificação
`AGENDADA_VENCIDA`: cumpriu quem **iniciou a contagem até a data prevista**
(`iniciada_em::date <= data_prevista`), não quem terminou naquele dia. Uma auditoria de 40 mil
SKUs que começa na data certa e leva três dias para fechar cumpriu o combinado.

---

**RN-40 — Índice de saúde da loja (0-100)**
> **Alterada em 18/11/2026 (RN-57)**: sem justificativa, nenhum item tem tratativa; a dimensão "tratativa" fica sem dado (`null`) e sai da conta, com os pesos das demais renormalizados — a loja não é penalizada.

Leitura consolidada por loja, para responder "esta loja está bem?" com um número comparável
entre lojas. É média ponderada de seis dimensões que o sistema já mede — nenhum dado novo,
nenhuma coleta nova. A fórmula vive em `services/central/saudeLoja.js`; os pesos, em
`central.saude_loja_pesos` (parâmetro, como `score_risco.pesos`), porque qual dimensão pesa
mais é decisão de negócio e não pode exigir deploy.

| Dimensão | Nota 0-100 |
|---|---|
| conformidade | a própria acuracidade de SKU do período |
| risco | 100 − % de não conformidades de criticidade ALTA/CRÍTICA |
| prazo | % de auditorias iniciadas na data prevista, − 20 por atraso em aberto (piso 0) |
| tratativa | 100 − % de tratativas ainda abertas nas auditorias em aberto |
| reincidência | 100 − 10 por produto reincidente na loja (RN-26), piso 0 |
| evolução | 50 + 5 × (conformidade − conformidade do período anterior), limitado a 0-100 |

Três decisões que a regra fixa:

1. **Dimensão sem dado é excluída, não zerada** — os pesos das restantes são renormalizados, e a
   resposta diz quais entraram. Uma loja sem período anterior não tem "evolução"; dar 0 a ela
   seria puni-la por não ter passado.
2. **Evolução é centrada em 50** — é a única dimensão que mede variação, não nível: estável não
   é bom nem ruim. ±10 pontos percentuais saturam a escala.
3. **Loja sem nenhuma atividade devolve `null`, não 0** — "não sei" e "está mal" são coisas
   diferentes, e confundi-las manda o gestor para a loja errada.

Faixas de leitura: ≥85 saudável, ≥70 atenção, abaixo disso crítico.

---

**RN-41 — Não Conformidades: rede vs. auditoria**

> **Alterada em 18/11/2026 (RN-57)**: a tela da auditoria não justifica, não anexa evidência e não
> avalia mais; só valida item sem consenso e edita quantidade. A tela de rede perdeu o cartão
> "Principais causas".

Divergência passou a ter tela de REDE, além da que já existia por auditoria. As duas não se
sobrepõem, e a divisão é esta (a antiga tela `/planos-acao` foi removida em out/2026):

| Tela | Pergunta que responde | O que faz |
|---|---|---|
| `/auditorias/:id/divergencias` | "o que aconteceu NESTA auditoria?" | **age**: justifica, anexa evidência, avalia (RN-27/28/29) |
| `/nao-conformidades` (menu "Conformidade") | "o que apareceu na rede, e se repete?" | **investiga**: lista, gravidade, causas, reincidência |

A tela de rede é SOMENTE LEITURA. Nenhuma ação de tratativa é reimplementada nelas —
cada linha leva de volta à auditoria, onde o fluxo da Fase 5 já existe. É o que impede dois
caminhos divergentes para a mesma escrita.

**Recorte padrão diferente, de propósito.** Não Conformidades parte do APURADO E CONGELADO
(auditoria `FINALIZADA`, RN-31) — é o histórico de ocorrências, e é o mesmo recorte da Central,
para o total do cartão bater com o total da lista. Um filtro explícito
(`status_auditoria`) alarga esse recorte quando alguém quiser ver o que ainda está em andamento.

**Não existe módulo de "Riscos".** Risco, neste sistema, é a criticidade congelada da não
conformidade (RN-06) mais o `score_risco` do produto (seção 29) — as duas já têm casa
(`/nao-conformidades?criticidade=` e `/indicadores/ranking-produtos?tipo=risco`). Uma aba
separada mostraria as MESMAS linhas agrupadas de outro jeito, que é exatamente a duplicação que
a reorganização removeu.

---

**RN-42 — Agenda de Auditorias: situação derivada e escopo**

`/agenda` (calendário mês/semana/lista + KPIs + "Próximas auditorias") lê as MESMAS auditorias de
sempre — nenhuma tabela nova, nenhum status novo gravado no banco. O único dado que faltava era
o HORÁRIO: `auditorias.hora_inicio_prevista`/`hora_fim_prevista TIME`, opcionais, ao lado da
`data_prevista DATE` que já existia desde a Fase 2 (migration `1700000024`, CHECK
`hora_fim_prevista > hora_inicio_prevista` quando as duas vêm preenchidas). *Revisão de 04/11/2026
(RN-48):* as telas não pedem mais horário: o formulário de Nova auditoria e o modal "Editar data" do
detalhe só tratam a data (`PUT /auditorias/:id`, `auditoria.editar`, só antes de a contagem começar). As
colunas e a API continuam aceitando as horas, e a Agenda exibe as que existirem.

**`situacao` é leitura DERIVADA, nunca uma transição nova em `statusMachine.js`.**
`services/calculo/agenda.js:situacaoDaAgenda` traduz `status` + `data_prevista` para o
vocabulário do calendário, com esta precedência:

| Situação | Condição |
|---|---|
| CANCELADA | `status = CANCELADA` (sempre vence, mesmo com data no passado) |
| CONCLUIDA | `status = FINALIZADA` |
| EM_ANDAMENTO | contagem já iniciada e ainda não terminou (nem cancelada) |
| ATRASADA | nunca iniciou a contagem E `data_prevista < hoje` |
| AGENDADA | nunca iniciou a contagem e a data ainda não passou (ou é hoje) |

A mesma regra existe em SQL (`agenda.repository.js:SITUACAO_SQL`, montada a partir das MESMAS
listas do JS) para o filtro `?situacao=` e os KPIs rodarem no banco sem divergir da leitura que o
serializer devolve — um teste de integração compara as duas.

**Deliberadamente diferente do cartão "Atrasadas" da Central (RN-38/39).** Lá a pergunta é "o
prazo estourou": conta qualquer auditoria ABERTA (inclusive em contagem) com `data_prevista` no
passado. Aqui a pergunta é "eu preciso agir para ela começar": uma auditoria que já está em
contagem NUNCA é "atrasada" na Agenda, mesmo com a data prevista há muito no passado — ela já
está sendo tratada. Os dois números podem legitimamente divergir na mesma tela de topo.

**KPIs não são recortados por período (mesmo princípio da RN-38 para a fila).** "Hoje",
"Próximas", "Em andamento" e "Atrasadas" são a verdade de AGORA; navegar o calendário para o mês
que vem não muda nenhum dos quatro. Só loja/regional/auditor/gestor/tipo os restringem —
`situacao` é ignorado neles de propósito, porque os quatro números JÁ SÃO a contagem por
situação. "Hoje" (`data_prevista = CURRENT_DATE`) e "Próximas" (`data_prevista > CURRENT_DATE`,
situação AGENDADA) nunca contam a mesma auditoria duas vezes.

**Escopo (RN-35) sempre via `montarEscopo`, nenhuma regra paralela.** `/agenda` reaproveita o
MESMO fragmento de escopo que a Central usa sobre `a.loja_id`/`l.regional_id`
(`services/central/comuns.js:montarEscopo`) — um Gestor de Loja nunca vê, e nunca consegue pedir
por filtro, uma auditoria fora da própria loja. `/agenda/opcoes` (as listas que alimentam os
seletores de Loja/Auditor/Gestor) é sempre DERIVADA do que aparece em auditorias dentro do
escopo, nunca o catálogo inteiro — DIRETORIA e GESTOR_LOJA não têm `loja.listar`/`usuario.listar`,
então as opções não podiam vir de `lojasApi`/`usuariosApi`.

**Permissão própria, `agenda.visualizar`, não `auditoria.listar`.** O AUDITOR tem a segunda
(precisa achar a própria auditoria para contar) mas nunca a primeira — ele não deve enxergar o
planejamento geral da rede ou da loja, só a Diretoria, o Gestor de Auditoria, o Gestor de Loja e
o Admin. Autorização checada no servidor (`authorize(PERM.AGENDA_VISUALIZAR)` nas três rotas); o
filtro do menu no frontend é só conveniência de interface.

**RN-43 — Responsável da loja e gestor da regional**
O **responsável da loja** é o **nome** da pessoa (o líder da loja), em texto, no campo
`lojas.lider_responsavel` — não é um usuário do sistema nem exige e-mail (decisão de 22/10/2026; antes
era um usuário, `responsavel_usuario_id`, removido pela migration 1700000040). **Desde 01/12/2026 ele é
opcional**: loja nova, pela tela ou pela importação de planilha (coluna "Responsável da loja", também
aceita como "Líder responsável"), pode ficar sem ele. Quem não tem aparece como "Sem responsável" e
opera normalmente. Código, nome e UF continuam obrigatórios.

**RN-44 — Importação de lojas atualiza loja existente**
Na importação por planilha, código de loja que já existe **atualiza** a loja (situação
"Atualizar") com os campos preenchidos na linha; campo vazio na planilha não apaga o que já está no
cadastro. Para atualizar basta o código: nome, UF e responsável só são exigidos para loja nova, e a
atualização não pode deixar a loja mais incompleta do que já estava nem ativar loja incompleta.
UF ilegível numa loja existente é ignorada (aviso) e a loja mantém a UF atual. Uma linha revisada
como "nova" cujo código foi cadastrado por outra pessoa antes da confirmação não sobrescreve essa
loja ("Já existia").
A planilha de PDVs (`dim_pdv`, reconhecida pela coluna `id_pdv`) grava nos campos próprios do PDV
(`grupo_pdv`, `e_multi_lider_pdv`, `e_multi_servicos_pdv`, `ativo_pdv`, `gerente_nome`) as colunas
que têm o mesmo nome da planilha de lojas mas outro valor: as duas versões ficam lado a lado.
A regional pode informar a **UF** (só estados do Nordeste: MA, PI, CE, RN, PB, PE, AL, SE, BA) e o
**gestor da regional** (usuário ativo com o perfil Gestor Regional). Os dois são opcionais.
Os vínculos são informativos: não concedem perfil nem escopo (o acesso continua vindo de
`usuarios_perfis`, RN-35).

**RN-45 — Gestor Regional**
> **Alterada em 18/11/2026 (RN-57)**: o perfil perdeu "aprovar auditorias" e "avaliar justificativas";
> o Gestor Regional só acompanha.

Perfil `GESTOR_REGIONAL` (out/2026). Só pode ser concedido com escopo REGIONAL — GLOBAL ou LOJA são
recusados (`GESTOR_REGIONAL_EXIGE_REGIONAL`), inclusive no cadastro, que é atômico: se o acesso
pedido for inválido, o usuário não é criado. Permissões: listar auditorias e lojas, aprovar
auditorias, avaliar justificativas, indicadores, relatórios (com exportação), agenda, notificações e
desempenho da equipe. O cadastro de usuário permite escolher perfil e abrangência já na criação.

**RN-50 — Apagar todas as SKUs do catálogo**
Na aba Produtos, **só o Administrador** (perfil `ADMIN` com `produto.importar`) pode apagar o catálogo
inteiro — o catálogo é único, então não existe "só uma loja". A confirmação pede o **total de SKUs
digitado** (o número lido no resumo, lido de novo na hora do clique). A exclusão é lógica: os produtos
ganham `deleted_at`, os códigos de barras ativos são desativados e as auditorias passadas mantêm seus
dados. A mesma planilha pode ser importada de novo, e os produtos reimportados são registros novos.
Bloqueado com `CATALOGO_EM_USO` enquanto **qualquer** loja tiver auditoria de PREPARANDO até
AGUARDANDO_APROVACAO; RASCUNHO e AGENDADA não bloqueiam, porque ainda não têm saldo. A operação entra na
trilha com o total de produtos e códigos apagados (`operacao: APAGAR_CATALOGO`).
Uma auditoria finalizada pode ser reaberta depois disso e seguir na análise, mas a recontagem manual
de produto excluído é recusada (`RECONTAGEM_PRODUTO_EXCLUIDO`): o bip cairia no produto reimportado,
e o saldo continua no antigo. Excluir um único produto também desativa os códigos de barras dele.

**RN-51 — Rack do setor, só na loja VD (09/11/2026)**
Complementa a RN-48. Na auditoria de loja **VD** (`lojas.canal = 'VD'`) o setor é **rack + coluna +
linha**: o rack é um número inteiro positivo (`auditoria_areas.rack`, migration 48), a coluna é um
número e a linha é letra ou número, opcional. Na loja comum (LJ, HB…) nada muda: continua só coluna e
linha.
1. O rack entra na identidade do setor: rack 1 coluna 3 e rack 2 coluna 3 são setores diferentes; rack,
   coluna e linha repetidos (sem acento e sem caixa) dão `409 SETOR_DUPLICADO`.
2. Rack em auditoria de loja que não é VD é recusado, no cadastro, na criação e na edição
   (`422 RACK_SO_EM_LOJA_VD`), em vez de ignorado em silêncio.
3. Rack inválido (zero, negativo, decimal, texto) dá `400 VALIDACAO`. No formulário da VD o rack é
   obrigatório e a coluna precisa ser numérica; a API aceita setor sem rack (auditorias antigas).
4. O rótulo vira "Rack 2 · Coluna 3 · Linha A" na contagem, nas divergências e no mapeamento (tela e
   planilha); o mapeamento ordena por rack, coluna e linha. Corrigir só a coluna ou a linha preserva o
   rack; a edição do rack fica na trilha (`valores_anteriores`/`valores_novos`).

**RN-52 — Caixa como tipo de setor (09/11/2026)**
Complementa a RN-48. Ao tocar em **Adicionar setor**, abre um popup com dois botões: **Setor** (coluna
e linha, e rack na VD, como na RN-48 e na RN-51) e **Caixa** (qualquer caractere, sem limite de tamanho).
1. A caixa reaproveita `auditoria_areas` (migration 49): o número fica em `nome` e `tipo = 'CAIXA'`;
   tudo o que já existia é `tipo = 'SETOR'`. Vale para qualquer loja, não só VD, e a caixa também
   recebe leitura de qualquer pessoa da equipe, tem partes por auditor, fecha e entra no mapeamento
   como "Caixa 5".
2. Caixa não tem linha nem rack (`422 CAIXA_SO_NUMERO`) e a identificação aceita **qualquer caractere** (letras, números, espaço, hífen…) e
   **não tem limite de tamanho** (18/11/2026; o nome do setor comum segue com 80,
   `422 NOME_LONGO`). O tipo não muda depois de criado; só a identificação pode ser corrigida.
3. O tipo entra na identidade: "Caixa 5" e "Coluna 5" convivem; caixa repetida dá
   `409 SETOR_DUPLICADO`. Caixa não entra nas sugestões de coluna da loja.
4. O filtro de coluna do mapeamento separa tipo, rack e coluna: caixa 5, coluna 5 e rack 2 coluna 5 são
   três opções. Setor sem `tipo` na API continua sendo setor.

**RN-53 — (removida)** O pedido de saldo atendido por worker externo não faz parte desta versão. O saldo entra por arquivo ou pela sincronização via driver de ERP (`ERP_DRIVER`).

**RN-54 — Saldo importado depois da contagem (17/11/2026) — REVOGADA em 01/12/2026**
**O saldo voltou a ser importado ANTES de iniciar a contagem** (ver RN-05): `iniciar` exige o saldo
(`SEM_SNAPSHOT`) e `AGENDADA → EM_CONTAGEM` deixou de existir (o caminho é `AGENDADA → PREPARANDO →
EM_CONTAGEM`). O texto abaixo descreve o fluxo anterior e **só continua valendo para auditorias que
já foram iniciadas sem saldo**: elas ainda fecham a contagem, recebem o saldo em `CONTAGEM_FINALIZADA`
e apuram as divergências na hora.
1. **O saldo não é pré-requisito do início.** `iniciar` não exige snapshot: a contagem começa às
   cegas (`AGENDADA → EM_CONTAGEM`), com equipe e áreas como antes, e os auditores bipam sem saber o
   que é esperado. Os parâmetros são congelados na hora, com a marca `saldo_no_fim` em
   `parametros_congelados`.
2. **O aparelho baixa o catálogo inteiro**, sem o recorte do saldo, para ler código de barras e SKU
   (o catálogo continua sem custo, preço ou quantidade — RN-07). Auditorias antigas, com saldo
   congelado ao iniciar, mantêm o catálogo só com as SKUs do saldo.
3. **Nada é "inesperado" durante a contagem**: as leituras entram como esperadas; a classificação é
   decidida quando o saldo entra.
4. **Encerrar a contagem não exige saldo**: a contagem fecha e a auditoria fica em
   `CONTAGEM_FINALIZADA` **sem resultado** ("aguardando o saldo"), sem aviso de resultado. Durante
   a contagem a API recusa importar o saldo (`422 IMPORTACAO_FORA_DE_JANELA`) e a análise é
   recusada com `SEM_SALDO`.
5. **O saldo é importado entre a contagem e a recontagem**, por arquivo ou pelo ERP. Na mesma
   transação da importação, o sistema: congela o snapshot; concilia a contagem nº 1 com ele (o que
   está no saldo e ninguém bipou entra com zero e vira falta; o que foi bipado fora do saldo vira
   inesperado); **apura todas as divergências**; e encaminha como sempre (setores livres param em
   `CONTAGEM_FINALIZADA` com o resultado; o modelo antigo pode abrir a recontagem). A tela leva
   direto às divergências, de onde começa a recontagem. O congelamento fica na trilha
   (`saldo_importado_apos_contagem`) e o aviso "resultado disponível" sai nessa hora.
6. **Depois de importado, o saldo não pode ser trocado** (`422 IMPORTACAO_FORA_DE_JANELA`).

**RN-55 — Autocadastro na tela de login (REVOGADA em 23/11/2026)**
1. **Não existe mais cadastro pela tela de login.** Foram removidos o link "Criar conta", a rota
   `/cadastro` e os endpoints `POST /auth/cadastro` e `GET /auth/cadastro/lojas` (404).
2. **Só quem já tem acesso cria conta:** pela tela **Usuários** (ou pela importação de usuários), com a
   permissão de criar usuário. A senha é provisória e exige troca no primeiro acesso. O servidor impõe: até a troca, só `/auth/me`, `/auth/trocar-senha` e o logout respondem (demais rotas: 403 `SENHA_PROVISORIA_PENDENTE`).
3. **Contas pendentes que já existiam** (`perfil_solicitado` preenchido, inativas e sem vínculo)
   continuam respondendo `401 CADASTRO_PENDENTE` no login e aparecem na tela de Usuários com o selo
   "Aguardando aprovação"; o administrador aprova ou exclui.

**RN-56 — SKU e EAN do mesmo item, em dois produtos (18/11/2026)**
O catálogo importado com o EAN na coluna de código criou, para o mesmo item físico, um produto cujo
código é o próprio EAN (`7891033880775`), dono do código de barras, ao lado do SKU curto (`88077`).
A bipagem cai no produto do EAN; o saldo (que desde a RN do SKU code vira `88077`) caía no SKU curto,
e o item aparecia como falta de um lado e sobra do outro.
1. **Importação de saldo (arquivo e ERP):** quando a linha traz um EAN e ele é código de barras
   ativo de um produto cujo código é esse mesmo EAN, a linha vai para esse produto, mesmo que o SKU
   curto exista (aviso `PRODUTO_CASADO_POR_EAN`). Saldo e bipagem passam a cair no mesmo produto. A
   importação pelo ERP passou a usar o mesmo casamento por EAN da importação por arquivo.
2. **Mapeamento (tela e planilha):** auditorias já importadas assim mostram os dois num bloco só,
   "88077 · EAN 7891033880775", com saldo, bipado e divergência somados e as leituras dos dois. O SKU
   embutido no EAN sai do prefixo da loja ou, sem ele, dos 5 dígitos de referência. A observação do
   bloco diz que o produto do EAN foi incluído.
3. A tela de Divergências e o resultado apurado dessas auditorias continuam com os dois produtos
   separados; a junção é do mapeamento.

**RN-57 — Sem justificativa nem aprovação (18/11/2026)**
A justificativa da responsável pela loja, as evidências e a aprovação saíram do sistema e do fluxo
da auditoria. O fluxo agora é: contagem → recontagem (quantas forem precisas) → **Finalizar
auditoria** → `FINALIZADA`. Revoga a RN-27, a RN-28 e a RN-29 e altera a RN-30, a RN-32, a RN-33, a
RN-34, a RN-38, a RN-41 e a RN-45.
1. **Quem finaliza:** Auditor e Gestor de Auditoria (permissão `auditoria.finalizar`, que o Auditor
   ganhou agora; vale no banco depois de `npm run seed`). Um botão só, sem etapa de aprovação.
2. **Rota:** `POST /auditorias/:id/finalizar`, corpo opcional `{ justificativa }` — texto livre de
   contexto do encerramento, gravado em `auditorias.justificativa_encerramento`. Aceita auditoria em
   `CONTAGEM_FINALIZADA` (com saldo importado) ou `EM_ANALISE`. Faz o mesmo encerramento
   transacional de antes (RN-31: valida o checklist, materializa `auditoria_indicadores`, congela o
   resultado). Erros: `422 STATUS_NAO_PERMITE` (outro status), `422 SEM_SALDO` (sem saldo importado,
   RN-54) e `422 PENDENCIAS` (checklist, com a lista completa).
3. **Máquina de estados:** entram `CONTAGEM_FINALIZADA → FINALIZADA` e `EM_ANALISE → FINALIZADA`, as
   duas com o evento `AUDITORIA_FINALIZADA`. Saem `EM_ANALISE → AGUARDANDO_JUSTIFICATIVA` e
   `EM_ANALISE → AGUARDANDO_APROVACAO`. `AGUARDANDO_JUSTIFICATIVA` e `AGUARDANDO_APROVACAO` continuam
   na máquina só para dado antigo: a migration `1700000058_fluxo_sem_justificativa` moveu as
   auditorias que estavam nesses status para `EM_ANALISE`, com registro no histórico de status.
4. **Checklist de encerramento (RN-30):** confere só nenhuma contagem aberta, nenhum item sem
   consenso (a validação manual da RN-20 continua existindo) e nenhuma leitura não reconhecida sem
   tratativa. Saíram `JUSTIFICATIVAS_PENDENTES` e `APROVACOES_PENDENTES`.
5. **Itens do resultado:** `exige_justificativa` e `exige_evidencia` saem sempre `false`; a faixa de
   criticidade continua classificando o item. A migration `1700000059_itens_sem_tratativa` zerou os
   dois e voltou `status_tratativa` para `NAO_APLICAVEL` nas auditorias abertas; as finalizadas
   ficaram como estavam.
6. **Rotas removidas:** `POST /:id/itens/:produtoId/justificativas`, `POST /:id/justificativas/lote`,
   `PUT /:id/justificativas/:justificativaId`, `GET /:id/justificativas/pendentes`,
   `POST /:id/justificativas/avaliar-lote`, `POST /:id/justificativas/:justificativaId/avaliar`,
   `POST /:id/evidencias`, `POST /:id/itens/:produtoId/evidencias`,
   `POST /:id/justificativas/:justificativaId/evidencias`, `DELETE /:id/evidencias/:evidenciaId`,
   `POST /:id/solicitar-justificativa`, `POST /:id/encaminhar-aprovacao` e `POST /:id/aprovacoes`.
   Continuam, só para ler o histórico: as justificativas por item, as evidências (lista, arquivo e
   zip) e `GET /:id/aprovacoes`. `POST /:id/itens/:produtoId/validar` (validação manual) continua.
7. **Permissões removidas** do catálogo e de **todos** os perfis, inclusive o ADMIN:
   `justificativa.registrar`, `justificativa.avaliar`, `evidencia.enviar`, `evidencia.excluir`,
   `auditoria.solicitar_justificativa` e `auditoria.aprovar`. O Gestor de Loja e o Gestor Regional só
   acompanham.
8. **Notificações:** nove eventos saíram do catálogo (o seed desativa o tipo):
   `AUDITORIA_JUSTIFICATIVA_SOLICITADA`, `AUDITORIA_JUSTIFICATIVA_REGISTRADA`,
   `AUDITORIA_JUSTIFICATIVA_APROVADA`, `AUDITORIA_JUSTIFICATIVA_REPROVADA`,
   `AUDITORIA_JUSTIFICATIVA_PENDENTE`, `AUDITORIA_APROVACAO_SOLICITADA`,
   `AUDITORIA_APROVACAO_PENDENTE`, `AUDITORIA_DEVOLVIDA` e `AUDITORIA_REPROVADA`.
9. **Telas:**
   - **Encerramento:** checklist + resumo + "Contexto do encerramento" (opcional) + botão
     **Finalizar auditoria**, com confirmação.
   - **Divergências:** sem formulário de justificativa, sem evidências, sem "Justificar em lote" e
     sem o filtro "Só os que faltam justificar". Fica a validação manual do item sem consenso.
   - **Central:** saiu o KPI "Tratativas concluídas" (ficam 5 KPIs).
   - **Alertas:** "Justificativas para avaliar" e "Aprovação pendente" viraram **Finalizar
     auditoria** (código `FINALIZAR_AUDITORIA`, para auditoria em `EM_ANALISE`).
   - **Indicadores:** a aba "Causas" virou **Classificação**, sem o cartão de motivos.
   - **Conformidade** (não conformidades): saiu o cartão "Principais causas".
   - **Configurações:** ficam ocultos os parâmetros `justificativa.*`, `evidencia.*` e `aprovacao.*` e
     os prazos de notificação de justificativa e de aprovação pendente.
10. **Histórico preservado:** justificativas, evidências e decisões de aprovação de auditorias
    antigas não foram apagadas: continuam no banco e nas rotas de leitura do item 6.

**RN-58 — O Auditor conduz a auditoria como o Gestor de Auditoria (23/11/2026)**
1. **Permissões novas do perfil Auditor** (exige `npm run seed`): `usuario.listar` (para escolher as pessoas
   da equipe), `auditoria.editar`, `auditoria.equipe`, `auditoria.importar`, `auditoria.iniciar`,
   `auditoria.cancelar`, `auditoria.pausar`, `auditoria.finalizar_contagem`, `auditoria.recontagem`,
   `auditoria.recalcular`, `auditoria.analisar`, `movimentacao.registrar`, `erp.sincronizar`,
   `relatorio.visualizar` e `relatorio.exportar`. Somadas às que já tinha (criar e finalizar auditoria, Agenda),
   ele faz na auditoria tudo o que o Gestor de Auditoria faz.
2. **O que muda para quem é Auditor:** a tela da auditoria mostra o **"Próximos passos"** (os 6 passos, do
   agendamento à finalização); ele **inclui e tira pessoas da equipe** em "Gerenciar equipe"; **bipa** em qualquer
   auditoria que alcance (quem tem `auditoria.finalizar_contagem` entra na equipe ao bipar, como o gestor); inicia,
   pausa, importa o saldo, recontagem, analisa e finaliza. "Auditorias" entra no menu e "Minhas auditorias" ganha o
   botão **Gerenciar a auditoria**.
3. **Continua de fora:** os indicadores da rede, a Central e o desempenho da equipe (RN-37), e os cadastros
   (loja e produto; usuário: lista e, pela RN-67, cria só o perfil Ajudante, sem editar nem criar outros perfis).
4. **Alcance:** o escopo do vínculo do usuário segue valendo (`GLOBAL`, `REGIONAL` ou `LOJA`): fora dele, só as
   auditorias em que é participante.
5. **Contagem cega (RN-07):** ter `auditoria.importar` **não** dá ao Auditor o saldo durante a contagem. Em
   `EM_CONTAGEM`/`EM_RECONTAGEM` ele vê só o número de SKUs; quantidade, custo, preço e totais saem das respostas
   (correção de 07/12/2026: o critério antigo, "tem `auditoria.importar`", deixava o Auditor ler o saldo, que hoje é
   importado antes de iniciar). Quem não importa saldo (Gestor de Loja) segue sem ver.

**RN-59 — Setor ou caixa novo sobe para o topo da lista (23/11/2026)**
1. Todo setor ou caixa criado **depois** de a auditoria existir (em "Adicionar setor" na tela da auditoria ou na
   lista de Setores, ou pelo auditor na hora de bipar) entra **acima de todos**: a `ordem` dele é o menor valor
   existente menos 1 (pode ficar negativa). O auditor não precisa rolar a tela até o fim para achar o que acabou de abrir.
2. Os setores cadastrados junto com a auditoria mantêm a ordem em que foram digitados. "Reordenar setores" (antes da
   contagem) refaz a sequência 0, 1, 2… e passa a valer como ordem manual.
3. Todas as listas ordenam por `ordem, id`, então a regra vale na lista de Setores, na escolha do próximo setor e no
   que mais mostrar os setores.

**RN-60 — Recontagem direto do Mapeamento (23/11/2026)**
1. Na aba **Por SKU** do mapeamento, **clicar no produto** abre o mesmo pop-up "Editar quantidade (recontagem)" da tela de
   Divergências: o auditor diz em quais setores achou o produto e quanto havia em cada um, e a quantidade final do SKU é a
   soma. Ao salvar, o mapeamento se atualiza na hora. A seta da linha continua abrindo só o detalhe (quem bipou onde).
2. **Quem pode e quando:** as mesmas regras da tela de Divergências: auditoria de setores livres, permissão
   `auditoria.ajustar_quantidade` ou `auditoria.analisar` (o Auditor tem as duas) e status de fim de contagem até a análise
   (`CONTAGEM_FINALIZADA`, `EM_RECONTAGEM`, `EM_ANALISE`). Fora disso a linha não é clicável.
3. É **um só componente** (`pages/divergencias/editarQuantidade.js`) usado pelas duas telas: a regra da recontagem não existe
   em dois lugares.

**RN-61 — Próxima caixa, com o mesmo padrão de nome (23/11/2026)**
1. Na tela de contagem de uma **caixa**, o botão **Próxima caixa** mostra o nome que vai criar e, ao tocar, **termina a caixa
   atual** e **abre a seguinte**, já em contagem. O nome é o da caixa atual com o número aumentado em 1: o número pode estar em
   qualquer posição do nome ("estoque fechado 188" → "estoque fechado 189"; "Caixa 12 azul" → "Caixa 13 azul"). Com mais de um
   número, aumenta o **último**; zeros à esquerda são mantidos ("CX-009" → "CX-010"). Sem número no nome não há próxima
   automática.
   **Exceção — letra no fim (01/12/2026):** se o nome termina numa **letra isolada** e há número antes, avança a **letra**,
   mantendo o resto e a caixa da letra ("1A" → "1B" → "1C"; "Corredor 3c" → "Corredor 3d"; "Rack 2 - B" → "Rack 2 - C").
   Depois do **Z** não há próxima automática. Letra sem número antes ("Estoque A") e palavra que termina em letra ("Caixa 12
   azul") seguem a regra do número. A mesma regra vale para o **Próximo setor**.
2. **Outra caixa…** (ou **Nova caixa…**, quando não há número) serve quando o padrão muda ("estoque fechado 188" →
   "estoque interno 188"): abre um campo com a sugestão e a pessoa digita o nome. Também termina a atual.
3. **Caixa que já existe** (mesmo nome, sem diferenciar maiúsculas, acentos nem espaços repetidos): aparece o alerta "Essa
   caixa já existe" e **nada é terminado**; a pessoa fica na caixa atual.
4. **Fila de envio:** a caixa nova só é criada depois de as leituras da atual chegarem ao servidor (até 20 s; sem sinal, o
   sistema avisa e não faz nada). A atual só termina depois de a nova existir.
5. Quem vê o botão: Auditor ou gestor com `auditoria.area_concluir` e permissão de gerir setores, em auditoria de setores
   livres e só em **caixa** (não em setor de coluna e linha).

**RN-62 — Próximo setor, na mesma lógica da próxima caixa (23/11/2026)**
1. A RN-61 vale também para o **setor** (coluna e linha): na tela de contagem de um setor, **Próximo setor** mostra o que vai
   criar, termina o atual e abre o seguinte. O número aumentado é o do **nome** (a coluna); a **linha** e o rack
   continuam os mesmos: "Coluna 5 · Linha B" → "Coluna 6 · Linha B". Com mais de um número no nome, aumenta o último.
2. **Outro setor…** (ou **Novo setor…**, quando a coluna não tem número) abre dois campos, o rack/coluna e a linha, já com a
   sugestão, para quando o padrão muda ("Vitrine · Linha C").
3. **Setor que já existe** é o de mesmo nome, linha e rack, sem diferenciar maiúsculas nem acentos ("6 / b" é o mesmo que
   "6 / B"): aparece "Esse setor já existe" e nada é terminado.
4. Mesmas travas da RN-61: a fila de envio do setor atual esvazia antes de criar o novo, e o atual só termina depois de o novo
   existir. Só aparece em auditoria de setores livres, para quem pode terminar setor e gerir setores.

**RN-63 — Nome do setor único: sem rack, coluna e linha separados (24/11/2026)**
1. O setor tem **um campo só, o nome do setor**, livre: qualquer caractere e **sem limite de tamanho** (o limite de 80
   caracteres saiu; `NOME_LONGO` deixou de existir). Valem os mesmos lugares da caixa: cadastro da auditoria, "Adicionar
   setor", edição, "Outro setor…" na contagem e a criação pelo auditor na hora de bipar. A tela mostra o nome exatamente
   como foi digitado ("Corredor 3 · prateleira A", "Vitrine / fundo #3").
2. **Revoga** os campos separados "Rack/Coluna" e "Linha" (RN-48, RN-51 e a unificação rack+coluna de 18/11/2026): a tela
   não pede mais linha nem rack, e o "Coluna " deixa de ser acrescentado sozinho a um nome só com número.
3. **Migration 060** (única, sem volta): os setores que já existiam ganharam o nome completo, igual ao que a tela mostrava
   ("Coluna 3 · Linha A", "Rack 2 · Coluna 3", nome só com número vira "Coluna 3"), e `linha`/`rack` ficaram vazios. Nada mudou
   na tela, nos relatórios nem nas planilhas dessas auditorias. A caixa não mudou.
4. **Repetido** é o mesmo nome, sem diferenciar maiúsculas, acentos nem espaços repetidos ("Corredor  3" = "corredor 3").
5. **Próximo setor** (RN-62) aumenta o último número do nome e não tem mais linha: "Coluna 5 · Linha B" → "Coluna 6 · Linha B".
6. **API:** `linha` e `rack` continuam aceitos e devolvidos (sempre vazios nos setores novos), para não quebrar integrações;
   se algum vier preenchido, é anexado ao nome na exibição. As telas só enviam `nome`.

**RN-64 — Apagar setor ou caixa leva junto o que foi bipado (24/11/2026)**
1. A lixeira do setor ou da caixa **aparece sempre** (Setores da auditoria e detalhe), para quem gere setores, até a auditoria
   sair da análise. Se já houve bipagem, a confirmação avisa: "Tudo o que foi bipado nele será apagado junto e isso não pode
   ser desfeito". Revoga a trava `SETOR_COM_LEITURAS` da RN-58/RN-47.
2. **Sai junto:** as leituras do setor (e os estornos delas), as fotos e análises de IA ligadas a elas, o total por produto do
   setor e as recontagens por edição que somavam esse setor (o produto volta a valer o que foi bipado). Os outros setores
   não mudam. Se o resultado das divergências já tinha sido apurado, é **refeito** na hora, sem o setor.
3. **Trilha:** o registro `EXCLUIR` do setor leva, no contexto, quantas leituras, quantos produtos e quantas unidades saíram, e
   se o resultado foi refeito. Os arquivos das fotos ficam no armazenamento (só o vínculo some).
4. **Imutabilidade preservada:** a migration 061 só abre a exclusão de leitura/análise de IA dentro da transação que apaga o
   setor (`sl.apagando_setor`, local à transação). Qualquer outro `DELETE` de leitura continua barrado (`SCAN_IMUTAVEL`).

**RN-65 — A importação do catálogo traz a categoria (24/11/2026)**
1. A coluna de categoria é lida da planilha (`Categoria`, `Seção`, `Departamento`, `Grupo`) e, no relatório de saldo do ERP, de
   **`Quebra 2`** ("Seção: 3 - PERFUMARIA"). O sistema guarda só o nome, em maiúsculas (`PERFUMARIA`); "SEM SECAO" e seções desativadas (nome com
   "DESATIV") ficam sem categoria.
2. **SKU já cadastrado e sem categoria** recebe a da planilha (a prévia diz isso na linha). Categoria que já existe **nunca** é
   trocada: continua valendo "SKU cadastrado não é sobrescrito" (o `UPDATE` só atua em `categoria IS NULL`).
3. Uma importação em que só isso mudaria é válida e pode ser confirmada. O resultado traz `categorias_preenchidas`.

**RN-66 — Motivos opcionais (30/11/2026)**
1. Deixam de exigir texto: estornar leitura, apagar histórico do setor, descartar leitura de código desconhecido, trocar auditor de um setor
   (a migration 062 tira a trava de 10 caracteres de `motivo_substituicao`), reabrir a contagem e devolver para correção (transições da
   máquina de estados). Quem quiser pode escrever o motivo, e ele continua indo para a trilha.
2. Continuam exigindo motivo, por serem irreversíveis: **cancelar** a auditoria (20 caracteres) e **reabrir** uma auditoria finalizada (20).
3. Pausar a contagem e a recontagem (Divergências e Mapeamento) já não exigiam motivo.

**RN-67 — Quem cadastra usuários, e o perfil Ajudante (30/11/2026)**
1. Gestor de Auditoria e Auditor passam a ter `usuario.criar` (exige `npm run seed`). Seguem sem `perfil.gerenciar`.
2. **Ajudante** é um perfil novo: ajuda a bipar. Tem só `auditoria.listar`, `auditoria.contar` e `auditoria.area_concluir`: vê as auditorias em
   que está na equipe e conta (inclui "terminei este setor"). Não cria nem conduz auditoria, não vê divergências nem indicadores, não
   cadastra ninguém. Entra em "Minhas auditorias", como o Auditor, e a equipe o aceita como qualquer participante.
3. **Trava do cadastro** (sem `perfil.gerenciar`): o **Auditor** cadastra **só Ajudante**; o **Gestor de Auditoria** cadastra Auditor ou
   Ajudante. Outro perfil dá `422 PERFIL_NAO_PERMITIDO`. A abrangência (loja ou regional) tem de estar dentro do próprio escopo (RN-35):
   fora dele, `422 ESCOPO_NAO_PERMITIDO`. Sem a trava, o cadastro individual deixaria qualquer um criar um Administrador.
4. Na tela, o Auditor vê o perfil Ajudante já escolhido; o Gestor de Auditoria escolhe entre Auditor e Ajudante. A **importação em massa**
   continua exigindo `usuario.criar` E `perfil.gerenciar`; editar e remover perfis também.

**RN-68 — Apagar todo o histórico de auditorias (30/11/2026)**
1. **Só o Administrador.** Em Auditorias, menu "Mais ações" → "Apagar todo o histórico… (só Administrador)". Apaga **todas** as auditorias, em qualquer
   status (inclusive em andamento), com leituras, saldos, resultados, indicadores, equipes, setores, evidências e notificações delas. Catálogo,
   lojas e usuários não mudam. Não dá para desfazer.
2. **Confirmação:** a tela mostra o tamanho do estrago e exige digitar o **total** de auditorias. O servidor confere o número (`422
   CONFIRMACAO_DIVERGENTE`) e recusa uma segunda exclusão enquanto uma roda (`409 APAGANDO_HISTORICO`).
3. **Em segundo plano:** demora (milhões de linhas em cascata). `DELETE /auditorias/historico` volta `202` e a tela acompanha por `GET
   /auditorias/historico/resumo` (`apagando`, `erro`, `resultado`). É uma transação só, sem limite de tempo de comando: ou apaga tudo, ou nada.
   Enquanto roda, o sistema pode ficar lento. O estado fica na memória da instância do servidor.
4. **Trilha:** `audit_logs` não perde linha e ganha o registro `EXCLUIR` com o que foi apagado. A migration 063 tira só a chave estrangeira de
   `audit_logs.auditoria_id` e abre a exclusão das tabelas imutáveis dentro da transação (`sl.apagando_auditorias`, como a RN-64).
5. Depois do COMMIT: remove os arquivos do storage (saldos, evidências, fotos), refaz a view de divergências e limpa o cache dos painéis.

**RN-69 — Avaliação de desempenho de auditores e gestores (01/12/2026)**
1. **Quem vê:** só Administrador e Diretoria (`desempenho.organizacao_visualizar`), na aba **Equipes** (`/desempenho/organizacao`), que
   passou a ser uma lista única de pessoas, no lugar da lista só de gestores. Somente leitura, com exportação em CSV do que está na tela.
2. **Nota 0–100 e selo** por pessoa: Ótimo (85 a 100), Bom (70 a 84), Regular (50 a 69), Ruim (abaixo de 50). A nota é a média ponderada
   dos critérios, comparados com a **média do grupo do mesmo perfil** no mesmo período (só entra na média quem tem o mínimo de auditorias finalizadas).
   Critério sem dado não vira zero: os pesos dos demais se reajustam.
3. **Auditor:** produtividade 30% (itens por hora — **cada bipagem conta, mesmo do mesmo produto** —, relativa ao grupo: a média vale 75), acuracidade 30% (em unidades, ponderada pela base das auditorias dele, RN-23; 85% ou menos = 0, 99% ou mais =
   100), recontagens 20% (parte dos SKUs das auditorias dele que precisou de recontagem; 0% = 100, 20% ou mais = 0), pontualidade e
   constância 20% (auditorias iniciadas no prazo, entre as concluídas e as atrasadas).
4. **Gestor de Auditoria:** cobertura 30% (auditorias iniciadas no prazo), tempo do ciclo 25% (dias da criação à finalização; 5 ou menos
   = 100, 20 ou mais = 0), resultado das lojas 25% (conformidade em unidades das finalizadas, ponderada pela base (RN-23), mesma escala do auditor), desempenho da
   equipe 20% (nota média dos auditores das auditorias dele). Gestor é quem tem o papel GESTOR na auditoria (RN-37).
5. **Limite assumido:** acuracidade e recontagens são da **auditoria**, não do indivíduo — o esquema não liga o resultado de um item a quem
   o bipou. Por isso valem "nas auditorias em que atuou", como já era em "Meu Desempenho".
   **Ponderação (07/12/2026):** a acuracidade do auditor e o "resultado das lojas" do gestor são a média das acuracidades das auditorias **ponderada por `unidades_base`** (RN-23, mesma conta da Central), não a média simples; a nota de quem atuou em auditorias de tamanhos diferentes pode mudar em relação ao cálculo anterior.
6. **Mínimo de 1 auditoria finalizada** no período (desde 01/12/2026; antes eram 3 auditorias): sem nenhuma finalizada, a pessoa aparece "Em avaliação", sem nota. Auditoria em andamento conta na coluna Auditorias, mas não libera a nota. Quem não teve nenhuma auditoria no período
   não aparece. A variação ("vs. período anterior") e a evolução (6 períodos de mesma duração) recalculam a nota de cada período com as
   regras de hoje. Pesos e faixas: `services/calculo/avaliacaoDesempenho.js`.
7. **Página da pessoa (02/12/2026):** clicar numa pessoa na aba Equipes abre a página dela (`/desempenho/pessoa/:id`), no lugar da gaveta:
   nota e critérios, evolução, **erros de contagem**, desempenho completo e atividade. O **gestor de auditoria também é auditor**: quando
   participa de auditorias como auditor, a página tem duas abas — "Como gestor" e "Como auditor" — cada uma com a própria nota (a de
   auditor usa só as contagens dele, com os mesmos critérios e a mesma média de grupo dos auditores). Erros **da pessoa**: bips estornados
   (leitura negativa que ela lançou), códigos não encontrados (pendentes, vinculados depois ou descartados) e ajustes de quantidade na
   recontagem (com o saldo de unidades a mais e a menos). As **divergências** (falta, sobra, crítica) são da auditoria inteira e aparecem só
   como contexto, nas auditorias em que a pessoa atuou. Na aba do gestor, a equipe dele lista os erros de cada auditor.
8. **Atividade da pessoa:** a página de cada pessoa traz "Atividade no sistema" — o que ela criou, editou, excluiu, estornou, mudou de
   status e exportou no período, lido da trilha (`audit_logs`), com o antes e o depois de cada mudança e o motivo, quando há. A **bipagem
   não entra na trilha** (seriam milhares por auditoria): fica em `auditoria_scans`, imutável, com usuário e horário, e a tela mostra só
   o total bipado. Quem vê: Administrador e Diretoria (`desempenho.organizacao_visualizar`); a tela completa "Auditoria do Sistema"
   segue só do Administrador.

**RN-70 — Leitura recusada pelo aparelho sobe para o gestor (08/12/2026)**
1. Quando o servidor recusa **em definitivo** uma leitura da fila do aparelho (setor apagado enquanto o aparelho estava sem rede, contagem fechada, setor concluído), o aparelho **não a descarta sozinho**: sobe a leitura para o servidor (`POST /auditorias/:id/contagem/leituras-recusadas`) como **pendência**, com o código, a quantidade, a hora da leitura, o nome do setor que ele conhecia e o motivo da recusa. O usuário é o do token, nunca do corpo; é idempotente por `client_uuid` (como a RN-09). Auditoria `FINALIZADA` ou `CANCELADA` responde `409 AUDITORIA_ENCERRADA` e o aparelho pode descartar a fila.
2. **Quem decide:** quem tem `auditoria.analisar` ou `auditoria.finalizar_contagem` e acesso à auditoria. Lista as recusadas e, para cada uma, **vincula a um setor existente** ou **descarta** com motivo de **10 caracteres ou mais**. Vincular grava uma leitura normal, pelo mesmo caminho do lote (resolve o código, soma no setor, RN-09/RN-11), **com a autoria de quem bipou**; exige a contagem aberta (`409 CONTAGEM_NAO_ABERTA` — descarte, ou retome a contagem) e setor não concluído. Nenhuma leitura gravada é alterada ou apagada (RN-13).
3. **Bloqueio:** enquanto houver recusada **ABERTA**, `Finalizar a contagem` e `Finalizar auditoria` respondem `422 PENDENCIAS` com `LEITURAS_RECUSADAS` na lista (`detalhes.total`), junto das demais faltas (RN-14, RN-30). Resolvida ou descartada, deixa de bloquear.
4. **Trilha:** o envio (`CRIAR`) e cada decisão (`ATUALIZAR`, com o estado, o setor ou o motivo, e quem bipou) vão para `audit_logs`; a pendência guarda quem resolveu, quando e como.
5. **Contagem cega (RN-07):** as respostas trazem só o que o aparelho leu (código, quantidade, setor, motivo): nunca saldo, custo ou divergência.

**RN-71 — Uma pessoa só conduz e conta a auditoria (08/12/2026)**
1. **Decisão do produto:** a auditoria pode ser feita por **um usuário só**, Gestor de Auditoria ou Auditor: criar, importar o saldo, agendar, iniciar, contar (setores livres ou atribuídos), finalizar a contagem, corrigir quantidades e finalizar a auditoria, sem outra pessoa.
2. **Como:** "quem conta" continua sendo participante ativo com papel `AUDITOR`; a guarda (`SEM_AUDITOR`, RN-05) não mudou, só a mensagem: "Inclua ao menos uma pessoa que conte na equipe (pode ser você)". `POST /auditorias` aceita `conduzir_sozinho: true`: quem cria entra na equipe como `GESTOR` (como sempre) **e** como `AUDITOR`, e a auditoria já nasce `AGENDADA`. Quem criou sem isso pode se incluir depois em "Gerenciar equipe" (RN-58). No assistente "Nova auditoria", o passo Equipe traz "Eu mesmo conduzo a contagem", marcado por padrão para quem tem `auditoria.contar` **enquanto nenhum outro auditor foi escolhido**: ao escolher outro auditor a caixa desmarca (pode ser remarcada), para que quem só monta uma equipe não entre nela como auditor sem querer. O botão "Eu conto" do guia só aparece quando ninguém conta; com outro auditor presente, quem quer se incluir usa "Gerenciar equipe". Se a criação falhar com `PAPEL_INVALIDO_GESTOR_LOJA` com a caixa marcada, a tela manda desmarcá-la.
3. **Sem ampliar permissão:** exige `auditoria.contar` (senão `422 SEM_PERMISSAO_CONTAR`) e passa pelas mesmas regras de equipe: Gestor de Loja só como Responsável (`PAPEL_INVALIDO_GESTOR_LOJA`) e RN-36 (não audita a própria loja). A contagem cega (RN-07) segue pelo perfil: o **Auditor** sozinho continua cego (nenhuma resposta de contagem ou de scan traz saldo, custo ou preço), mas o **Gestor de Auditoria** que conduz sozinho **não tem contagem cega**: vê o saldo enquanto conta, como já via antes.
4. **Trilha:** a criação grava os dois vínculos em `audit_logs`; quem se inclui ao criar não recebe aviso de "você foi escalado".
5. **Desempenho e Equipes:** quem tem os dois vínculos (`GESTOR` e `AUDITOR`) é creditado **uma vez, como auditor**: em "Meu Desempenho" a auditoria, o tempo e os scans da sessão entram uma só vez (o vínculo de `GESTOR` só vale quando a pessoa não conta nessa auditoria); em Equipes só o vínculo `AUDITOR` avalia a pessoa e, nos cartões de gestor, ela conta como um auditor, sem duplicar auditorias.
