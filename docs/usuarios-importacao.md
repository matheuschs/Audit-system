# Importação em massa de usuários

Aba **Usuários**, perfil **Administrador**. Permite cadastrar dezenas ou
centenas de colaboradores de uma vez, a partir de uma planilha, em vez de um
por um pela tela de cadastro individual.

## Visão geral do fluxo

```
Arquivo → Mapeamento → Revisão → Confirmação → Resultado
```

Nenhum usuário é criado antes da confirmação explícita na etapa de Revisão.
A etapa de Revisão é obrigatória: o Administrador vê a função sugerida para
cada linha, corrige o que precisar, e só então confirma a criação em lote.

## Formatos e limite

- Formatos aceitos: `.csv` e `.xlsx`. `.xls` (Excel 97-2003) é recusado com
  uma mensagem específica.
- Limite: `USUARIO_IMPORTACAO_MAX_LINHAS` (padrão 1000, variável de
  ambiente). A confirmação processa cada linha em sua própria transação,
  de forma síncrona, dentro da mesma requisição HTTP — sem job nem fila
  nesta primeira versão.
- Uma sessão de importação (upload até a confirmação) expira em 24 horas.
  Sessões vencidas são limpas automaticamente no próximo upload.

## Colunas reconhecidas

| Coluna | Obrigatória | Sinônimos reconhecidos |
|---|---|---|
| Nome | Sim | Nome Completo, Colaborador, Funcionário… |
| E-mail | Sim | E-mail Corporativo, Email, Mail… |
| Matrícula | Não | Código Funcionário, Registro, Chapa… |
| Telefone / WhatsApp | Não | Celular, WhatsApp, Fone, Contato… |
| Cargo | Não | Função, Cargo Atual, Papel… (usado só para sugerir a função) |
| Perfil no sistema | Não | Perfil, Perfil Sistema, Role, Nível Acesso… (valor: código de um perfil real, ex.: `AUDITOR`, ou um nome das regras exatas, ex.: "Gestor de Auditoria") |
| Regional | Não | Regional, Região, Área |
| Unidade / Loja | Não | Loja, VD, Filial, Código da Loja… |
| Status | Não | Situação, Ativo (padrão: Ativo) |

Colunas não reconhecidas são ignoradas, com aviso. Uma coluna chamada
"senha"/"password" é **sempre recusada** — a planilha nunca transporta
credencial (ver seção Segurança).

`Cargo` não é persistido em `usuarios`; existe só como insumo da resolução
automática de função, abaixo.

## Mapeamento de colunas

O sistema sugere automaticamente o mapeamento a partir dos sinônimos
conhecidos. A tela de Mapeamento mostra o cabeçalho real da planilha, uma
amostra de valores e o campo do sistema sugerido — sempre editável antes de
avançar. O mapeamento não depende da ordem das colunas.

## Resolução automática de função

Implementada em `backend/src/services/usuario/importacao/resolverPerfil.js`
e `regrasPerfil.js`. Ordem de decisão:

1. Coluna "Perfil no sistema" com o código de um perfil real (confiança ALTA)
   ou um nome que case com `REGRAS_EXATAS`.
2. Correspondência exata do cargo normalizado contra `REGRAS_EXATAS`
   (ex.: "Gestor Regional", "Gerente Regional" ou "Coordenador Regional" →
   Gestor Regional, confiança ALTA).
3. Sinônimo/contém, contra `REGRAS_SINONIMOS` (ex.: "Gerente" + unidade
   preenchida → Gestor da Loja, confiança MÉDIA).
4. Nada casou → sem sugestão, situação "Revisar".

Uma sugestão de confiança MÉDIA também cai em "Revisar" — só a ALTA entra
pronta no lote.

Determinístico e sem chamada externa (nenhum LLM). Toda sugestão carrega um
motivo textual, exibido ao passar o mouse sobre o selo de confiança.

Perfis reais do sistema: `ADMIN`, `GESTOR_AUDITORIA`, `AUDITOR`,
`GESTOR_LOJA`, `DIRETORIA`, `GESTOR_REGIONAL`.

