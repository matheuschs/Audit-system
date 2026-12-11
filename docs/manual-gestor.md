# Manual do Gestor

Este guia é para quem planeja, acompanha e decide sobre auditorias no StockLens: o **Gestor
de Auditoria** (conduz a auditoria de ponta a ponta, em uma ou mais lojas/regionais) e o
**Gestor da Loja** (acompanha a auditoria da própria loja). Ao longo deste manual, as ações que só
um dos perfis pode fazer estão marcadas explicitamente.

> **Desde 18/11/2026 não há justificativa da loja, evidência nem aprovação.** O fluxo é: contagem →
> recontagem (quantas forem precisas) → **Finalizar auditoria**. Quem finaliza é o Gestor de
> Auditoria ou o próprio Auditor, com um botão só. Justificativas, evidências e aprovações das
> auditorias antigas continuam guardadas, só para consulta.

Por padrão:

| | Gestor de Auditoria | Gestor da Loja |
|---|---|---|
| Cria, agenda, importa saldo, inicia e cancela auditorias | sim | não |
| Acompanha a contagem, pausa, resolve pendências de leitura | sim | não |
| Enxerga a auditoria | desde a criação, nas lojas/regionais do seu escopo | só da(s) própria(s) loja(s); o resultado aparece na tela depois que a contagem fecha |
| Gera recontagem, edita quantidade, confirma item sem consenso | sim | não |
| Finaliza a auditoria | sim (o Auditor também) | não |
| Vê o dashboard executivo e os rankings da rede | sim | sim (para relatório) — exportar arquivo é permissão separada |

Existe ainda o **Gestor Regional**, que acompanha as lojas da própria regional: vê indicadores,
agenda e a equipe da regional — mas não cria nem conduz auditoria, não conta, não finaliza e não
mexe em cadastro (isso continua com o Gestor de Auditoria). Até 18/11/2026 ele também aprovava
etapas de encerramento e avaliava justificativas; isso saiu do sistema. A **Diretoria** tem leitura
da rede inteira: Central, indicadores, rankings, relatórios, agenda e a navegação Gestor → Equipe →
Auditor em **Equipes**.

## 0. Onde fica cada coisa

O sistema abre direto na **Central de Auditoria**. O menu lateral mostra todas as seções de uma
vez (cada perfil vê só o que pode usar):

- **Central de Auditoria** e **Alertas** (a fila do que precisa de ação hoje — o número ao lado do
  item é o total de pendências) no topo.
- **Operação:** Auditorias, Agenda e Conformidade.
- **Análises:** Indicadores e Equipes (para o Gestor da Loja, "Desempenho da Equipe").
- **Cadastros** (Lojas, Regionais, Marcas, Produtos, Usuários) e **Administração** (Auditoria do
  Sistema, Configurações — só para o Administrador).

## 1. Criar e agendar uma auditoria

*Gestor de Auditoria.* Em **Auditorias → Nova auditoria** (ou pelo botão da **Agenda**), um
assistente de quatro passos:

1. **Dados gerais** — loja, tipo (Geral, Parcial, Cíclica ou Dirigida; na Cíclica, a categoria) e
   data prevista. Não há horário previsto: início e término são registrados sozinhos, quando
   acontecem.
2. **Escopo** — descrição, observações e, se quiser, os **setores**. Toda auditoria é contada por
   setores — **não existe contagem da loja inteira**: o total da loja é a soma dos setores. O
   setor tem um **nome só**, livre (qualquer caractere, sem limite de tamanho). Cadastrar setores aqui é
   opcional: a equipe (auditores e gestor) também cria setores no dia, na própria auditoria.
3. **Equipe** — marque os auditores (com busca por nome) e, se quiser contar você mesmo, deixe marcado
   **Eu mesmo conduzo a contagem** (uma pessoa só pode fazer a auditoria inteira). A caixa vem marcada enquanto você não escolhe outro auditor; ao escolher alguém ela desmarca (marque de novo se quiser contar junto). **Atenção:** o Gestor que conduz sozinho **não tem contagem cega** — vê o saldo enquanto conta, como já vê hoje; o Auditor que conduz sozinho continua cego ao saldo. Não há auditor por
   setor: qualquer pessoa da equipe conta em qualquer setor, em qualquer ordem.
4. **Confirmação** — revise tudo antes de criar.

