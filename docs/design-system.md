# Design system do StockLens

Guia curto da identidade visual e dos componentes do frontend. A fonte da verdade dos valores é
[`frontend/src/styles/tokens.css`](../frontend/src/styles/tokens.css): nenhum componente declara cor
literal, tudo passa por variável CSS. Trocar a identidade é editar esse arquivo.

## Princípios

- Interface sóbria e de alta densidade de informação, pensada para uso prolongado (tabelas, filtros,
  painéis) e para uso em campo (contagem no celular, com pouca luz e conexão instável).
- O azul-índigo domina, os neutros frios acompanham e o teal destaca a ação principal. Teal nunca é
  usado como cor de alerta.
- Cor nunca é o único portador de significado: gráficos e selos sempre têm rótulo ou ícone.
- Contraste mínimo WCAG AA para texto (4,5:1).

## Paleta

| Papel | Token | Valor |
|---|---|---|
| Marca (topo, sidebar, títulos) | `--primaria-900` | `#1B2B4B` |
| Marca, hover e estados | `--primaria-700` | `#25407A` |
| Ação primária | `--primaria-500` | `#2F5FCB` |
| Tons claros da marca | `--primaria-300` / `-100` / `-50` | `#8DA8E6` / `#DDE6FA` / `#F0F4FD` |
| CTA / destaque | `--destaque` (e `-700`, `-600`, `-100`, `-50`) | `#0B7A6B` |
| Fundo do app | `--ground` | `#F6F8FB` |
| Superfície (cartões) | `--surface` | `#FFFFFF` |
| Texto principal | `--texto` | `#131C33` |
| Texto secundário / terciário | `--texto-2` / `--texto-3` | `#475569` / `#5B6577` |
| Conforme / falta / sobra | `--conforme` / `--falta` / `--sobra` | `#2E7D54` / `#C0392B` / `#D99A2B` |

Criticidade: `--crit-baixa`, `--crit-media`, `--crit-alta` (`#E8710A`) e `--crit-critica`. A criticidade
é parametrizável no banco; esses são os padrões.

Gráficos usam a paleta categórica `--serie-1` a `--serie-8`, em ordem fixa (a ordem é o que protege
leitores com daltonismo; nunca reordenar por gráfico).

## Tipografia

`--fonte`: Inter, com fallback para a fonte do sistema (`system-ui`, Segoe UI, Roboto). Nenhuma fonte é
carregada de CDN. Números em tabela usam algarismos tabulares. Escala de `--txt-xs` (0,75 rem) a
`--txt-3xl` (2,25 rem); nada abaixo de 12 px.

## Espaçamento e sombras

Espaçamento em escala `--e-1` (0,25 rem) a `--e-6` (2 rem). Sombras sutis (`--sombra`, `--sombra-lg`):
cartões se definem por borda e fundo branco. Anel de foco visível em todo elemento interativo
(`--foco-anel`).

## Logo

O símbolo (visor de leitura com lente e marca de conferido) e a assinatura horizontal são desenhos
originais deste projeto, em SVG:

- `frontend/assets/brand/assinatura-reduzida.svg` (símbolo) e `assinatura-principal.svg` (símbolo + nome)
- `frontend/src/components/ui/Logo.js` (versões inline, cor via `currentColor`)
- Favicon e ícones de PWA na raiz de `frontend/` (`favicon.svg`, `favicon-*.png`, `icon-*.png`)

Uso: não esticar, não girar, não aplicar efeitos. Em fundo escuro, usar a versão clara (herda `color`).

## Componentes

Ficam em `frontend/src/components/ui/` (JavaScript puro, sem framework):

| Arquivo | Função |
|---|---|
| `campos.js`, `filtros.js`, `campoIntervaloData.js` | Campos de formulário e filtros |
| `Modal.js`, `Drawer.js`, `Toast.js` | Confirmações, painéis laterais e feedback de ações |
| `Estados.js`, `Skeleton.js` | Estados de carregamento, erro e ausência de dados |
| `Abas.js`, `menuAcoes.js`, `menuBotao.js` | Navegação por abas e menus de ação |
| `Calendario.js` | Calendário da agenda de auditorias |
| `Metricas.js` | Cartões de indicador |
| `listaDeLojas.js` | Seletor pesquisável de lojas |
| `ListaReordenavel.js` | Lista com reordenação (setores) |
| `Logo.js` | Símbolo e assinatura horizontal |

## Responsividade

Três faixas: celular (contagem e consulta), tablet e desktop (painéis e tabelas largas). A barra
lateral vira menu recolhível em telas estreitas.
