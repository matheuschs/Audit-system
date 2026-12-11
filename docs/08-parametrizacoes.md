# 08 — Parâmetros e Decisões de Negócio Pendentes

## 8.1 Parâmetros do sistema (tabela `configuracoes`)

Nenhum destes valores fica no código. A fonte executável desta seção é
`backend/src/config/parametros.js` (`CHAVES` + `CONFIGURACOES_PADRAO`), que o seed grava em
`configuracoes`. Todos resolvem por escopo `AUDITORIA > LOJA > REGIONAL > GLOBAL`
(`services/config/configService.js`) e têm uma cópia **congelada** na auditoria no momento do início (RN-06).

Quem lê essa cópia: `contagem.maximo_contagens`, `contagem.recontagem_automatica`, `divergencia.*`,
`justificativa.*`, `aprovacao.*`, `evidencia.*` e `visual_count.*`. Os demais valem pelo valor **vigente**,
mesmo com a auditoria em curso: `contagem.bloquear_finalizacao_com_pendencias`,
`contagem.embaralhar_lista_recontagem`, `auditoria.impedir_autoauditoria`, `importacao.*`, `erp.*`,
`notificacao.*` e `desempenho.*`. Os limiares em dias das notificações, os parâmetros da Central,
`reincidencia.*` e `score_risco.pesos` são lidos no escopo GLOBAL nesta versão, e `importacao.*` só
considera LOJA e GLOBAL.

**Parâmetros sem efeito hoje.** Existem no seed e aparecem na tela de Configurações, mas nenhum código os
lê: `contagem.terceira_obrigatoria_sem_consenso`, `recontagem.exigir_auditor_diferente`,
`contagem.tamanho_lote_sync`, `contagem.intervalo_sync_ms`, `seguranca.max_tentativas_login`,
`seguranca.bloqueio_minutos` e `desempenho.comparar_com_equipe`.

**Ocultos desde 18/11/2026 (RN-57).** Com a justificativa da loja, as evidências e a aprovação fora do
sistema, a tela de Configurações deixou de mostrar os parâmetros `justificativa.*`, `evidencia.*` e
`aprovacao.*` e os prazos `notificacao.dias_justificativa_pendente` e
`notificacao.dias_aprovacao_pendente`. Eles continuam no seed e em `configuracoes` (código antigo ainda
os lê), mas não têm mais efeito no fluxo.

### Contagem e recontagem
| Chave | Padrão | Descrição |
|---|---|---|
| `contagem.maximo_contagens` | `3` | Número máximo de contagens por auditoria, incluindo a primeira; ao salvar, precisa ficar entre 1 e 5 |
| `contagem.recontagem_automatica` | `true` | Gera contagem 2 automaticamente ao fim da 1ª. Ignorado com setores livres (RN-49) |
| `contagem.terceira_obrigatoria_sem_consenso` | `true` | **Sem efeito hoje**: a RN-19 vale sempre |
| `contagem.embaralhar_lista_recontagem` | `true` | Mitiga R-12 |
| `recontagem.exigir_auditor_diferente` | `false` | **Sem efeito hoje** |
| `contagem.tamanho_lote_sync` | `25` | **Sem efeito hoje** |
| `contagem.intervalo_sync_ms` | `2000` | **Sem efeito hoje** |
| `contagem.bloquear_finalizacao_com_pendencias` | `true` | RN-14 — leituras de código não reconhecido sem tratativa bloqueiam o encerramento (scans não sincronizados bloqueiam sempre). Ignorado com setores livres |

Com `contagem.recontagem_automatica = false` e divergência apurada, a auditoria **para** em
`CONTAGEM_FINALIZADA` até o gestor recontar ou aceitar o apurado (doc 03). Com setores livres ela para
ali sempre que houver divergência, e a recontagem é a edição da quantidade.

### Divergência e classificação
| Chave | Padrão | Descrição |
|---|---|---|
| `divergencia.tolerancia_quantidade` | `0` | Diferença absoluta tolerada por item |
| `divergencia.tolerancia_percentual` | `0` | Tolerância percentual alternativa |
| `divergencia.base_criticidade` | `CUSTO` | `CUSTO` \| `VENDA` |
| `divergencia.considerar_movimentacoes` | `true` | Aplica RN-15 |