Quem cria a auditoria já entra nela como **Gestor**. Com loja, data e **pelo menos uma pessoa que conte** (pode ser você), a
auditoria já nasce **AGENDADA**; sem ninguém que conte, nasce em **RASCUNHO** — dá para importar o saldo
mesmo assim, mas a contagem só pode começar depois que alguém da equipe contar (no guia, "Eu conto"; o botão só aparece quando ninguém conta — com outro auditor na equipe, use "Gerenciar equipe" para se incluir).

### O guia "Próximos passos"

Na tela da auditoria, quem conduz (Administrador / Gestor de Auditoria) vê o card **Próximos
passos**: áreas → equipe → agendar → iniciar → finalizar contagem → importar saldo → divergências
→ finalizar a auditoria. Nas auditorias com setores livres, os passos de áreas e equipe não
aparecem. O passo atual fica em destaque, com o botão que o executa, e o card ou botão
correspondente ganha contorno na própria tela.

"Feito" vem do estado real da auditoria, com uma exceção: as áreas (nas auditorias antigas). Como não existe um "terminei
de cadastrar áreas" natural, o sinal é o botão **Áreas prontas** (ou **Contar a loja inteira**,
quando a auditoria não usa áreas; **Dividir em áreas** liga a divisão). Esse sinal fica guardado
no navegador de quem clicou.

> **Auditorias com setores livres.** Nas criadas assim, o detalhe da auditoria não tem pop-up
> de áreas: o cartão **Setores** mostra, para cada setor (pelo nome dele, livre; ou a **caixa**, qualquer identificação), quem já bipou nele e o
> andamento. **Adicionar setor**, o lápis (corrigir o nome) e a lixeira (apagar o setor ou a caixa,
> com tudo o que foi bipado nele) valem até a auditoria sair da análise — para você e para os auditores. Antes de
> começar, **Sugerir auditores** indica quem fica com cada setor, mas isso não prende ninguém. As
> auditorias antigas seguem no modelo anterior descrito neste parágrafo.

Enquanto a auditoria está em preparação, o card **Áreas de contagem** fica logo abaixo de
Progresso/Equipe, para cadastrar as áreas. A ordem em que os setores serão contados pode ser
ajustada em **Setores → Reordenar setores** (só antes de a contagem começar).

## 2. Montar a equipe

Na tela da auditoria, em **Gerenciar equipe**, adicione cada participante com seu papel (Gestor,
Responsável da loja, Auditor ou Observador) e, se a auditoria usa áreas, a área dele. A tela permite
mudar a equipe até a contagem em andamento; depois disso o botão vira **Ver equipe**.

Em auditoria com **setores livres**, a equipe é uma só: qualquer auditor dela conta em qualquer
setor, e quem faltar não precisa ser trocado — os colegas assumem o setor bipando nele. Você
também pode bipar: pela lista de **Setores**, como qualquer auditor; suas leituras aparecem
marcadas como **(Gestor)**.

**Quem tem o perfil Gestor da Loja só entra na equipe como Responsável da loja** — de qualquer
loja. O perfil não conta (a loja acompanha, não confere o próprio estoque), então a tela já
seleciona e trava esse papel ao escolher a pessoa. Além disso, continua valendo o controle contra
autoauditoria (configurável pelo administrador, ligado por padrão): quem responde pela loja não
pode ser auditor dela.

## 3. Importar o saldo (snapshot)

*Gestor de Auditoria, antes de iniciar a contagem.* O saldo **precisa estar importado para iniciar**: é ele
que define o que o aparelho baixa e o que é esperado. Importe depois de criar a auditoria e inicie em seguida;
até iniciar, dá para reimportar (cada importação gera uma nova versão). Ao iniciar, o saldo é congelado e não
pode mais ser trocado. Em **Importar saldo**, o processo tem quatro passos:

1. **Arquivo** — envie o CSV ou XLSX do ERP. O arquivo original fica guardado com hash de
   integridade, como prova da origem do saldo auditado.
2. **Mapeamento** — o sistema sugere para onde vai cada coluna do arquivo, mas quem confirma é
   você. A tela mostra uma amostra real das linhas ao lado de cada escolha, exatamente para você
   não mapear, por exemplo, "Total a Custo" como quantidade sem perceber. Código do produto e
   quantidade são obrigatórios; os demais campos (descrição, custo, preço, estoque mínimo/máximo)
   são opcionais — nada do arquivo é descartado, mesmo o que não for mapeado.