Escopo sugerido para o perfil resolvido (sempre editável na revisão):
Gestor da Loja → a loja da linha; Gestor Regional → a regional da linha
(o vínculo desse perfil é sempre regional); Auditor e Gestor de Auditoria →
a regional, se houver, senão a rede inteira; os demais → a rede inteira.
Sem a loja/regional que o perfil exige, a linha recebe um **aviso** e fica
sem escopo sugerido — a situação da linha não muda por causa disso, então
vale definir o escopo na Revisão: confirmada sem escopo, o vínculo é
enviado como rede inteira.

### Regra crítica — perfis privilegiados

`ADMIN` é o único perfil privilegiado. Uma linha cujo cargo ou coluna
"Perfil no sistema" sugerir `ADMIN` **nunca** recebe confiança ALTA/MÉDIA —
sempre cai na situação `CONFIRMAR`, que exige um clique explícito do
Administrador na tela de Revisão antes de entrar no lote a criar. Sem essa
confirmação, a linha é ignorada na importação (fica registrada como
"perfil privilegiado não confirmado").

Essa barreira existe em duas camadas: no resolvedor de perfil (nunca marca
ADMIN como pronto) e de novo no `confirmar` do backend (rejeita qualquer
linha `CONFIRMAR` cujo número não esteja em `privilegiados_confirmados`).

### Casos que exigem revisão manual

- Cargo não reconhecido por nenhuma regra.
- Cargo ambíguo sem contexto suficiente (ex.: "Gerente" sem unidade).
- Sugestão de confiança MÉDIA.

Unidade ou regional informada que não é encontrada no cadastro, ou que
corresponde a mais de um registro (nunca escolhida por adivinhação), deixa
a linha em **Erro** — não entra no lote até ser corrigida pelo botão
**Editar** da própria linha na Revisão.

## Duplicidades

- **Dentro da planilha**: e-mail ou matrícula repetidos — a primeira
  ocorrência segue válida, as repetições ficam marcadas como
  "Duplicado na planilha".
- **Contra o cadastro existente**: e-mail ou matrícula já usados por um
  usuário ativo — a linha é marcada "Já cadastrado" e **ignorada**; o
  usuário existente nunca é alterado por esta tela (para isso, use a edição
  individual).
- A confirmação **revalida tudo de novo**, contra o estado atual do banco —
  a prévia nunca é o que decide. Um e-mail cadastrado por outra requisição
  entre a análise e a confirmação vira "já existe", nunca duplica.

## Backend

### Endpoints (`backend/src/routes/usuarios.routes.js`)

```
GET  /usuarios/importacoes/modelo
POST /usuarios/importacoes
POST /usuarios/importacoes/:importacaoId/analisar
POST /usuarios/importacoes/:importacaoId/validar
POST /usuarios/importacoes/:importacaoId/confirmar
GET  /usuarios/importacoes/:importacaoId
GET  /usuarios/importacoes/:importacaoId/relatorio
GET  /usuarios/importacoes/:importacaoId/credenciais
```

Todos exigem **as duas** permissões `usuario.criar` e `perfil.gerenciar`
(`authorizeTodas`), porque a importação decide e concede perfil/escopo por
linha — o que hoje só a segunda permissão faz no cadastro individual. Não
foi criada uma permissão nova para isto.

### Services

- `services/usuario/importacao/colunasUsuario.js` — colunas aceitas,
  sinônimos, resolução de mapeamento.
- `services/usuario/importacao/regrasPerfil.js` — tabela de regras
  cargo→perfil (única fonte da inferência, sem `if` espalhado).
- `services/usuario/importacao/resolverPerfil.js` — motor de inferência.
- `services/usuario/importacao/validadorLinhas.js` — validação por linha,
  resolução de loja/regional, confronto com o banco em lote.
- `services/usuario/importacao/importacaoUsuarioService.js` — orquestração
  das fases (`receber`, `analisar`, `validar` — revalidação sem gravar
  depois de uma edição na Revisão — e `confirmar`).
- `services/usuario/importacao/modeloImportacaoUsuario.js` — gera a
  planilha modelo (`modelo-importacao-usuarios.xlsx`).
- `services/usuario/importacao/relatoriosImportacaoUsuario.js` — gera as
  planilhas de credenciais e de linhas não importadas.

### Reaproveitamento do cadastro individual

