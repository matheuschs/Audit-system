# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **AUDITOR** — conta fisicamente o estoque em loja, em campo, muitas vezes em conectividade
  instável, sob luz de loja (não escritório), no celular ou num coletor. Faz contagem cega: nunca
  vê saldo esperado, custo ou preço enquanto conta (do saldo importado enxerga só o número de SKUs).
  Encerrada a contagem, nas auditorias de setores livres, vê as divergências e corrige a quantidade
  por ali (RN-49). Também conduz e finaliza a auditoria, sozinho se for o caso (RN-58, RN-71).
- **AJUDANTE** — ajuda a bipar: vê só as auditorias em que está na equipe e conta; não cria nem
  conduz auditoria e não vê divergências nem indicadores (RN-67).
- **GESTOR_LOJA** — responsável por uma loja; acompanha divergências e evolução de conformidade
  da própria loja/rede local.
- **GESTOR_AUDITORIA** — organiza auditorias, monta equipes, acompanha o ciclo de contagem →
  divergência → tratativa → encerramento; opera a "Central de Auditoria" (cockpit do gestor).
- **GESTOR_REGIONAL** — acompanha as lojas da sua regional; não cria nem conduz auditoria,
  não conta e não mexe em cadastro. Não há mais etapa de aprovação (RN-57).
- **DIRETORIA** — visão executiva multi-loja/regional: dashboards, ranking de lojas/produtos,
  indicadores agregados; navega hierarquia Gestor → Equipe → Auditor no módulo de desempenho.
- **ADMIN** — administra usuários, perfis, permissões, parametrização (criticidades, motivos de
  divergência, configurações), e é o único perfil que pode reabrir uma auditoria finalizada
  (RN-33) ou forçar refresh de indicadores materializados.

## Product Purpose

**StockLens** é o sistema de auditoria física de estoque da empresa (rede de
varejo/perfumaria do Nordeste). Não é um sistema de controle de estoque — é um sistema de **auditoria,
rastreabilidade, controle, evidência e gestão de risco de inventário**. Cobre o ciclo completo:
criar auditoria → montar equipe → importar saldo → congelar snapshot → contagem cega (1 a 3
rodadas; nas auditorias de setores livres, uma rodada e correção por edição registrada) → apurar
divergências → recontar → finalizar a auditoria (sem justificativa nem aprovação, RN-57;
transacional, com materialização de indicadores) → reabertura auditável quando necessário.
Sucesso é uma auditoria cujo resultado (acuracidade de SKU e financeira, em unidades)
resiste a qualquer questionamento posterior, porque cada número tem
autor, data, e histórico de antes/depois.

## Positioning

O que um concorrente (planilha de contagem, ou módulo de inventário genérico de ERP) não
consegue copiar de verdade é a combinação dos dois:

1. **Mecanismo de integridade que é impossível de burlar por acidente ou má-fé.** Contagem cega
   é segurança de dado, não estética de tela — a quantidade esperada não sai do banco durante a
   contagem, nem no CSS, nem no JS, nem no JSON de rede (toda rota de contagem passa por uma
   varredura recursiva da resposta). Nenhum fato bruto (snapshot, scan, movimentação) é editável ou apagável — correção
   é estorno com histórico, nunca `DELETE`. Parâmetro (faixa de criticidade, por exemplo) é
   congelado por auditoria: mudar a régua hoje não reescreve o passado.