3. **Validação** — o sistema mostra quantas linhas foram lidas, quantas são válidas, quantas
   foram **ignoradas por não terem saldo** e lista os erros e avisos. O arquivo do ERP costuma
   trazer o cadastro inteiro: SKU com quantidade zero ou negativa **não entra na auditoria** e não
   gera erro nem aviso — só aparece no contador "Ignoradas (sem saldo)". Erros bloqueantes
   (quantidade ilegível, código vazio ou duplicado) impedem aplicar; avisos (produto não
   cadastrado, custo ou preço zerado) não impedem, mas vale conferir.
4. **Conclusão** — ao aplicar, o sistema cria o snapshot (o saldo teórico desta auditoria) e a
   auditoria passa para **PREPARANDO** (também a partir de RASCUNHO). Reimportar antes de iniciar
   a contagem substitui por uma nova versão; o snapshot **só fica congelado de vez quando a
   contagem começa** — dali em diante, nem uma reimportação altera mais o que já foi congelado.

Produto do arquivo sem cadastro é, por padrão, criado automaticamente como inativo para revisão
posterior — bloquear a auditoria por causa de um cadastro incompleto seria pior (esse
comportamento é configurável pelo administrador).

**EAN na coluna do código.** Quando o arquivo traz na coluna do código um EAN de 14 dígitos que
começa com zero (ou de 13, se o Excel comeu o zero) e o dígito verificador confere, o sistema tira o
zero e usa os 13 dígitos. Se o código não está no cadastro da loja mas o código de barras está, a
linha é associada ao produto já cadastrado, com um aviso, em vez de criar outro produto.

### Importar o catálogo de produtos

*Gestor de Auditoria e Administrador.* O saldo acima é o de uma auditoria (de uma loja); o catálogo é **um só
para todas as lojas**. Em **Produtos**, toque em **Importar SKUs** — a planilha vale para a rede toda, sem
escolher a loja e sem repetir a importação loja por loja. A **planilha padrão** é a mesma do saldo:
um único arquivo serve para as duas importações. É preciso ter pelo menos as colunas **SKU** e
**Nome do produto**. Todos os produtos da planilha entram no catálogo, inclusive os com estoque zero
ou negativo; quem filtra só o estoque positivo é a importação de saldo da auditoria. O saldo em si
não é gravado aqui.

Antes de gravar, a prévia mostra a situação de cada linha, e nada entra até **Confirmar importação**:

| Situação | O que acontece |
|---|---|
| Novo | O produto é criado. |
| Completa provisório | O produto criado pela importação de saldo ganha nome, EAN e categoria, e é ativado. |
| Ganha código de barras | O SKU já existe e não tinha esse EAN: só o código de barras entra. |
| Já existe | Nada muda: um SKU cadastrado nunca é sobrescrito. Para mudar, edite o produto pela tela. A única exceção é a categoria: se o produto está **sem categoria** e a planilha traz uma, ela é preenchida (nunca troca uma categoria existente). |
| Erro | A linha fica de fora, mas não impede as outras. Corrija e importe de novo. |

**Categoria.** A coluna **Categoria** (ou Seção, Departamento, Grupo) é lida. No relatório de saldo do ERP
ela vem na coluna **Quebra 2**, como "Seção: 3 - PERFUMARIA": o sistema guarda só o nome (**PERFUMARIA**), e
"SEM SECAO" e as seções desativadas no ERP (como "DESATIVADA" e "GIFTS (DESATIVADO)") ficam sem
categoria. O nome sempre é gravado em maiúsculas.

A regra do **EAN na coluna do código** vale aqui também: o produto fica com os 13 dígitos como SKU e
como código de barras. Se esse EAN já é de outro produto, a linha conta como "Já existe". Se o EAN
ainda não está no catálogo, nasce um produto novo com ele como SKU — portanto, se o cadastro
usa SKU curta, confira a prévia antes de confirmar. Já um EAN informado na coluna **EAN/GTIN** que
pertence a outro produto dá **Erro**.

### Apagar todas as SKUs do catálogo

*Somente o Administrador.* Em **Produtos**, no menu **⋮ Mais ações do catálogo**, **Apagar todas as SKUs**
retira o catálogo inteiro (todas as lojas), e a confirmação pede o **total de SKUs digitado**. As
auditorias já realizadas continuam com seus dados, e a planilha pode ser importada de novo. Até lá, os
códigos bipados não são reconhecidos. O sistema recusa enquanto houver auditoria de qualquer loja entre
a importação do saldo e a finalização; finalize ou cancele antes.