A importação **não duplica** a lógica de criação de usuário. Cada linha
aprovada passa por `usuarioService.criarNaTransacao` — a mesma função que
`POST /usuarios` (cadastro individual) chama internamente. Hash de senha,
vínculo de perfil, trilha de auditoria e (no cadastro individual) o evento
de notificação passam por um único lugar.

Diferenças de comportamento entre os dois caminhos:

- **Origem**: a trilha de auditoria de cada usuário criado por importação
  registra `origem: 'IMPORTACAO'` em `valoresNovos`, contra `'MANUAL'` no
  cadastro individual.
- **Evento**: o cadastro individual emite `USUARIO_CRIADO` por usuário. A
  importação emite **um único** evento agregado (`USUARIO_IMPORTACAO_CONCLUIDA`)
  para o lote inteiro — evita mandar N avisos idênticos para cada
  Administrador numa planilha de centenas de linhas.

### Transação e resiliência parcial

Cada usuário é criado em sua própria transação. Uma linha inválida ou uma
corrida perdida contra o índice único do Postgres não desfaz as demais —
elas são usuários válidos que já existem. O resultado por linha
(`CRIADO`/`JA_EXISTE`/`IGNORADO`/`FALHOU`) é devolvido junto do resumo.

### Credenciais

Cada usuário criado recebe uma senha provisória (mesma geração do cadastro
individual, `deve_trocar_senha = true`). A senha **nunca é persistida**: ela
fica em memória de processo por até 30 minutos, associada ao autor da
importação, e é apagada da memória no primeiro download do arquivo de
credenciais — o que vier primeiro. Uma segunda tentativa de download depois
disso recebe 404. Se a senha expirar sem ser baixada, o Administrador usa
"Resetar senha" por usuário, como já existe hoje.

### Auditoria

Uma entrada agregada em `audit_logs` por confirmação (`entidade:
usuario_importacoes`), com arquivo, hash, contagens de criados/ignorados/
falhas. Cada usuário criado também tem sua própria entrada em `audit_logs`
(a mesma que o cadastro individual gera), com `origem: 'IMPORTACAO'`.

## Segurança

- Extensão, MIME e tamanho do arquivo validados no upload
  (`middlewares/upload.js`, reaproveitado da importação de SKU/saldo).
- Nenhuma fórmula de planilha é executada — o parser XLSX usa apenas o
  valor já calculado da célula.
- Coluna de senha na planilha é recusada, nunca lida.
- Toda validação de negócio (perfil, duplicidade, permissão, unidade,
  regional, e-mail) é refeita no backend na confirmação — o frontend nunca
  é a única barreira.
- Escopo (`escopo_id` de loja/regional) é validado contra o cadastro real
  antes de vincular — gap que também foi corrigido no vínculo manual
  (`POST /:id/perfis`), que antes aceitava um id inexistente.
- Uma sessão de importação só pode ser vista, analisada ou confirmada pelo
  próprio autor do upload.

## Frontend

- Botão "Importar usuários" na página `Usuários`, visível só para quem tem
  `usuario.criar` e `perfil.gerenciar` — mesma checagem do backend.
- Página dedicada (`/usuarios/importar`, não modal): existe passo de
  mapeamento e a revisão pode ter centenas de linhas.
- `frontend/src/pages/usuarios/ImportarUsuariosPage.js` — os quatro passos.
- `frontend/src/services/api/usuariosApi.js` (`importacaoUsuarios`) —
  cliente HTTP, upload via XMLHttpRequest para progresso real.
- Estado da revisão (seleção, edição de função/escopo, exclusão de linha)
  vive em memória da página durante toda a sessão de importação.
- Responsivo: mesa densa no desktop; em telas ≤720px cada linha vira um
  cartão.

## Limitações conhecidas

- Processamento em processo único, síncrono. Um restart do servidor durante
  a confirmação interrompe o lote; usuários já criados até aquele ponto
  permanecem, mas a senha provisória (só em memória) se perde — a saída é
  "Resetar senha" por usuário.
- As regras de cargo→perfil vivem em código (`regrasPerfil.js`), não em uma
  tabela editável por tela.
- `POST /usuarios` (cadastro individual, com `perfis[]` no corpo) continua
  exigindo só `usuario.criar`, não as duas permissões — gap pré-existente,
  fora do escopo desta importação, mas que vale revisar.
