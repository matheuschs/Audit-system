# Importação em massa de lojas

Aba **Lojas**, perfil **Administrador**. Permite cadastrar dezenas ou
centenas de unidades de uma vez, a partir de uma planilha, em vez de uma
por uma pela tela de cadastro individual — e também **atualizar** lojas já
cadastradas com os dados da planilha (por exemplo, a planilha comercial de
lojas ou a planilha de PDVs da rede).

## Visão geral do fluxo

```
Arquivo → Mapeamento → Revisão → Confirmação → Resultado
```

Nenhuma loja é criada nem alterada antes da confirmação explícita na etapa
de Revisão. A etapa de Revisão é obrigatória: o Administrador vê o que o
sistema entendeu de cada linha (incluindo a Regional/Marca resolvida e se a
linha vai criar uma loja **Nova** ou **Atualizar** uma existente), corrige o
que precisar, e só então confirma o lote.

## Formatos e limite

- Formatos aceitos: `.csv` e `.xlsx`. `.xls` (Excel 97-2003) é recusado com
  uma mensagem específica.
- Limite: `LOJA_IMPORTACAO_MAX_LINHAS` (padrão 1000, variável de ambiente).
  A confirmação processa cada linha em sua própria transação, de forma
  síncrona, dentro da mesma requisição HTTP — sem job nem fila nesta
  primeira versão.
- Uma sessão de importação (upload até a confirmação) expira em 24 horas.
  Sessões vencidas são limpas automaticamente no próximo upload.

## Colunas reconhecidas

A única coluna que a **planilha** precisa ter é o Código da loja — uma
planilha que só atualiza lojas existentes (como a comercial, que não traz
nome nem responsável) é válida. As colunas marcadas "Para loja nova" são
cobradas **por linha**, só quando o código ainda não existe no cadastro.

| Coluna | Obrigatória | Sinônimos reconhecidos |
|---|---|---|
| Código da loja | Sim | Código, Código da Loja, Código VD, VD, Código Filial, ID Loja, ID PDV |
| Nome da loja | Para loja nova | Nome, Razão Social, Nome da Loja, Loja |
| Responsável da loja | Para loja nova (nome do líder, texto livre) | Líder Responsável, Líder, Responsável, Responsável da Loja |
| UF | Para loja nova (sigla de 2 letras, ou o nome do estado por extenso, que vira sigla) | Estado, Sigla Estado |
| Nome fantasia | Não | Fantasia |
| CNPJ | Não (se informado, precisa ser válido e único) | — |
| Regional | Não (se informada, precisa existir no cadastro — a importação nunca cria Regional) | Região, Área, GRVO |
| Marca | Não (se informada, precisa existir no cadastro) | Bandeira, Rede |
| Cidade | Não | Município |
| Endereço | Não | Logradouro, Endereço Completo |
| CEP | Não (8 dígitos, com ou sem traço) | — |
| Tipo | Não (`PROPRIA`, `FRANQUIA`, `QUIOSQUE`, `CD`, `OUTRO`) | Tipo de Loja |
| Status | Não (`ATIVA`, `INATIVA`, `EM_IMPLANTACAO`, `ENCERRADA`; padrão `ATIVA` na criação) | Situação |
| Ativa (sim/não) | Não — usada como status quando a coluna Status não vem | Ativo, Ativa |
| Fuso horário | Não (padrão `America/Sao_Paulo`) | Timezone, Fuso |
| Observações | Não | Obs, Notas, Comentários |

**Dados comerciais** (planilha de lojas), todos opcionais: Código CP, Canal,
Classificação, GVO, Telefone, E-mail da loja, Novo e-mail, Gerente híbrido,
Multiplicadora e as características sim/não — Tem gerente, Gerente HUB,
Multicanal, Novos cálculos gerente HUB, Multi líder, Multi serviços.

**Dados do PDV** (planilha `dim_pdv`), todos opcionais: Gerente (nome), Líder
PAB, Latitude, Longitude, Grupo (PDV) e as marcações sim/não Supervisor multicanal,
Gerente multicanal, Multi líder (PDV), Multi serviços (PDV), Ativo (PDV).

Além dos sinônimos, **o próprio rótulo de cada campo** (o cabeçalho que a
planilha-modelo escreve, como "Ativa (sim/não)") é reconhecido — reimportar
o modelo baixado do sistema não perde nenhuma coluna. Colunas não
reconhecidas são ignoradas, com aviso.

Campos sim/não aceitam as grafias comuns (sim/não, s/n, 1/0, x,
verdadeiro/falso…); um valor que não seja nenhuma delas, ou uma
latitude/longitude fora da faixa, vira **aviso** e o valor é ignorado — a
linha segue. Texto acima do tamanho máximo do campo é **erro**.

### Planilha de PDVs