2. **Desenhado para a realidade do auditor de campo do Nordeste**, não para um escritório: PWA
   offline-first (IndexedDB antes da rede, sincronização em lote idempotente — "o estoque não tem
   Wi-Fi"), leitura de código de barras pela câmera do celular, feito para funcionar em loja com
   luz ruim, tela pequena e uso com uma mão (eventualmente com luvas).

A tese central é a integridade auditável; a robustez de campo é o que a torna praticável todos
os dias, em toda loja da rede.

## Operating Context

- Auditor em piso de loja, contando fisicamente itens, batendo código de barras pela câmera do
  celular ou coletor, muitas vezes sem conectividade estável — o app funciona offline e sincroniza
  depois.
- Gestor de auditoria coordenando múltiplas auditorias simultâneas, times e lojas a partir da
  Central de Auditoria (um cockpit com números que apontam para o módulo dono de cada um).
- Diretoria e gestores revisando dashboards executivos, ranking de lojas/produtos, evolução de
  acuracidade e relatórios exportáveis (XLSX/CSV/PDF) — tipicamente fora do piso de loja, em
  desktop.
- Fechamento simples e rastreável: contagem → recontagem → "Finalizar auditoria" (Auditor ou Gestor
  de Auditoria), encerramento transacional, reabertura só por quem tem `auditoria.reabrir` (ADMIN)
  com motivo mínimo de 20 caracteres. Leitura que o aparelho não consegue enviar sobe como pendência
  para o gestor decidir (RN-70).

## Capabilities and Constraints

- **Contagem cega é inegociável**: nenhuma resposta de contagem carrega custo, preço, saldo
  esperado ou divergência para o auditor, em nenhuma camada (banco, API, front-end). A cegueira
  vale enquanto se conta: a tela de divergências abre para o auditor depois (RN-49).
- **Fato bruto é imutável**: snapshot, scans e movimentações nunca são alterados; correção é
  estorno, nunca `DELETE`.
- **Parâmetro é congelado por auditoria**: mudar uma faixa de criticidade hoje não pode alterar o
  resultado de uma auditoria já rodada.
- **Nada muda sem histórico**: toda mudança de status, ajuste de quantidade, decisão sobre leitura recusada e reabertura tem
  autor, data e valores anterior/novo, gravado em `audit_logs`.
- **Ambiente de uso do auditor**: celular/coletor em loja, luz nem sempre boa, tela pequena,
  possível uso com luvas — telas de contagem precisam de alto contraste e alvos de toque grandes,
  não podem depender de condições de escritório.
- **PWA obrigatório para o fluxo de contagem**: instalável, funciona offline (Service Worker +
  IndexedDB), é a resposta adotada ao invés de app nativo dedicado para coletores Zebra/Honeywell.
- Stack sem framework de front-end (JS ES Modules puro, HTML5, CSS3) — qualquer padrão de UI novo
  precisa se sustentar sem React/Vue/etc.
- Integrações (ERP, e-mail, WhatsApp, cache Redis) têm drivers `mock`/`memory` por padrão e **ainda
  não foram validadas contra serviço real de produção** — não assumir que o comportamento de
  produção já foi visto rodando. A contagem visual por IA, desligada por padrão, já foi conferida
  contra a OpenAI real, com o auditor confirmando o número.

## Brand Commitments

Identidade visual da empresa já documentada e obrigatória em `docs/design-system.md`
(também disponível como skill `design-system`, a ser acionada em qualquer trabalho de UI para este
projeto):

- Azul-marinho `#1B2B4B` domina; creme `#E9EDF5` acompanha; laranja `#0B7A6B` só para
  ação principal/CTA e realces pontuais — nunca fundo de tela inteira. O botão CTA do sistema usa o
  laranja-700 `#086356`, por contraste com o texto branco.
- Tipografia Montserrat sempre (Bold 700 = títulos, SemiBold 600 = subtítulos/botões, Regular 400
  = corpo, Light 300 = detalhes).
- Estados semânticos (sucesso/atenção/erro) usam verde/âmbar/vermelho próprios — o laranja da
  marca não é reaproveitado como "alerta".
- Logo (símbolo e horizontal) tem regras de uso fixas: não comprimir, esticar, girar, recolorir
  fora da paleta ou aplicar efeitos; área livre e tamanho mínimo respeitados.
- Tokens CSS (`frontend/src/styles/tokens.css`: `--primaria-900`, `--destaque`, `--acao-cta`, `--fundo-suave`,
  etc.) e componentes (`.btn`, `.cartao`, `.tabela`, `.selo`) já existem e devem ser reusados em vez
  de estilos inventados. Os `--sl-*` e `.sl-*` são do kit genérico da marca; a equivalência está em
  `docs/design-system.md`.

## Evidence on Hand

- README.md e `docs/01` a `docs/09` documentam arquitetura, modelo de dados, máquina de estados,
  regras de negócio (RN-01 a RN-71), contrato de API, estrutura de pastas, riscos técnicos,
  parametrizações e plano de fases — tratar como fonte primária, não reconstituir por inferência.
- `docs/manual-gestor.md` e `docs/manual-auditor.md` — manuais de uso reais por perfil, refletem
  o fluxo tal como o usuário final o experimenta.
- Números de validação real (não hipotéticos): 817 testes unitários e 188 de frontend (10/12/2026),
  mais 1.346 de integração no último registro (commit `7246e4e`), ~1.010 auditorias
  finalizadas simuladas em escala com `EXPLAIN ANALYZE` abaixo de 30 ms, push web validado
  ponta-a-ponta contra FCM real via Playwright.
- Sem clientes/depoimentos/case externos — é sistema interno da empresa, não há prova
  social a fabricar.

## Product Principles

1. **Contagem cega é segurança, não interface** — nunca tratar a ocultação de dados esperados
   como um detalhe visual a ajustar; é uma garantia de integridade.
2. **Toda tela de campo assume loja real, não escritório** — luz ruim, tela pequena, conexão
   instável, urgência operacional.
3. **Nada de histórico é opcional** — qualquer novo fluxo que altere estado precisa expor quem,
   quando e o valor anterior, mesmo que a v1 do design "esconda" isso por simplicidade.
4. **Perfis têm visões genuinamente diferentes, não a mesma tela com botões escondidos** — o que
   o AUDITOR vê e o que a DIRETORIA vê respondem perguntas diferentes.
5. **Rastreabilidade é o produto, não um recurso do produto** — decisões de design devem tornar a
   trilha de auditoria mais legível, nunca mais difícil de encontrar.

## Accessibility & Inclusion

Contraste alto e alvos de toque grandes são requisito de uso real (não apenas WCAG formal): o
auditor opera em loja com iluminação variável, tela pequena e possivelmente com luvas. Telas de
contagem e qualquer fluxo primário de campo devem ser usáveis nessas condições, não apenas em
ambiente de escritório com mouse e monitor grande.
