import Router from './core/router.js';
import sessao from './services/sessao.js';
import appStore from './core/store.js';
import authApi from './services/api/authApi.js';
import toast from './components/ui/Toast.js';
import { rotaInicial } from './services/inicio.js';
import { criarEnviadorDoShell } from './services/offline/precacheShell.js';
import painelCache from './services/offline/painelCache.js';
import { statusEncerraSessao } from './services/politicaDeRefresh.js';

/**
 * Bootstrap da aplicação.
 *
 * Ordem importa: restaurar a sessão do storage ANTES de iniciar o router,
 * senão a primeira resolução de rota vê o usuário como anônimo e redireciona
 * para o login mesmo com sessão válida.
 */

const raiz = document.getElementById('app');

const router = new Router(raiz)
  .registrar('/', () => import('./pages/dashboard/DashboardPage.js'), { titulo: 'Início' })
  .registrar('/login', () => import('./pages/login/LoginPage.js'), {
    publica: true,
    titulo: 'Entrar',
  })
  .registrar('/esqueci-senha', () => import('./pages/login/EsqueciSenhaPage.js'), {
    publica: true,
    titulo: 'Esqueci minha senha',
  })
  .registrar('/trocar-senha', () => import('./pages/login/TrocarSenhaPage.js'), {
    titulo: 'Alterar senha',
  })
  // Central de notificações e preferências pessoais — sem `permissao`, de
  // propósito: são "o que é meu" (como Alterar senha acima), não um módulo
  // controlado por perfil. Todo usuário autenticado enxerga a própria caixa
  // de entrada.
  .registrar('/notificacoes', () => import('./pages/notificacoes/NotificacoesPage.js'), {
    titulo: 'Notificações',
  })
  .registrar(
    '/preferencias-notificacoes',
    () => import('./pages/notificacoes/PreferenciasNotificacaoPage.js'),
    { titulo: 'Preferências de notificação' },
  )
  // Regras de envio: evento -> quem recebe -> canal. Administrativa — quem
  // recebe mensagem corporativa em nome da empresa não é "o que é
  // meu" como as duas rotas acima.
  .registrar(
    '/notificacoes/regras',
    () => import('./pages/notificacoes/RegrasNotificacaoPage.js'),
    { titulo: 'Regras de envio', permissao: 'notificacao.regras_gerenciar' },
  )
  // Histórico de envios (e-mail/WhatsApp/push): o que saiu, para quem, o que falhou.
  .registrar(
    '/notificacoes/envios',
    () => import('./pages/notificacoes/EnviosNotificacaoPage.js'),
    { titulo: 'Envios de notificação', permissao: 'notificacao.regras_gerenciar' },
  )
  // Indicadores — o painel executivo (seção 44). SEM `permissao` no
  // roteador, de propósito: era o destino pós-login de quem não tem
  // `indicador.visualizar` antes do Auditor ganhar a própria home
  // (`/meu-desempenho` — ver `rotaInicial()` em `services/inicio.js`), e
  // continua sendo o fallback para qualquer perfil futuro que também caia
  // fora dos dois casos tratados ali. Um gate aqui bloquearia a navegação de
  // quem cai neste fallback — ficaria um 403 do roteador em vez da própria
  // página. Ela já se auto-protege com `sessao.pode('indicador.visualizar')`
  // e mostra `#renderSemAcesso()` para quem não tem, que é o comportamento
  // certo para esta rota.
  .registrar('/dashboard', () => import('./pages/dashboard/DashboardPage.js'), {
    titulo: 'Indicadores',
  })
  // Central de Auditoria — a home do Gestor de Auditoria (ver
  // `services/inicio.js`). Mesma permissão do painel executivo, de
  // propósito: ela já separa quem pode ver indicadores de rede (ADMIN,
  // Gestor de Auditoria, Gestor de Loja e Diretoria) de quem não pode (o
  // auditor). O recorte por escopo é do servidor, em toda consulta.
  .registrar('/central', () => import('./pages/central/CentralPage.js'), {
    titulo: 'Central de Auditoria', permissao: 'indicador.visualizar',
  })
  // "Prioridades de hoje" — a aba de ação que saiu de dentro da Central. Mesma
  // permissão: é o mesmo recorte da mesma pergunta, respondido item a item em
  // vez de em agregado. O servidor devolve 403 ao AUDITOR nas duas.
  .registrar('/prioridades', () => import('./pages/prioridades/PrioridadesPage.js'), {
    titulo: 'Alertas', permissao: 'indicador.visualizar',
  })

  .registrar('/auditorias', () => import('./pages/auditorias/AuditoriasPage.js'), {
    titulo: 'Auditorias', permissao: 'auditoria.listar',
  })
  .registrar('/auditorias/nova', () => import('./pages/auditorias/AuditoriaNovaPage.js'), {
    titulo: 'Nova auditoria', permissao: 'auditoria.criar',
  })
  // Rotas específicas antes da paramétrica: "/auditorias/nova" não pode
  // ser capturada por "/auditorias/:id".
  .registrar('/auditorias/:id/importacao', () => import('./pages/auditorias/ImportacaoPage.js'), {
    titulo: 'Importar saldo', permissao: 'auditoria.importar',
  })
  .registrar('/auditorias/:id/saldo', () => import('./pages/auditorias/SaldoPage.js'), {
    titulo: 'Saldo importado', permissao: 'auditoria.importar',
  })
  // Mapeamento da auditoria finalizada (RN-49): saldo, bipado, divergência e
  // quem bipou onde, por SKU. O servidor decide quem pode ver (mesma permissão
  // das divergências) e recusa antes de a auditoria finalizar.
  .registrar('/auditorias/:id/mapeamento', () => import('./pages/auditorias/MapeamentoPage.js'), {
    titulo: 'Mapeamento', permissao: 'auditoria.listar',
  })
  // Contagem por Setores (S01) — visão geral dos setores da auditoria para o
  // Auditor, antes da rota paramétrica pelo mesmo motivo de importacao/saldo
  // acima. Composição validada em `/mockups/auditorias/setores`.
  .registrar('/auditorias/:id/setores', () => import('./pages/auditorias/SetoresPage.js'), {
    titulo: 'Setores', permissao: 'auditoria.contar',
  })
  // Reordenar/renomear setores (S02) — precisa vir ANTES da paramétrica
  // `/setores/:areaId` (S03) logo abaixo: o router (`core/router.js`) usa a
  // primeira rota cujo padrão casar, e `:areaId` casaria "reordenar" como se
  // fosse um ID de área.
  .registrar(
    '/auditorias/:id/setores/reordenar',
    () => import('./pages/auditorias/SetoresReordenarPage.js'),
    { titulo: 'Organizar setores', permissao: 'auditoria.editar' },
  )
  // Todos os setores concluídos (S07) — mesma explicação de ordem: precisa
  // vir ANTES da paramétrica `/setores/:areaId` logo abaixo, senão
  // "concluido" seria capturado como se fosse um ID de área.
  .registrar(
    '/auditorias/:id/setores/concluido',
    () => import('./pages/auditorias/SetoresConcluidosPage.js'),
    { titulo: 'Setores concluídos', permissao: 'auditoria.contar' },
  )
  // Detalhe do setor / iniciar contagem (S03) — depois de "reordenar"/
  // "concluido" acima, pelo motivo explicado ali. Composição validada em
  // `/mockups/auditorias/setores/detalhe`.
  .registrar(
    '/auditorias/:id/setores/:areaId',
    () => import('./pages/auditorias/SetorDetalhePage.js'),
    { titulo: 'Setor', permissao: 'auditoria.contar' },
  )
  // Setor finalizado / próximo (S06) — depois da paramétrica curta acima:
  // esta é mais específica (3 segmentos), sem colisão real de padrão, mas
  // mantida perto da S03 por proximidade de assunto.
  .registrar(
    '/auditorias/:id/setores/:areaId/concluido',
    () => import('./pages/auditorias/SetorConcluidoPage.js'),
    { titulo: 'Setor finalizado', permissao: 'auditoria.contar' },
  )
  // Pendências antes de "/contagem": o padrão da rota de contagem não casa
  // caminhos mais profundos, mas manter a ordem explícita evita que uma
  // mudança futura no compilador de rotas troque o significado das duas.
  .registrar(
    '/auditorias/:id/contagem/pendencias',
    () => import('./pages/contagem/PendenciasPage.js'),
    { titulo: 'Códigos não identificados', permissao: 'auditoria.finalizar_contagem' },
  )
  .registrar('/auditorias/:id/contagem', () => import('./pages/contagem/ContagemPage.js'), {
    titulo: 'Contagem', permissao: 'auditoria.contar',
  })
  // Contagem visual por IA (VC01-VC06) — validada como mockup em
  // `/mockups/auditorias/contagem/foto*` (aprovado). Cinco rotas próprias,
  // fora do padrão `/contagem/:areaId` de baixo: a foto tem passos que a
  // bipagem simples não tem (identificar → capturar → analisar → confirmar
  // → acumulado → finalizar), e cada um é uma tela cheia dedicada. Antes de
  // `/contagem/:areaId` pelo mesmo motivo de sempre — "foto" não pode ser
  // interpretado como um `:areaId`.
  .registrar(
    '/auditorias/:id/contagem/foto',
    () => import('./pages/contagem/foto/ContagemFotoIdentificarPage.js'),
    { titulo: 'Contar produto', permissao: 'auditoria.contar' },
  )
  .registrar(
    '/auditorias/:id/contagem/foto/capturar',
    () => import('./pages/contagem/foto/ContagemFotoCapturaPage.js'),
    { titulo: 'Capturar foto', permissao: 'auditoria.contar' },
  )
  .registrar(
    '/auditorias/:id/contagem/foto/analisando',
    () => import('./pages/contagem/foto/ContagemFotoAnalisandoPage.js'),
    { titulo: 'Analisando foto', permissao: 'auditoria.contar' },
  )
  .registrar(
    '/auditorias/:id/contagem/foto/resultado',
    () => import('./pages/contagem/foto/ContagemFotoResultadoPage.js'),
    { titulo: 'Resultado da foto', permissao: 'auditoria.contar' },
  )
  .registrar(
    '/auditorias/:id/contagem/foto/acumulado',
    () => import('./pages/contagem/foto/ContagemFotoAcumuladoPage.js'),
    { titulo: 'Acumulado da SKU', permissao: 'auditoria.contar' },
  )
  .registrar(
    '/auditorias/:id/contagem/foto/sucesso',
    () => import('./pages/contagem/foto/ContagemFotoSucessoPage.js'),
    { titulo: 'SKU finalizada', permissao: 'auditoria.contar' },
  )
  // Contagem por Setores (S04): mesma `ContagemPage.js` acima, com `:areaId`
  // na rota — o setor fica fixo no cabeçalho em vez do `<select>` livre.
  // Depois de "/pendencias" e da rota curta pelo mesmo motivo de sempre:
  // `:areaId` casaria "pendencias" também se viesse antes. Composição
  // validada em `/mockups/auditorias/setores/contagem`.
  .registrar(
    '/auditorias/:id/contagem/:areaId',
    () => import('./pages/contagem/ContagemPage.js'),
    { titulo: 'Contagem', permissao: 'auditoria.contar' },
  )
  // Finalizar setor (S05) — reaproveita `POST /:id/areas/:areaId/concluir`
  // já existente (nenhuma rota nova de backend). Composição validada em
  // `/mockups/auditorias/setores/finalizar`.
  .registrar(
    '/auditorias/:id/contagem/:areaId/finalizar',
    () => import('./pages/auditorias/SetorFinalizarPage.js'),
    { titulo: 'Finalizar setor', permissao: 'auditoria.area_concluir' },
  )
  .registrar(
    '/auditorias/:id/divergencias',
    () => import('./pages/divergencias/DivergenciasPage.js'),
    // `auditoria.ajustar_quantidade`: o auditor vê as divergências e edita a
    // quantidade (recontagem por edição, 03/11/2026).
    { titulo: 'Divergências', permissao: ['auditoria.analisar', 'relatorio.visualizar', 'auditoria.ajustar_quantidade'] },
  )
  .registrar(
    '/auditorias/:id/encerramento',
    () => import('./pages/auditorias/EncerramentoPage.js'),
    // `auditoria.finalizar`: o Auditor também finaliza (18/11/2026).
    { titulo: 'Encerramento', permissao: ['auditoria.analisar', 'relatorio.visualizar', 'auditoria.finalizar'] },
  )
  .registrar(
    '/auditorias/:id/timeline',
    () => import('./pages/auditorias/TimelineAuditoriaPage.js'),
    { titulo: 'Timeline da auditoria', permissao: ['auditoria.analisar', 'relatorio.visualizar'] },
  )
  .registrar('/auditorias/:id', () => import('./pages/auditorias/AuditoriaDetalhePage.js'), {
    titulo: 'Auditoria', permissao: 'auditoria.listar',
  })

  // Agenda de Auditorias (RN-42) — calendário das auditorias PROGRAMADAS.
  // Permissão própria (`agenda.visualizar`); o AUDITOR também a tem desde 18/11/2026.
  .registrar('/agenda', () => import('./pages/agenda/AgendaPage.js'), {
    titulo: 'Agenda de Auditorias', permissao: 'agenda.visualizar',
  })

  // Não Conformidades — a tela de REDE sobre divergência e tratativa.
  // Existia só por auditoria; a Central tinha virado a lista de rede que
  // faltava, e agora só aponta para cá. Mesma permissão das rotas de
  // resultado por auditoria: o AUDITOR tem as duas (RN-58); o que o
  // servidor lhe nega durante a contagem é o saldo (403 `SALDO_OCULTO`, RN-07).
  .registrar('/nao-conformidades', () => import('./pages/naoConformidades/NaoConformidadesPage.js'), {
    titulo: 'Conformidade', permissao: ['auditoria.analisar', 'relatorio.visualizar'],
  })

  .registrar('/lojas', () => import('./pages/lojas/LojasPage.js'), {
    titulo: 'Lojas', permissao: 'loja.listar',
  })
  .registrar('/regionais', () => import('./pages/regionais/RegionaisPage.js'), {
    titulo: 'Regionais', permissao: 'loja.listar',
  })
  .registrar('/marcas', () => import('./pages/marcas/MarcasPage.js'), {
    titulo: 'Marcas', permissao: 'loja.listar',
  })
  .registrar('/lojas/importar', () => import('./pages/lojas/ImportarLojasPage.js'), {
    titulo: 'Importar lojas', permissao: 'loja.importar',
  })
  // Catálogo ÚNICO de SKUs, igual para todas as lojas (migration 1700000052).
  .registrar('/produtos', () => import('./pages/produtos/ProdutosPage.js'), {
    titulo: 'Produtos', permissao: 'produto.listar',
  })
  .registrar('/usuarios', () => import('./pages/usuarios/UsuariosPage.js'), {
    titulo: 'Usuários', permissao: 'usuario.listar',
  })
  // Rota fixa antes de qualquer paramétrica em /usuarios (não há hoje, mas
  // segue a mesma disciplina de /auditorias/nova).
  //
  // O router só sabe fazer "qualquer uma destas permissões" (`.some`), nunca
  // "todas estas" — então o gate aqui é `perfil.gerenciar`, a mais estreita
  // das duas que a importação exige (backend: `authorizeTodas([usuario.criar,
  // perfil.gerenciar])`, `routes/usuarios.routes.js`). A página confere a
  // outra (`usuario.criar`) por conta própria ao montar, e o backend segue
  // validando as duas de qualquer forma — isto aqui só evita mostrar a tela
  // para quem o servidor recusaria de cara.
  .registrar('/usuarios/importar', () => import('./pages/usuarios/ImportarUsuariosPage.js'), {
    titulo: 'Importar usuários', permissao: 'perfil.gerenciar',
  })
  .registrar('/configuracoes', () => import('./pages/configuracoes/ConfiguracoesPage.js'), {
    // Configurações e Auditoria do Sistema: só o ADMIN (perfil, não só
    // permissão — o servidor exige o mesmo).
    titulo: 'Configurações', permissao: 'configuracao.listar', perfil: 'ADMIN',
  })
  .registrar('/logs', () => import('./pages/logs/LogAtividadesPage.js'), {
    titulo: 'Auditoria do Sistema', permissao: 'log.visualizar', perfil: 'ADMIN',
  })
  // Recontagem por setor atribuído: o que recontar nos MEUS setores.
  .registrar('/auditorias/:id/recontagem', () => import('./pages/auditorias/RecontagemPage.js'), {
    titulo: 'Recontagem', permissao: 'auditoria.contar',
  })
  // Home do AUDITOR: as auditorias abertas dele e o botão de contar
  // (`services/inicio.js`). `perfil` pelo mesmo motivo de "Meu Desempenho".
  .registrar('/minhas-auditorias', () => import('./pages/auditorias/MinhasAuditoriasPage.js'), {
    titulo: 'Minhas auditorias', permissao: 'auditoria.listar', perfil: ['AUDITOR', 'AJUDANTE'],
  })
  .registrar('/meu-desempenho', () => import('./pages/desempenho/MeuDesempenhoHomePage.js'), {
    // `perfil` (não só `permissao`) porque "Meu Desempenho" é exclusivo do
    // AUDITOR mesmo para o ADMIN — ver nota em `core/router.js`. É a HOME do
    // Auditor (`services/inicio.js`) — 8 KPIs individuais, sem gráfico.
    titulo: 'Meu Desempenho', permissao: 'desempenho.visualizar', perfil: 'AUDITOR',
  })
  // Rota específica antes da paramétrica, mesmo cuidado de sempre: "equipe"
  // sozinho não pode ser capturado como se fosse um valor de ":auditorId".
  .registrar('/desempenho/equipe', () => import('./pages/desempenho/EquipeDesempenhoPage.js'), {
    titulo: 'Desempenho da Equipe', permissao: 'desempenho.equipe_visualizar',
  })
  .registrar(
    '/desempenho/equipe/:auditorId',
    () => import('./pages/desempenho/PerfilAuditorPage.js'),
    {
      titulo: 'Perfil do auditor',
      // Qualquer uma das duas: o gestor chega direto (própria equipe); a
      // Diretoria/Admin chega depois de navegar gestor → equipe (nunca tem
      // `equipe_visualizar` sozinha — ver `constants.js` no backend).
      permissao: ['desempenho.equipe_visualizar', 'desempenho.organizacao_visualizar'],
    },
  )
  // Navegação organizacional (Diretoria/Admin — correção de hierarquia de
  // acesso): Gestor → Equipe → Auditor. O último nível reaproveita a rota
  // "/desempenho/equipe/:auditorId" acima, não tem rota própria.
  .registrar('/desempenho/organizacao', () => import('./pages/desempenho/OrganizacaoPessoasPage.js'), {
    titulo: 'Equipes', permissao: 'desempenho.organizacao_visualizar',
  })
  .registrar('/desempenho/pessoa/:usuarioId', () => import('./pages/desempenho/PessoaDesempenhoPage.js'), {
    titulo: 'Desempenho da pessoa', permissao: 'desempenho.organizacao_visualizar',
  })
  .registrar(
    '/desempenho/organizacao/:gestorId',
    () => import('./pages/desempenho/OrganizacaoEquipesPage.js'),
    { titulo: 'Equipes do gestor', permissao: 'desempenho.organizacao_visualizar' },
  )
  .registrar(
    '/desempenho/organizacao/:gestorId/:tipo/:equipeId',
    () => import('./pages/desempenho/EquipeOrganizacaoPage.js'),
    { titulo: 'Equipe', permissao: 'desempenho.organizacao_visualizar' },
  )

  .registrar('/indicadores/ranking-lojas', () => import('./pages/indicadores/RankingLojasPage.js'), {
    titulo: 'Ranking de lojas', permissao: 'indicador.visualizar',
  })
  .registrar('/indicadores/ranking-produtos', () => import('./pages/indicadores/RankingProdutosPage.js'), {
    titulo: 'Ranking de produtos', permissao: 'indicador.visualizar',
  })
  .registrar(
    '/indicadores/evolucao-loja/:lojaId',
    () => import('./pages/indicadores/EvolucaoLojaPage.js'),
    { titulo: 'Evolução da loja', permissao: ['indicador.visualizar', 'indicador.historico_loja'] },
  );