### A tela de Produtos

Os quatro cartões do topo mostram o catálogo: total de SKUs, com e sem código de barras e **provisórios**
(SKUs que uma importação de saldo criou só com código e descrição). Clique em "Sem código de barras" ou
"Provisórios" para filtrar a lista. A **quantidade** de cada produto não aparece aqui: o saldo entra na
importação de cada auditoria.

## 4. Iniciar a contagem

Com o snapshot pronto e pelo menos um auditor na equipe (nas auditorias antigas por setores
atribuídos, **todo setor precisa ter auditor**; com setores livres, dá para começar até sem nenhum
setor cadastrado), toque em **Iniciar contagem** — que também aparece logo ao concluir a
importação do saldo. Esse é o momento em
que o sistema **congela o saldo e os parâmetros vigentes** (faixas de criticidade, tolerâncias,
número de contagens, regras de aprovação) dentro desta auditoria — mudar um parâmetro global
depois não altera mais o resultado desta auditoria específica. É por isso que a confirmação
avisa: depois disso não dá para voltar atrás no saldo importado.

## 5. Acompanhar o progresso

Na tela da auditoria, a seção **Contagem** mostra o agregado — SKUs contados de quanto era
esperado, quantas leituras, quantos itens fora do saldo, quantas pendências de código não
identificado — e quanto cada auditor bipou. Não mostra saldo esperado por produto: a contagem
cega vale também para quem gerencia. Os quadros de snapshot, contagem, checklist e informações
gerais são visão de gestão — quem tem só o perfil Auditor não os vê na tela da auditoria.

Durante a contagem, **Contar** (sempre à vista, logo abaixo do guia) leva à bipagem — ou, quando a
auditoria usa setores, à mesma lista de **Setores** que os auditores veem, onde você também conta, com o progresso de cada setor (pendente, em contagem, concluído) e o botão
**Voltar à auditoria**. Nas auditorias antigas, os auditores finalizam
setor por setor, na ordem da lista.

Com **setores livres**, cada pessoa termina a sua parte em qualquer ordem; um setor em que várias
pessoas bipam só fica concluído quando **todas** terminam, e setor concluído não aceita mais
leitura. Na tela de bipagem, a lista mostra em que setor e quem bipou cada leitura, e **Apagar
histórico** desfaz as leituras do setor — as suas, ou as de todos, marcando a opção (só gestor).

**Pausa.** O auditor pausa só a si mesmo (o tempo parado sai do desempenho dele). A pausa da
auditoria inteira é sua: **Mais ações → Pausar a auditoria inteira**. Enquanto ela vale, a tela não
aceita novas leituras e as já feitas ficam guardadas nos aparelhos; **Retomar a auditoria** libera. O Auditor não
tem mais esse botão.

**Terminar com setor aberto.** Ao tocar em **Finalizar contagem** com algum setor ainda aberto, a
tela lista quais são e pede confirmação: eles são fechados como estão, o que não foi contado fica
como falta, e isso fica registrado na trilha. Na tela da auditoria, esse botão só libera a partir do
dia previsto. Antes de finalizar, o sistema exige que este aparelho não tenha leituras na fila.

### Produto sem SKU bipado

Quando um auditor bipa um código que não está no cadastro da loja, **nada trava a bipagem dele**: a
leitura fica registrada e aparece em **Códigos não identificados**, sem foto nem observação (elas não
são mais pedidas). Atenção: a notificação "Produto sem SKU bipado" não é mais enviada sozinha — acompanhe
a fila de pendências. Se houver sugestão de produto vinda de uma leitura antiga, **Confirmar sugestão**
vincula numa ação; ela só vale depois disso. As outras saídas:
**Vincular a um produto** (o SKU existe com outro código), **Cadastrar SKU** (o produto falta no
catálogo da loja — o cadastro e o vínculo saem numa ação só) ou **Descartar** com justificativa.

### Leituras recusadas pelo aparelho