### Justificativa e aprovação

> **Sem efeito e ocultos na tela desde 18/11/2026 (RN-57).** Não há mais justificativa, evidência nem
> aprovação; a tabela fica como registro.

| Chave | Padrão | Descrição |
|---|---|---|
| `justificativa.tamanho_minimo_observacao` | `20` | **Sem efeito desde 12/11/2026**: a observação da justificativa é opcional e o servidor não a exige mais |
| `aprovacao.etapas` | `["GESTOR"]` | Sequência de etapas exigidas |
| `aprovacao.exige_parecer_reprovacao` | `true` | Parecer escrito ao reprovar ou devolver. Desligar não dispensa o texto na prática: a máquina de estados exige motivo de ao menos 20 caracteres nessas duas transições e responde `409 TRANSICAO_INVALIDA` sem ele |
| `evidencia.tamanho_maximo_mb` | `10` | |
| `evidencia.max_por_item` | `5` | |
| `evidencia.tipos_permitidos` | `["image/jpeg","image/png","image/webp","application/pdf"]` | |

A obrigatoriedade de justificativa vinha só das faixas de criticidade (`exige_justificativa`, RN-27)
— não existe parâmetro de valor mínimo à parte (o antigo `justificativa.obrigatoria_acima_de` nunca
foi implementado). Desde 18/11/2026 o item sai sempre com `exige_justificativa = false`.

### Importação
| Chave | Padrão | Descrição |
|---|---|---|
| `importacao.produto_desconhecido` | `CRIAR_AUTOMATICAMENTE` | RN-04 |
| `importacao.permitir_quantidade_zero` | `true` | Aceita saldo zero. Na importação **por arquivo** fica sem efeito: linha com quantidade ≤ 0 é ignorada antes desta checagem (RN-03, out/2026) |
| `importacao.tamanho_maximo_mb` | `50` | Tamanho máximo do arquivo de saldo |
| `importacao.separador_decimal_padrao` | `,` | Usado quando o mapeamento não especifica, e no desempate da sugestão (RN-02) |

### Segurança
| Chave | Padrão | Descrição |
|---|---|---|
| `seguranca.max_tentativas_login` | `5` | **Sem efeito hoje**: o limite de tentativas erradas está fixo em 5 em `services/auth/bloqueioLogin.js` (por e-mail + IP, em memória) |
| `seguranca.bloqueio_minutos` | `15` | **Sem efeito hoje**: o bloqueio está fixo em 15 minutos em `services/auth/bloqueioLogin.js` |
| `auditoria.impedir_autoauditoria` | `true` | RN-36 |

A duração dos tokens não é parâmetro de `configuracoes`: vem das variáveis de ambiente
`JWT_ACCESS_EXPIRES` (`15m`) e `JWT_REFRESH_EXPIRES` (`8h`, um turno) — §8.3.

### Indicadores
| Chave | Padrão | Descrição |
|---|---|---|
| `reincidencia.min_ocorrencias` | `2` | RN-26 |
| `reincidencia.janela_meses` | `12` | |
| `score_risco.pesos` | `{"frequencia":0.4,"valor":0.3,"quantidade":0.2,"recencia":0.1}` | Seção 29. A soma é validada ao salvar: precisa dar 1 |

### Central de Auditoria (Fase 8+)
| Chave | Padrão | Descrição |
|---|---|---|
| `central.saude_loja_pesos` | `{"conformidade":0.35,"risco":0.15,"prazo":0.15,"tratativa":0.15,"reincidencia":0.1,"evolucao":0.1}` | RN-40 — pesos do índice de saúde da loja; devem somar 1 |
| `central.sla_dias_alerta` | `3` | Antecedência com que a Central conta uma auditoria como próxima da data prevista. O uso para tratativa caiu com a RN-39, revogada |
| `central.dias_auditoria_parada` | `7` | Dias desde o início a partir dos quais uma auditoria em andamento vira item da aba **Alertas** (antes "Prioridades de hoje") |

`central.sla_dias_alerta` **não é um SLA novo**: o prazo é a própria data prevista da auditoria — este
número só diz com quanta antecedência a Central avisa. Ao contrário de
`score_risco.pesos`, os pesos do índice de saúde não têm a soma validada: quem decide o
peso de cada dimensão é o administrador.