// Sessão encerrada em qualquer ponto da aplicação leva de volta ao login.
sessao.addEventListener('sessao:encerrada', (evento) => {
  // O painel guardado para contar sem rede é do usuário que saiu. A fila de leituras NÃO sai
  // daqui: ainda precisa subir, e já tem dono por usuário.
  painelCache.limpar();
  if (evento.detail?.motivo === 'EXPIRADA') {
    toast.aviso('Sua sessão expirou. Entre novamente.');
  }
  if (location.pathname !== '/login') {
    router.navegar('/login', { substituir: true });
  }
});

// Senha provisória (cadastro novo ou reset): a API recusa tudo menos a troca de senha, então
// qualquer tela que tenha chamado a API leva o usuário para lá, uma vez só.
sessao.addEventListener('sessao:senha-provisoria', () => {
  if (location.pathname === '/trocar-senha') return;
  toast.aviso('Defina uma nova senha para continuar.');
  router.navegar('/trocar-senha', { substituir: true });
});

appStore.observar('online', (online) => {
  if (online) toast.sucesso('Conexão restabelecida.', { duracao: 3000 });
  else toast.aviso('Sem conexão. As ações serão sincronizadas quando a rede voltar.');
});

// PWA (coletor Zebra/Honeywell, celular do auditor): cache do shell para
// seguir funcionando com a rede instável. Feature-detect simples — não
// existe em todo navegador legado, e a aplicação funciona igual sem ele,
// só sem o offline do shell em si (os dados já são cobertos à parte).
if ('serviceWorker' in navigator) {
  // Entrega ao Service Worker tudo o que a página já carregou (JS das rotas, CSS), para
  // recarregar sem rede reabrir a tela — inclusive na primeira visita, em que os módulos
  // chegaram antes de o worker assumir a página.
  // O buffer padrão (250 entradas) enche com os módulos de uma rota grande.
  performance.setResourceTimingBufferSize?.(1000);
  const guardarShell = criarEnviadorDoShell({
    origem: location.origin,
    listarRecursos: () => performance.getEntriesByType('resource').map((r) => r.name),
    enviar: async (mensagem) => {
      const registro = await navigator.serviceWorker.ready;
      registro.active?.postMessage(mensagem);
    },
  });
  const guardarShellSemErro = () => guardarShell().catch(() => {});

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js')
      .then(guardarShellSemErro)
      .catch((erro) => {
        console.warn('[main] service worker não registrado:', erro);
      });
  });
  // Cada rota nova traz módulos próprios (import dinâmico).
  router.aoMudar(() => setTimeout(guardarShellSemErro, 1500));
}