Se um auditor bipou sem rede e, quando a conexão voltou, o servidor não pôde aceitar a leitura (o
setor foi apagado, a contagem fechou ou o setor foi concluído), o aparelho não a descarta: ela sobe
como **pendência** na tela da auditoria, com o código, a quantidade, a hora e o motivo da recusa.
Você decide: **Vincular a um setor** (a leitura é gravada com o nome de quem bipou; precisa da
contagem aberta e do setor não concluído) ou **Descartar**, com motivo de pelo menos 10 caracteres.
Enquanto houver pendência aberta, **Finalizar a contagem** e **Finalizar auditoria** ficam
bloqueados (RN-70).

Com setores livres, você pode finalizar a contagem com códigos nessa fila; eles só precisam ser
resolvidos antes de fechar a auditoria. Nas auditorias antigas, por padrão, os códigos sem tratativa
impedem finalizar a contagem.

## 6. Quando a contagem fecha

*Gestor de Auditoria.* Ao encerrar a contagem, o sistema apura o resultado automaticamente, no
mesmo instante:

- **Nenhum item divergente** → a auditoria segue direto para análise.
- **Há itens divergentes** → por padrão, uma segunda contagem é gerada automaticamente, só com
  os itens divergentes (incluindo os "não localizados" e os "inesperados"), também cega — o
  auditor não vê nem o saldo do sistema nem o que ele mesmo contou antes.
- Se a recontagem automática estiver desligada nos parâmetros, o sistema **para e espera** um
  gestor decidir, na tela **Divergências**, entre **Gerar recontagem** e **Aceitar apuração** — essa
  pausa é proposital: existe uma escolha real ali, e ela não é do sistema. Com o saldo importado,
  também dá para seguir direto para **Finalizar auditoria** (seção 9), sem passar pela análise.

**Recontagem por edição (setores livres).** Nessas auditorias **não há segunda rodada de
bipagem**: encerrar a contagem leva a auditoria às divergências (ou direto à análise, se não houver
nenhuma). Na tela **Divergências** — que os auditores também passam a ver — cada SKU mostra saldo,
lido e divergência; **clicar na linha** abre direto o **Editar quantidade** (a conta completa fica em **Ver cálculo completo**) e grava a quantidade certa,
com motivo opcional, e a divergência é recalculada na hora. As leituras não mudam: a edição fica
registrada ao lado delas (quem, quando, de quanto para quanto) e aparece no detalhe do item. Vale
de **Contagem finalizada** até **Em análise**. Terminada a correção, **Finalizar auditoria** (no alto
da tela de divergências) leva ao encerramento; **Aceitar apuração** continua existindo e só passa a
auditoria para a análise, de onde ela também é finalizada.

**Mapeamento.** Assim que a contagem é encerrada, o botão **Ver mapeamento** na tela da auditoria
abre, por produto, o **saldo importado**, quanto foi **bipado**, a **divergência** (falta em
vermelho, sobra em âmbar) e **quem bipou, em que setor**. Há três visões — por SKU, por
setor e por auditor — e filtros por SKU, auditor e coluna. No alto, o total da auditoria: saldo
importado, total bipado, faltas e sobras. O botão **Exportar** baixa a planilha de gerenciamento
(Excel) com o mesmo conteúdo: o total da auditoria no topo e, abaixo, cada produto com seus
auditores e as quantidades por setor, em linhas que se recolhem. Enquanto a auditoria não é finalizada o mapeamento é **parcial**: a equipe o usa para ver onde estão
as divergências (filtro **Só com divergência**) e ir atrás delas na recontagem, e a tela se atualiza
sozinha a cada edição de quantidade. A divergência é a mesma da tela de
divergências; quando ela não é simplesmente bipado menos saldo (por movimentação do saldo ou por
quantidade editada), a coluna **Observação** explica.

As regras abaixo (2ª e 3ª contagem) valem para as auditorias do modelo antigo.

Depois da 2ª contagem, cada item segue uma destas três saídas:

| A 2ª contagem bate com... | Resultado |
|---|---|
| o saldo teórico | Conforme após recontagem |
| a 1ª contagem (mas não com o teórico) | Divergência confirmada |
| nem uma coisa nem outra | Sem consenso → dispara automaticamente uma 3ª contagem |

A 3ª contagem também é obrigatória quando o valor da divergência cai numa faixa de criticidade
que exige (por padrão, a faixa "Crítica") ou quando o produto está marcado como crítico no
cadastro, mesmo com consenso na 2ª. Com três contagens, duas iguais prevalecem; se as três forem
diferentes, prevalece a 3ª — mas o item fica marcado como exigindo **validação manual**, e
**alguém precisa confirmar esse valor antes do encerramento** (veja a seção 8).