A planilha de PDVs é reconhecida pela coluna `id_pdv`. Nela, algumas
colunas têm o mesmo nome da planilha de lojas mas guardam outra informação,
e vão para o campo próprio do PDV: `gerente` → Gerente (nome), `grupo` →
Grupo (PDV), `e_multi_lider`/`e_multi_servicos`/`ativo` → as versões
"(PDV)". `cidade` e `estado` dessa planilha são ignorados (vêm sem acento e
por extenso; a sigla e a planilha de lojas já trazem o dado). Onde as duas
planilhas divergem, os dois valores ficam guardados lado a lado no cadastro.

## Mapeamento de colunas

O sistema sugere automaticamente o mapeamento a partir dos sinônimos
conhecidos. A tela de Mapeamento mostra o cabeçalho real da planilha, uma
amostra de valores e o campo do sistema sugerido — sempre editável antes de
avançar. O mapeamento não depende da ordem das colunas.

## Identificador único

`codigo_loja` é a chave de negócio — não o nome. É o campo usado para
detectar duplicidade, tanto dentro da própria planilha quanto contra o
cadastro já existente. Duas lojas não podem ter o mesmo código (índice
único `lojas_codigo_uk`, entre lojas vivas).

## Resolução de Regional e Marca

Regional e Marca nunca são texto livre persistido: são resolvidas contra o
cadastro real (tabelas `regionais`/`marcas`) por `casarUnico`
(`backend/src/services/importacao/casarTextoLivre.js`, a mesma função que
a importação de usuários usa para resolver Loja/Regional).

Ordem de decisão, por campo:

1. Código exato de um registro cadastrado — decide sozinho, mesmo que o
   nome de outro registro também bata por coincidência.
2. Nome exato de um único registro cadastrado.
3. Mais de um registro bate → **ambíguo**, aviso; a linha fica em `REVISAR`.
4. Nenhum registro bate → **não encontrado**, aviso; a linha fica em `REVISAR`.

A importação **nunca cria** Regional ou Marca nova. Uma linha em `REVISAR`
por esse motivo oferece, na tela, um `<select>` real populado pelo
cadastro — nunca um campo de texto livre, nunca uma criação automática. O
modelo de planilha (`modelo-importacao-lojas.xlsx`) inclui abas "Regionais
disponíveis" e "Marcas disponíveis" com os códigos e nomes reais, para que
a pessoa preenchendo a planilha saiba o que digitar.

## Situação de cada linha na Revisão

| Situação na tela | O que acontece ao confirmar |
|---|---|
| **Nova** | Código ainda não cadastrado e linha completa — a loja é criada. |
| **Atualizar** | Código já cadastrado — a loja existente é atualizada com os campos **preenchidos** na planilha. |
| **Revisar** | Regional ou Marca ambígua/não encontrada — só grava depois que a pessoa escolhe o registro certo no `<select>`. |
| **Erro** | Campo inválido (CNPJ, CEP, tipo, status, texto longo demais) ou, para loja nova, nome/UF/responsável faltando — não grava. |
| **Duplicado na planilha** | Código ou CNPJ repetido no arquivo — a primeira ocorrência segue, as repetições não gravam. |
| **CNPJ em uso** | Código novo, mas o CNPJ já pertence a outra loja — não grava. |

## Duplicidades e atualização

- **Dentro da planilha**: código ou CNPJ repetido — a primeira ocorrência
  segue válida, as repetições ficam marcadas como "Duplicado na planilha".
- **Código já cadastrado**: a linha **atualiza** a loja existente. Campo
  vazio na planilha não apaga nada do cadastro; nome, UF e responsável não
  precisam ser repetidos. Uma UF ilegível numa loja existente vira aviso e a
  loja mantém a UF atual. A atualização não pode deixar a loja mais
  incompleta nem ativá-la incompleta (mesma regra do cadastro individual).
- **CNPJ de outra loja**: o CNPJ da própria loja que está sendo atualizada
  não é conflito; o de outra loja impede a linha ("CNPJ em uso").
- A confirmação **revalida tudo de novo**, contra o estado atual do
  banco — a prévia nunca é o que decide. Um código cadastrado por outra
  requisição entre a análise e a confirmação vira "já existe", nunca
  duplica — e uma linha revisada como **Nova** cujo código passou a existir
  nesse meio-tempo **não** sobrescreve a loja de outra pessoa: só atualiza o
  que foi revisado como "Atualizar".

## Responsável da loja

O responsável da loja é o **nome do líder** (campo `lider_responsavel`,
texto livre) — não um usuário do sistema. É obrigatório para loja nova na
importação e para toda loja criada ou editada como Ativa no cadastro
individual; uma linha que só atualiza loja existente pode vir sem ele.

## Backend

### Endpoints (`backend/src/routes/cadastros.routes.js`, dentro do `lojasRouter`)

```
GET  /lojas/importacoes/modelo
POST /lojas/importacoes
POST /lojas/importacoes/:importacaoId/analisar
POST /lojas/importacoes/:importacaoId/validar
POST /lojas/importacoes/:importacaoId/confirmar
GET  /lojas/importacoes/:importacaoId
GET  /lojas/importacoes/:importacaoId/relatorio
```