async function iniciar() {
  const temSessao = sessao.restaurar();

  if (temSessao) {
    // O access token vive apenas em memória: depois de um reload é preciso
    // trocar o refresh token por um novo par antes da primeira rota.
    try {
      const dados = await authApi.eu();
      sessao.guardarAcesso(dados);
      // Só "/" é redirecionado — a raiz é a única URL ambígua ("me leve para
      // onde eu costumo começar"). `/dashboard` NÃO entra aqui, e isso já foi
      // um bug: com Indicadores morando nessa rota, abrir ou recarregar
      // `/dashboard` caía na Central e a tela de Indicadores ficava
      // inalcançável por URL (só pelo menu, que navega sem passar por aqui).
      // Trocar a URL antes de `router.iniciar()` evita montar uma tela por um
      // instante para logo em seguida substituí-la.
      const inicial = rotaInicial();
      if (dados.usuario?.deve_trocar_senha) {
        // Recarregar a página não escapa da troca obrigatória.
        if (location.pathname !== '/trocar-senha') history.replaceState({}, '', '/trocar-senha');
      } else if (location.pathname === '/' && inicial !== location.pathname) {
        history.replaceState({}, '', inicial);
      }
    } catch (erro) {
      // Falha passageira no boot (rede, 503, 429) não é sessão expirada: o refresh token pode
      // continuar válido, só não deu para confirmar agora. Encerrar a sessão
      // aqui apagaria um login bom por uma falha de rede — a app segue com
      // o que já tinha no storage, e a tela normal (não o boot) é quem vai
      // mostrar o toast de "sem conexão" quando o listener de `online` disparar.
      // Só 401/403 acaba com a sessão (e o `http` já a encerrou ao ver o refresh
      // recusado: `autenticado` evita o segundo aviso). 503, 429 e rede ficam.
      if (statusEncerraSessao(erro?.status) && sessao.autenticado) sessao.encerrar('EXPIRADA');
    }
  }

  raiz.removeAttribute('data-estado');
  await router.iniciar();
}

iniciar().catch((erro) => {
  console.error('[main] falha ao iniciar a aplicação:', erro);
  raiz.replaceChildren();
  raiz.append(
    Object.assign(document.createElement('p'), {
      className: 'boot__msg',
      textContent: 'Não foi possível iniciar a aplicação. Recarregue a página.',
    }),
  );
});