## 7. Tratar divergências

Em **Divergências**, a lista vem ordenada por impacto financeiro (não por código de produto) —
é assim de propósito: ninguém trata milhares de linhas em ordem alfabética. O painel do topo
sempre mostra a divergência líquida (faltas menos sobras) **e** a absoluta (faltas mais sobras)
lado a lado — olhar só a líquida esconderia o problema: mil reais de falta com mil de sobra não
é "auditoria perfeita".

Clique num item para ver o caminho completo até o número: saldo importado, movimentações
consideradas, o que cada contagem encontrou e qual prevaleceu, e o impacto financeiro.

**Não há mais justificativa nem evidência (18/11/2026).** A tela de divergências não tem o
formulário de justificativa, o envio de evidências, **Justificar em lote** nem o filtro "Só os que
faltam justificar". Tratar uma divergência agora é **recontar**: gerar a recontagem (modelo antigo)
ou editar a quantidade clicando na linha (setores livres). A faixa de criticidade continua
classificando cada item, mas não exige mais nada. O que resta de decisão item a item é a
confirmação do item sem consenso (seção 8). Nas auditorias antigas, as justificativas e evidências
já registradas continuam guardadas.

### A tela Conformidade (a rede inteira)

**Divergências**, acima, é a lista de UMA auditoria — é onde se age sobre um item. Para a pergunta
atravessada ("quais não conformidades críticas apareceram na minha regional no mês?"), use
**Operação → Conformidade**: as divergências confirmadas das auditorias finalizadas do seu escopo,
com total no período, críticas e **Problemas recorrentes** (reincidência). O cartão "Principais
causas" saiu em 18/11/2026, junto com as justificativas. Os filtros (período, regional, classificação,
criticidade, busca por produto ou loja) ficam numa gaveta lateral, aberta pelo botão **Filtros**
— o número ao lado do botão mostra quantos estão ativos. Cada linha leva à tela de divergências
da auditoria.

## 8. Item sem consenso: uma decisão de verdade

Quando as três contagens de um item não batem entre si, a tela mostra um aviso e um botão
**Confirmar valor**. Isso não é um detalhe — é o ponto em que o sistema para de decidir sozinho
e pede que uma pessoa (com permissão de analisar a auditoria) confirme qual valor vale. Sem essa
confirmação, o item trava o encerramento da auditoria.

## 9. Finalizar a auditoria

*Gestor de Auditoria (o Auditor também pode).* Desde 18/11/2026 não existe cadeia de aprovação:
terminadas a contagem e a recontagem, a auditoria é finalizada com **um botão**. Chega-se à tela de
**Encerramento** pelo passo **Finalizar a auditoria** do guia, pelo botão **Finalizar auditoria** da
tela de divergências ou pelo alerta **Finalizar auditoria** (seção 11). Ela mostra:

- **Onde estão as divergências** — os setores em que as SKUs divergentes foram bipadas, por onde
  começar a reconferência.
- **Checklist** — a lista completa do que ainda impede finalizar, nunca só o primeiro problema:
  contagem aberta, item sem consenso aguardando confirmação (seção 8) e código não identificado
  sem tratativa.
- **Contexto do encerramento** — texto **opcional** com alguma observação sobre o encerramento;
  fica registrado no histórico ao finalizar.
- **Finalizar auditoria** — liberado quando o checklist está limpo. Pede confirmação e, ao
  confirmar, congela o resultado, materializa os indicadores e muda o status para
  **FINALIZADA**, tudo de uma vez.

A auditoria pode ser finalizada a partir de **Contagem finalizada** (com o saldo já importado) ou
de **Em análise**. Sem saldo importado não há resultado, e o sistema recusa. Depois de finalizada,
ninguém edita quantidade nem bipa mais; só a reabertura (seção 10) desfaz isso.

Nas auditorias antigas que estavam em "aguardando justificativa" ou "aguardando aprovação", o
sistema as trouxe de volta para **Em análise** em 18/11/2026 (fica registrado no histórico): basta
finalizar normalmente.

### Cancelar uma auditoria

*Gestor de Auditoria.* O botão **Cancelar auditoria**, na tela da auditoria, vale em qualquer fase
antes de finalizar (até "em análise", inclusive). Depois de finalizada, não dá mais para cancelar. É preciso
escrever o motivo com pelo menos 20 caracteres, que fica registrado no histórico. Os dados já
registrados são preservados, e a auditoria sai dos indicadores.