### Integração ERP (Fase 8+, seções 7 e 38)
| Chave | Padrão | Descrição |
|---|---|---|
| `erp.saldo_via_api_habilitado` | `false` | Permite `POST /erp/saldo/sincronizar` para a loja |
| `erp.movimentacao_tempo_real_habilitada` | `false` | Liga o poller automático de movimentações para a loja |

Os dois começam desligados: nenhum ERP real foi definido (Q8 abaixo continua sem resposta), então
toda loja segue importando saldo por arquivo até alguém ligar o parâmetro para ela — por loja ou
regional, como qualquer outro parâmetro do sistema.

### Notificações (motor de eventos, Fase 8+)
| Chave | Padrão | Descrição |
|---|---|---|
| `notificacao.email_habilitado` | `false` | Envia e-mail dos eventos desta loja |
| `notificacao.push_habilitado` | `false` | Push web para quem estiver inscrito (requer VAPID) |
| `notificacao.whatsapp_habilitado` | `false` | WhatsApp para quem tiver telefone (requer provedor) |
| `notificacao.indice_divergencia_alerta` | `5` | Índice de divergência (%) que dispara `ESTOQUE_INDICE_DIVERGENCIA_ALTO`. Zero desliga |
| `notificacao.dias_antecedencia_prazo` | `1` | Aviso de data prevista chegando |
| `notificacao.dias_agendada_vencida` | `1` | Dias após a data prevista sem iniciar a contagem |
| `notificacao.dias_contagem_parada` | `3` | Dias em contagem (ativa ou pausada) sem encerrar |
| `notificacao.dias_aprovacao_pendente` | `2` | Dias aguardando decisão de aprovação. **Sem efeito e oculto desde 18/11/2026** (RN-57): o evento `AUDITORIA_APROVACAO_PENDENTE` saiu do catálogo |
| `notificacao.dias_justificativa_pendente` | `2` | Dias aguardando justificativa. **Sem efeito e oculto desde 18/11/2026** (RN-57): o evento `AUDITORIA_JUSTIFICATIVA_PENDENTE` saiu do catálogo |
| `notificacao.intervalo_repeticao_horas` | `24` | Intervalo mínimo entre dois avisos iguais ao mesmo destinatário |
| `notificacao.avisar_autor` | `false` | Quem provocou o fato (agendou, finalizou…) também recebe o aviso dele. Desligado: ninguém é avisado do próprio ato. Útil em teste |

Os três canais começam desligados, pelo mesmo motivo do ERP: ninguém recebe nada até alguém
ligar o canal para a loja/regional. Os limiares em dias são globais nesta versão.

### Desempenho do auditor (Fase 9)
| Chave | Padrão | Descrição |
|---|---|---|
| `desempenho.janela_inatividade_minutos` | `10` | Minutos sem ação a partir dos quais o tempo conta como inativo |
| `desempenho.tolerancia_relogio_minutos` | `15` | Margem aceita entre o relógio do coletor e o do servidor |
| `desempenho.comparar_com_equipe` | `false` | **Sem efeito hoje**: nenhum código o lê |

### Contagem visual por IA (doc 10)
| Chave | Padrão | Descrição |
|---|---|---|
| `visual_count.max_itens_por_foto` | `50` | Máximo de unidades da mesma SKU por foto, na análise e na correção do auditor (desde 03/11/2026). O CHECK do banco aceita de 0 a 100, só como sanidade da coluna |
| `visual_count.max_tentativas_captura` | `3` | Fotos recusadas por qualidade antes de aceitar a estimativa |
| `visual_count.tamanho_maximo_mb` | `8` | Limite de negócio da foto; o teto técnico do upload é `VISUAL_COUNT_MAX_IMAGE_MB` (env) |

Os três são lidos dos parâmetros **congelados** da auditoria.

### Faixas de criticidade (seed inicial, tabela `criticidade_faixas`)
As colunas Justificativa e Evidência abaixo não têm mais efeito desde 18/11/2026 (RN-57): a faixa
continua classificando o item e exigindo a 3ª contagem, mas `exige_justificativa` e `exige_evidencia`
saem sempre `false` no resultado.