Todos exigem **uma única** permissão, `loja.importar` — diferente da
importação de usuários, loja não tem o problema de "a importação concede
perfil", então não há necessidade de exigir uma segunda permissão.

### Services

- `services/cadastro/importacao/colunasLoja.js` — colunas aceitas,
  sinônimos, resolução de mapeamento.
- `services/cadastro/importacao/validadorLinhasLoja.js` — validação por
  linha, resolução de Regional/Marca, confronto com o banco em lote.
- `services/cadastro/importacao/importacaoLojaService.js` — orquestração
  das quatro fases (`receber`, `analisar`, `validar`, `confirmar`).
- `services/cadastro/importacao/modeloImportacaoLoja.js` — gera a
  planilha modelo (`modelo-importacao-lojas.xlsx`).
- `services/cadastro/importacao/relatorioImportacaoLoja.js` — gera a
  planilha de linhas não importadas.
- `services/importacao/casarTextoLivre.js` — resolução de texto livre
  contra cadastro real, compartilhada com a importação de usuários.
- `utils/uf.js` — lista de UFs válidas, compartilhada com o cadastro
  individual.

### Reaproveitamento do cadastro individual

A importação **não duplica** a lógica de cadastro de loja. Cada linha
**Nova** passa por `lojaService.criar` — a mesma função que `POST /lojas`
(cadastro individual) chama; cada linha **Atualizar** passa por
`lojaService.atualizar` (com `origem: 'IMPORTACAO'`), a mesma da edição
individual. Validação de unicidade/CNPJ, completude da loja ativa e trilha
de auditoria da loja individual: um só lugar.

### Transação e resiliência parcial

`lojaService.criar`/`atualizar` já abrem a própria transação — chamá-los em
loop dá o isolamento por linha sem esforço extra: uma linha inválida ou uma
corrida perdida contra o índice único do Postgres não desfaz as demais. O
resultado por linha (`CRIADA`/`ATUALIZADA`/`JA_EXISTE`/`IGNORADA`/`FALHOU`)
é devolvido junto do resumo; a importação termina `CONCLUIDA`, ou
`CONCLUIDA_PARCIAL` quando houve linha ignorada ou com falha. O relatório
de linhas não importadas lista tudo o que não foi criado nem atualizado.

### Auditoria

Uma entrada agregada em `audit_logs` por confirmação (`entidade:
loja_importacoes`), com arquivo, hash, contagens de criados/atualizados/
ignorados/falhas. Cada loja criada ou atualizada também tem sua própria
entrada em `audit_logs` (a mesma que o cadastro individual gera).

## Segurança

- Extensão, MIME e tamanho do arquivo validados no upload
  (`middlewares/upload.js`, reaproveitado das demais importações).
- Nenhuma fórmula de planilha é executada — o parser XLSX usa apenas o
  valor já calculado da célula.
- Toda validação de negócio (duplicidade, permissão, UF, CNPJ, Regional,
  Marca) é refeita no backend na confirmação — o frontend nunca é a única
  barreira.
- Uma sessão de importação só pode ser vista, analisada ou confirmada pelo
  próprio autor do upload.

## Frontend

- Botão "Importar lojas" na página `Lojas`, visível só para quem tem
  `loja.importar` — mesma checagem do backend.
- Página dedicada (`/lojas/importar`, não modal): existe passo de
  mapeamento e a revisão pode ter centenas de linhas.
- `frontend/src/pages/lojas/ImportarLojasPage.js` — os quatro passos.
- `frontend/src/services/api/cadastroApi.js` (`importacaoLojas`) —
  cliente HTTP, upload via XMLHttpRequest para progresso real.
- Estado da revisão (seleção, resolução manual de Regional/Marca, edição
  de linha — inclusive o Responsável da loja —, exclusão de linha) vive em
  memória da página durante toda a sessão de importação. Linhas em Erro,
  Duplicado na planilha e CNPJ em uso começam desmarcadas e não podem ser
  selecionadas.
- Responsivo: tabela densa no desktop; em telas ≤720px cada linha vira um
  cartão.

## Reflexo imediato no restante do sistema

`GET /lojas` (usado pela própria página de Lojas, pelo select de Loja em
`/auditorias/nova` e por qualquer outro filtro/select que consuma o mesmo
cadastro) não tem cache — cada montagem de tela busca a lista atual. Uma
loja criada pela importação aparece nessas telas na primeira consulta
seguinte, sem qualquer reinício do sistema.

## Limitações conhecidas

- Processamento em processo único, síncrono. Um restart do servidor
  durante a confirmação interrompe o lote; lojas já criadas até aquele
  ponto permanecem.
- A atualização em massa só **acrescenta ou substitui** valores: um campo
  vazio na planilha nunca limpa o que já está no cadastro. Para apagar um
  valor de uma loja existente, use a edição individual.
- A planilha-modelo e o texto de ajuda da aba "Instruções" ainda dizem que
  um código já cadastrado "é apenas informado (a loja existente não é
  alterada)" — isso ficou desatualizado em relação ao comportamento acima.