## 10. Reabrir uma auditoria finalizada

Reabrir **desfaz o congelamento de uma prova de auditoria** — é uma ação sensível, por isso a
permissão para fazer isso normalmente não está em nenhum perfil de gestor por padrão (fica
restrita a quem administra o sistema). Se for necessário, peça ao administrador.

Quando acontece: exige um motivo com **no mínimo 20 caracteres**, que fica registrado
permanentemente. O resultado anterior não é perdido — fica arquivado como prova, e a auditoria
volta para "Em análise", de onde é finalizada de novo pelo botão **Finalizar auditoria** (seção 9).
As justificativas de antes de 18/11/2026 continuam como estavam.

## 11. Central, Alertas, Agenda, Indicadores e Equipes

- **Central de Auditoria** (a tela inicial de quem tem acesso a indicadores) — o painel da
  operação no período escolhido: os KPIs principais, o andamento por status e a leitura combinada
  de tendências, desempenho e indicadores. Cada número leva ao módulo dono do assunto
  (Auditorias, Conformidade, Indicadores, Equipes…), em vez de repetir listas ali. No card de
  desempenho, o **Administrador e a Diretoria** veem **Desempenho dos gestores** — uma linha por
  Gestor de Auditoria, com equipe, auditorias, atrasadas e qualidade, em ordem de atenção; clicar
  abre a equipe daquele gestor. O Gestor de Auditoria vê a própria equipe.
- **Alertas** — a fila do que precisa da sua ação **hoje** (agora também as decisões do Gestor:
  **Decidir: recontar ou finalizar** quando a contagem termina e **Finalizar auditoria** quando ela
  está em análise, cada uma com o botão que leva direto à tela certa; até 18/11/2026 havia ainda
  "Justificativas para avaliar" e "Aprovação pendente"), em ordem de urgência: ações em bloco
  (cada linha abre a lista já filtrada no módulo responsável), as auditorias que precisam de você
  (atrasadas, paradas, para iniciar hoje, com divergência crítica…) e sinais de alerta (onde um
  problema está se formando). Não tem gráfico nem KPI — isso é da Central. Um item só traz botão
  quando você tem permissão para a ação.
- **Agenda** — calendário das auditorias programadas, nas visões **Mês**, **Semana** (por hora) e
  **Lista**, com os indicadores "Auditorias hoje", "Próximas auditorias", "Em andamento" e
  "Atrasadas" (estes não mudam com o período exibido: são a situação de agora). Os filtros (loja,
  auditor, gestor, situação, tipo) ficam no botão **Filtros**. Clicar numa auditoria abre o
  detalhe numa gaveta lateral, com o atalho para a auditoria. "Atrasada", aqui, é só a que nunca
  começou a contagem e já passou da data. O Auditor não tem acesso à Agenda.
- **Equipes** — para o Gestor de Auditoria, a equipe dele é formada pelos **auditores que ele
  escalou** nas auditorias em que é o Gestor (sem cadastro à parte); Gestor da Loja e Gestor
  Regional veem os auditores do próprio alcance. **Diretoria e Administrador** veem, em
  Equipes, uma lista única de auditores e gestores de auditoria, cada um com **nota de 0 a 100** e
  selo (Ótimo, Bom, Regular ou Ruim), a variação contra o período anterior e o principal ponto em
  uma frase. Clicar numa pessoa abre a **página dela**: nota, critérios (com a média do grupo), evolução da nota, os **erros de contagem** (bips estornados, códigos não encontrados e ajustes na recontagem, com a lista dos últimos e o total por auditoria), o desempenho completo e a **atividade no sistema** (o que ela criou, editou, excluiu, estornou e exportou, com o antes e o depois). O gestor de auditoria também é auditor e tem duas abas, "Como gestor" e "Como auditor", cada uma com a própria nota; na de gestor aparecem os erros de cada auditor da equipe dele. Quem
  tem menos de 3 auditorias no período fica "Em avaliação". "Como a nota é calculada" explica os
  pesos (regra RN-69) e **Exportar** baixa a lista em CSV.

Em **Indicadores**: cinco KPIs sempre visíveis no alto (conformidade em unidades, a acuracidade da RN-23, e financeira; falta,
sobra e divergência absoluta em R$), cada um com a variação frente ao período anterior, e quatro
abas por tema:

- **Visão geral** — a evolução da conformidade e a conformidade por regional.
- **Financeiro** — faltas × sobras ao longo do tempo e quanto cada uma pesa no impacto.
- **Classificação** — as divergências por classificação (falta, sobra, não localizado…). Até
  18/11/2026 a aba se chamava "Causas" e trazia também os principais motivos de justificativa.
- **Rede** — a conformidade por **regional, marca ou UF** (alterne no seletor do cartão) e o
  ranking de lojas: **Onde agir** (menor conformidade) e **Melhores**.

O **período** vem dos botões do cabeçalho (7 dias a 12 meses) e vale para toda a tela. Os demais
filtros — regional, marca, UF, loja e um período personalizado — ficam no botão **Filtros**; os
que estiverem valendo aparecem como etiquetas acima dos KPIs, cada uma com um × para remover.
Sem auditoria finalizada no recorte, os valores em R$ aparecem como "—" (e não "R$ 0,00"): não
houve contagem, o que é diferente de não ter havido perda.

- **Ranking de lojas** (tela completa, pelo link "Ver ranking completo") — ordenável pela
  acuracidade financeira ou pela maior perda acumulada em R$.
- **Ranking de produtos** — quatro critérios diferentes, e o que "valor" significa muda conforme
  o critério: **perda**/**sobra** somam dinheiro (R$); **falta** conta ocorrências (não valor —
  acha o produto que falha sempre, mesmo que seja barato); **reincidência** conta em quantas
  lojas diferentes o produto ultrapassou o limiar de reincidência configurado (padrão: 2
  ocorrências em 12 meses).
- **Evolução da loja** — a acuracidade financeira de cada auditoria finalizada, com uma reta de
  tendência: "Melhorando", "Piorando" ou "Estável" (variações pequenas, abaixo de 0,5 ponto
  percentual por auditoria, contam como estável, não como sinal).

**Cada perfil só enxerga o recorte de rede que lhe cabe** — o mesmo filtro de escopo que vale
para a lista de auditorias vale para o dashboard e para os rankings. Diretoria e Administrador
enxergam tudo; Gestor de Auditoria, o que estiver no escopo dele (loja/regional); Gestor da
Loja, só a própria loja.

## 12. Exportar relatórios

O relatório final (indicadores e itens; nas auditorias de antes de 18/11/2026, também as
justificativas e evidências) pode ser visualizado por
qualquer perfil com acesso a relatórios, mas **baixar o arquivo em XLSX, CSV ou PDF é uma
permissão separada** de apenas visualizar — o Gestor da Loja, por exemplo, tem a primeira e não a
segunda. Se a tela avisar que seu perfil pode visualizar mas não exportar, é isso: peça ao Gestor
de Auditoria ou ao administrador. Exportar antes de a auditoria ser finalizada gera um relatório
**provisório**, e a tela avisa.

---

## Glossário de status

| Status | O que significa |
|---|---|
| RASCUNHO | Auditoria criada, ainda sem auditor na equipe (ou sem data). Já aceita importar o saldo. |
| AGENDADA | Loja, data e ao menos um auditor definidos; pronta para importar o saldo. |
| PREPARANDO | Saldo importado, ainda editável — pode reimportar quantas vezes precisar. A contagem só começa com auditor na equipe. |
| EM_CONTAGEM | Saldo congelado; a equipe está contando. |
| CONTAGEM_FINALIZADA | A contagem atual fechou e o sistema já apurou as divergências. |
| EM_RECONTAGEM | Uma nova rodada de contagem (2ª ou 3ª) está aberta, só para os itens divergentes (modelo antigo). |
| EM_ANALISE | Sem contagens pendentes; falta só finalizar a auditoria. |
| AGUARDANDO_JUSTIFICATIVA | Só em auditoria antiga (antes de 18/11/2026): esperava justificativas. As que estavam aqui voltaram para EM_ANALISE. |
| AGUARDANDO_APROVACAO | Só em auditoria antiga (antes de 18/11/2026): esperava aprovação. As que estavam aqui voltaram para EM_ANALISE. |
| FINALIZADA | Auditoria encerrada; resultado e indicadores congelados como prova. |
| CANCELADA | Interrompida antes do fim, com motivo registrado; os dados contados são preservados, mas ela sai dos indicadores. |