| Código | Nome | Faixa (custo) | Justificativa | Evidência | 3ª contagem |
|---|---|---|---|---|---|
| `BAIXA` | Baixa | `[0, 50)` | não | não | não |
| `MEDIA` | Média | `[50, 250)` | sim | não | não |
| `ALTA` | Alta | `[250, 1000)` | sim | sim | não |
| `CRITICA` | Crítica | `[1000, ∞)` | sim | sim | sim |

O seed também grava os motivos de divergência (`MOTIVOS_PADRAO`, 13 motivos) e os motivos de
devolução/reprovação de etapa de aprovação (`MOTIVOS_DEVOLUCAO_PADRAO`, 6 motivos, filtrados por
`aplicavel_a` = `DEVOLVIDA` \| `REPROVADA` \| `AMBOS`), todos editáveis pelo administrador.

---

## 8.2 Decisões de negócio que precisam da empresa

Estas **não** têm resposta técnica correta — dependem da política de auditoria da empresa.
Cada uma tem um padrão assumido para não bloquear o desenvolvimento; confirmar antes da fase indicada.

| # | Questão | Padrão assumido | Impacta |
|---|---|---|---|
| Q1 | Contagem 2 = teórica ⇒ conta como **conforme** na acuracidade, ou o erro da 1ª contagem já "marca" o item? | Conta como **conforme** (`CONFORME_APOS_RECONTAGEM`) — a acuracidade mede o estoque, não o auditor | Fase 4 (RN-18, RN-23) |
| Q2 | Auditoria é sempre **total** ou existe rotativa/cíclica por categoria? | Total por padrão; cíclica por categoria disponível desde a Fase 8+ (`tipo=CICLICA` + `categorias`) — escolha manual por auditoria, sem plano de rotação automático nem cron | Fase 3 / 8+ |
| Q3 | Aprovação é só do Gestor de Auditoria, ou tem etapa de Diretoria acima de certo valor? | **Respondida em 18/11/2026 (RN-57):** não há aprovação; Auditor ou Gestor de Auditoria finaliza | Fase 5 |
| Q4 | O Gestor da Loja pode ver as divergências **antes** da aprovação, ou só o resultado final? | Vê após `CONTAGEM_FINALIZADA`, para justificar: é quando o resultado passa a existir, sem recorte por status no servidor | Fase 5 (RN-35) |
| Q5 | Existe tolerância aceitável (ex.: divergência < R$ 20 é ignorada)? | Zero tolerância; tudo é registrado e classificado | Fase 4 |
| Q6 | Movimentações durante a auditoria: a loja fecha, ou continua vendendo? | Estrutura pronta (RN-15); lançamento manual desde a Fase 5, sincronização automática via ERP disponível desde a Fase 8+ (seção 38) — desligada por padrão até haver ERP real | Fase 5 / 8+ |
| Q7 | Produtos com número de série / lote / validade precisam de contagem individualizada? | Não na v1; `produtos.controla_serial` já reservado | Fase 3 |
| Q8 | Qual ERP fornece o saldo, e ele expõe API? | **Ainda sem resposta.** Arquivo CSV/XLSX continua sendo o caminho padrão; a camada de integração isolada foi construída na Fase 8+ (`backend/src/services/erp/erpDriver.js`, driver `mock`/`http` por `ERP_DRIVER`) para o dia em que a resposta chegar — trocar de driver não muda nenhum service. Enquanto isso, `ERP_DRIVER=mock` simula um ERP para demonstração | Fase 8+ |
| Q9 | O custo do relatório é custo médio, custo de reposição ou custo da última entrada? | O que vier na coluna do arquivo, congelado no snapshot | Fase 2 |
| Q10 | Quantas lojas, quantos SKUs por loja e quantas auditorias por ano? | ~1.200 SKUs/loja (exemplo do documento); dimensionamento a confirmar | Fase 6 (carga) |
| Q11 | Auditor conta com o app enquanto anda, ou anota e digita depois? | Bipagem em tempo real com fila offline | Fase 3 |
| Q12 | Existe integração de identidade corporativa (AD / Google Workspace / SSO)? | Login local com e-mail e senha | Fase 1 |
| Q13 | Por quanto tempo evidências e auditorias devem ser retidas? | Indefinidamente (soft delete) | Fase 8 |
| Q14 | Quem pode reabrir uma auditoria finalizada? | Somente ADMIN (permissão `auditoria.reabrir` fora do perfil Gestor) | Fase 5 |
| Q15 | Onde o sistema será hospedado (servidor interno, VPS, nuvem)? | Docker Compose em servidor Linux | Fase 8 |

---

## 8.3 Variáveis de ambiente (`.env.example`)

Núcleo (o arquivo completo, comentado, é a referência: `.env.example` na raiz do repositório):

```bash
NODE_ENV=development
PORT=3000
API_BASE_URL=http://localhost:3000
FRONTEND_URL=http://localhost:8080
TZ=America/Sao_Paulo

DATABASE_HOST=postgres
DATABASE_PORT=5432
DATABASE_NAME=stocklens
DATABASE_USER=stocklens_app
DATABASE_PASSWORD=
DATABASE_SSL=false
DATABASE_POOL_MAX=20
DATABASE_STATEMENT_TIMEOUT_MS=30000
DATABASE_URL=postgres://stocklens_app:<senha>@postgres:5432/stocklens   # só o node-pg-migrate

JWT_SECRET=
JWT_REFRESH_SECRET=
JWT_ACCESS_EXPIRES=15m
JWT_REFRESH_EXPIRES=8h
BCRYPT_ROUNDS=12

STORAGE_DRIVER=local          # local | s3
STORAGE_LOCAL_PATH=/app/uploads
STORAGE_MAX_FILE_MB=10
# S3_ENDPOINT= S3_BUCKET= S3_ACCESS_KEY= S3_SECRET_KEY= S3_REGION=

USUARIO_IMPORTACAO_MAX_LINHAS=1000

LOG_LEVEL=info
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX=300
RATE_LIMIT_LOGIN_IP_MAX=40
RATE_LIMIT_REFRESH_MAX=120
LOGIN_ATRASO_LIMIAR_FALHAS=30  # falhas/15 min para um e-mail, somando IPs, a partir das quais o login dele passa a esperar
LOGIN_ATRASO_MAX_MS=5000       # teto do atraso progressivo (1 s, 2 s, 4 s...); não bloqueia ninguém
SESSAO_REVALIDACAO_TTL_SEGUNDOS=15  # 0-300; janela máxima p/ desativação/logout valer em outro processo (0 = consulta a cada requisição)
RATE_LIMIT_IA_MAX=20          # análises de foto por usuário/minuto (chamada paga)
RATE_LIMIT_UPLOAD_MAX=40
TRUST_PROXY_HOPS=1            # 2 em produção
CORS_ORIGINS=http://localhost:8080

VISUAL_COUNT_ENABLED=false
# OPENAI_API_KEY=
OPENAI_VISION_MODEL=gpt-6-luna
OPENAI_TIMEOUT_MS=20000
VISUAL_COUNT_MAX_IMAGE_MB=8

SEED_ADMIN_EMAIL=
SEED_ADMIN_PASSWORD=
```

Os demais grupos do `.env.example` — integração ERP (`ERP_*`), e-mail (`EMAIL_*`, `MAIL_*`,
`APP_PUBLIC_URL`), WhatsApp (`WHATSAPP_*`, `EVOLUTION_*`), varredura de notificações
(`NOTIFICACAO_*_INTERVAL_MS`, `NOTIFICACAO_POLL_ENABLED`), cache (`CACHE_*`, `REDIS_URL`) e push web
(`VAPID_*`) — começam todos em `mock`/`memory`/desligado. `config/env.js` também aceita, com padrão,
`LOJA_IMPORTACAO_MAX_LINHAS`, `IMPORTACAO_MAX_LINHAS` e `IMPORTACAO_XLSX_MAX_DESCOMPACTADO_MB`; e, sem
padrão, `PUSH_ENDPOINT_HOSTS_EXTRA`.

`config/env.js` valida todas com zod no boot. Falta de `JWT_SECRET` em produção **derruba a
aplicação na inicialização** — nunca gera segredo aleatório silenciosamente (invalidaria todas as
sessões a cada restart). Também derrubam o boot: em produção, segredos JWT com valor de exemplo ou
iguais entre si; em qualquer ambiente, driver `http`/`smtp`/`evolution`/`redis` sem a configuração
correspondente, só uma das chaves VAPID, e `VISUAL_COUNT_ENABLED=true` sem `OPENAI_API_KEY`.
