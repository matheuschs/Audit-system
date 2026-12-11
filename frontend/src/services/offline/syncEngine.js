import scanQueue from './scanQueue.js';
import fotoQueue from './fotoQueue.js';
import contagemApi from '../api/contagemApi.js';
import { mensagemDoErro } from '../../services/erros.js';
import sessao from '../sessao.js';
import { classificarErroDeEnvio, recuoRecuperavelMs } from './politicaDeEnvio.js';
import {
  aEnviar, classificarErroDeEnvioRecusadas, confirmadosDoEnvio, montarLote,
} from './politicaRecusadas.js';

/**
 * Motor de sincronização.
 *
 * O ciclo é sempre o mesmo: pega um lote da fila, manda, e remove da fila
 * **apenas** o que o servidor confirmou (`aceitos` ou `duplicados`). Nada é
 * removido por otimismo. Um `catch` que limpasse a fila em caso de dúvida
 * transformaria instabilidade de rede em estoque contado a menos, sem
 * nenhum rastro de que aconteceu.
 *
 * Eventos emitidos (todos com `detail`):
 *   · `estado`      — { estado, pendentes }
 *   · `progresso`   — o progresso agregado devolvido pelo servidor
 *   · `pendencias`  — códigos que o servidor não reconheceu (RN-10)
 *   · `rejeitados`  — leituras que o servidor recusou, com o motivo
 *   · `fotos`       — { pendentes } fotos de produto sem SKU ainda por subir
 *   · `pausada`     — o servidor recusou por contagem pausada (leituras ficam)
 *   · `retomada`    — um envio passou depois de uma pausa
 *   · `recusadas`   — { total, naoEnviadas } recusadas guardadas neste aparelho (RN-70)
 *   · `recusadas-descartadas` — { total } a auditoria já foi encerrada: a fila das recusadas saiu
 *
 * Cada leitura da fila tem dono (`usuario_id`, gravado ao bipar). O motor só
 * envia as do usuário da sessão atual, com o token dele; as de outro usuário
 * do mesmo aparelho ficam intactas na fila, sem aviso, e sobem quando ele
 * voltar a entrar. Leituras antigas, sem dono, passam a ser de quem estiver
 * logado no primeiro envio, mas só se ele for o último usuário ativo no aparelho.
 *
 * Leitura que o servidor recusa em definitivo (4xx de negócio: setor apagado,
 * contagem encerrada) vira "recusada" na fila — guardada, mas fora do envio e
 * da contagem de pendentes — e NÃO trava as seguintes. Ela não fica só no
 * aparelho: sobe como pendência do gestor (`#enviarRecusadas`, RN-70) e só é
 * marcada como enviada depois do 201.
 *
 * Fotos sobem DEPOIS das leituras: a rota da foto é pelo `client_uuid` da
 * leitura, que precisa já existir no servidor.
 */

const CHAVE_DISPOSITIVO = 'sl.dispositivo_id';

/** Código de recusa do servidor para contagem pausada (`scanService.REJEICAO`). */
const CODIGO_PAUSADA = 'CONTAGEM_PAUSADA';
/** Com a contagem pausada, tenta reenviar a cada 15 s em vez de 4 s. */
const INTERVALO_PAUSADA_MS = 15_000;

/** Identidade estável do aparelho — entra em cada leitura, para rastreio. */
export function dispositivoId() {
  try {
    let id = localStorage.getItem(CHAVE_DISPOSITIVO);
    if (!id) {
      id = (crypto.randomUUID?.() ?? String(Date.now())).replace(/-/g, '').slice(0, 32);
      localStorage.setItem(CHAVE_DISPOSITIVO, id);
    }
    return id;
  } catch {
    return null;
  }
}

function dispositivoInfo() {
  return {
    ua: navigator.userAgent?.slice(0, 300),
    plataforma: navigator.platform ?? undefined,
  };
}

export class SyncEngine extends EventTarget {
  #auditoriaId;
  #contagemId;
  #areaId;
  #lote;
  #intervalo;
  #timer = null;
  #rodando = false;
  #emCurso = false;
  #falhasSeguidas = 0;
  #pausadaDesde = null;
  #ultimaTentativaPausada = 0;
  #forcar = false;
  #suspenso = false;
  #usuarioAtual;
  #falhasRecusadas = 0;
  #recusadasAdiadasAte = 0;

  constructor({
    auditoriaId, contagemId, areaId, lote = 25, intervalo = 4000,
    usuarioAtual = () => sessao.usuario?.id,
  }) {
    super();
    this.#usuarioAtual = usuarioAtual;
    this.#auditoriaId = auditoriaId;
    this.#contagemId = contagemId;
    this.#areaId = areaId ?? null;
    this.#lote = lote;
    this.#intervalo = intervalo;
  }

  definirArea(areaId) {
    this.#areaId = areaId ?? null;
  }

  iniciar() {
    if (this.#rodando) return;
    this.#rodando = true;
    this.#timer = setInterval(() => this.sincronizar(), this.#intervalo);
    window.addEventListener('online', this.#aoVoltarRede);
    this.sincronizar();
  }

  parar() {
    this.#rodando = false;
    clearInterval(this.#timer);
    this.#timer = null;
    window.removeEventListener('online', this.#aoVoltarRede);
  }

  #aoVoltarRede = () => {
    this.#falhasSeguidas = 0;
    this.#recusadasAdiadasAte = 0;
    this.sincronizar();
  };

  /**
   * Executa `fn` com o envio suspenso, esperando o lote em voo terminar.
   *
   * Para desfazer uma leitura que ainda está na fila: sem isto, o lote que
   * a contém podia subir ao mesmo tempo em que ela é tirada da fila, e o
   * servidor ficaria com uma leitura que o auditor acha que desfez.
   */
  async comEnvioSuspenso(fn) {
    this.#suspenso = true;
    try {
      for (let i = 0; i < 50 && this.#emCurso; i += 1) {
        await new Promise((r) => setTimeout(r, 100));
      }
      if (this.#emCurso) throw new Error('ENVIO_EM_ANDAMENTO');
      return await fn();
    } finally {
      this.#suspenso = false;
      this.sincronizar();
    }
  }

  get pausada() {
    return Boolean(this.#pausadaDesde);
  }

  /** A tela soube que a contagem foi retomada: envia já, sem esperar o ritmo lento. */
  retomou() {
    this.#forcar = true;
    return this.sincronizar();
  }

  /** Id do usuário da sessão (texto) ou `null` se não há sessão. */
  #usuarioId() {
    const id = this.#usuarioAtual();
    return id === undefined || id === null || id === '' ? null : String(id);
  }

  /** Pendentes do usuário da sessão — o que ele vê no selo. As de outros não aparecem. */
  async pendentes() {
    return scanQueue.total(this.#auditoriaId, this.#contagemId, { usuarioId: this.#usuarioId() ?? '' });
  }

  #emitir(nome, detalhe) {
    this.dispatchEvent(new CustomEvent(nome, { detail: detalhe }));
  }

  async #anunciarEstado(estado) {
    this.#emitir('estado', { estado, pendentes: await this.pendentes() });
  }

  /**
   * Esvazia a fila, em lotes, enquanto houver o que enviar.
   *
   * Reentrância protegida: o temporizador dispara a cada poucos segundos e o
   * auditor bipa mais rápido que isso. Duas execuções simultâneas mandariam o
   * mesmo lote duas vezes — o servidor aguentaria (RN-09), mas o gasto de
   * rede no meio de um estoque não é detalhe.
   */
  async sincronizar() {
    if (this.#emCurso || this.#suspenso) return;
    // Pausada: tenta de novo em ritmo mais lento (o servidor recusaria a
    // cada 4 s de qualquer jeito). `forcar` é para quem sabe que retomou.
    if (this.#pausadaDesde && !this.#forcar
      && Date.now() - this.#ultimaTentativaPausada < INTERVALO_PAUSADA_MS) return;
    this.#forcar = false;
    if (this.#pausadaDesde) this.#ultimaTentativaPausada = Date.now();

    if (!navigator.onLine) {
      await this.#anunciarEstado('offline');
      return;
    }

    // Sem sessão não há de quem enviar: a fila fica como está.
    const usuarioId = this.#usuarioId();
    if (!usuarioId) return;

    this.#emCurso = true;
    try {
      await scanQueue.atribuirLegadas(this.#auditoriaId, this.#contagemId, usuarioId);
      for (let volta = 0; volta < 20; volta += 1) {
        // Trocou o usuário no meio (logout/login no mesmo aparelho): para aqui;
        // o próximo ciclo recomeça com o dono certo.
        if (this.#usuarioId() !== usuarioId) return;
        const lote = await scanQueue.pendentes(this.#auditoriaId, this.#contagemId, {
          limite: this.#lote, usuarioId, prontas: true,
        });
        if (!lote.length) {
          this.#falhasSeguidas = 0;
          await this.#enviarRecusadas(usuarioId);
          await this.#enviarFotos();
          await this.#anunciarEstado('sincronizado');
          return;
        }

        await this.#anunciarEstado('enviando');

        const enviou = await this.#enviarLote(lote, usuarioId);
        if (!enviou) return;   // erro de rede: tenta de novo no próximo ciclo
      }
    } finally {
      this.#emCurso = false;
    }
  }

  /**
   * Sobe como pendência do gestor as leituras que o servidor recusou em
   * definitivo (RN-70). Persistência primeiro: a leitura só é marcada como
   * enviada depois do 201, e só sai da fila se a auditoria já foi encerrada.
   * Erro transitório (ou qualquer outro) a mantém guardada, com recuo.
   */
  async #enviarRecusadas(usuarioId) {
    if (Date.now() < this.#recusadasAdiadasAte) return;
    const lista = aEnviar(await scanQueue.recusadas(this.#auditoriaId, this.#contagemId, { usuarioId }));
    if (lista.length) {
      for (let i = 0; i < lista.length; i += 500) {
        if (this.#usuarioId() !== usuarioId) return;
        const lote = lista.slice(i, i + 500);
        let resposta;
        try {
          resposta = await contagemApi.enviarLeiturasRecusadas(
            this.#auditoriaId, montarLote(lote, dispositivoId()), { usuarioEsperado: usuarioId },
          );
        } catch (erro) {
          if (classificarErroDeEnvioRecusadas(erro) === 'encerrada') {
            await scanQueue.confirmar(lista.map((l) => l.client_uuid));
            this.#emitir('recusadas-descartadas', { total: lista.length, mensagem: mensagemDoErro(erro, 'A auditoria já foi encerrada.') });
            break;
          }
          this.#falhasRecusadas += 1;
          this.#recusadasAdiadasAte = Date.now() + Math.min(recuoRecuperavelMs(this.#falhasRecusadas), 5 * 60_000);
          break;
        }
        this.#falhasRecusadas = 0;
        await scanQueue.marcarRecusadasEnviadas(confirmadosDoEnvio(resposta, lote));
      }
    }
    await this.#anunciarRecusadas(usuarioId);
  }

  async #anunciarRecusadas(usuarioId) {
    const todas = await scanQueue.recusadas(this.#auditoriaId, this.#contagemId, { usuarioId });
    this.#emitir('recusadas', { total: todas.length, naoEnviadas: aEnviar(todas).length });
  }

  /**
   * Sobe as fotos pendentes desta auditoria, uma a uma.
   *
   * Falha de rede deixa a foto na fila para o próximo ciclo. 404 também: a
   * leitura pode ainda estar na fila de outra contagem deste aparelho. O que
   * o servidor recusa com 403 (leitura de outra pessoa) fica guardado e marcado
   * como recusado: não sobe e NUNCA é apagado sem ter subido.
   */
  async #enviarFotos() {
    let fotos;
    try {
      fotos = await fotoQueue.pendentes(this.#auditoriaId, { usuarioId: this.#usuarioId() ?? '' });
    } catch {
      return;
    }
    for (const foto of fotos) {
      try {
        if (foto.blob) {
          await contagemApi.enviarFotoPendencia(this.#auditoriaId, foto.client_uuid, {
            blob: foto.blob, observacao: foto.observacao,
          });
        }
        // Com foto, a observação já subiu nela; a nota leva o que faltou.
        const observacao = foto.blob ? undefined : foto.observacao || undefined;
        if (observacao || foto.produto_sugerido_id) {
          await contagemApi.enviarNotaPendencia(this.#auditoriaId, foto.client_uuid, {
            ...(observacao ? { observacao } : {}),
            ...(foto.produto_sugerido_id ? { produto_sugerido_id: foto.produto_sugerido_id } : {}),
          });
        }
        await fotoQueue.marcarEnviada(foto.client_uuid);
      } catch (erro) {
        // 403 (leitura de outra pessoa) NÃO é "enviada": a foto fica guardada e
        // marcada, nunca apagada sem ter subido. Segue para as demais.
        if (erro.status === 403) {
          await fotoQueue.registrarFalha(foto.client_uuid, mensagemDoErro(erro, 'Foto recusada pelo servidor'), { recusada: true });
          continue;
        }
        await fotoQueue.registrarFalha(foto.client_uuid, mensagemDoErro(erro, 'Falha ao enviar a foto'));
        if (!erro.status || erro.status >= 500) break;   // rede: tenta no próximo ciclo
      }
    }
    const restantes = await fotoQueue.pendentes(this.#auditoriaId, { usuarioId: this.#usuarioId() ?? '' }).catch(() => []);
    this.#emitir('fotos', { pendentes: restantes.length });
  }

  /**
   * Erro ao enviar um lote. Cada classe tem um destino (`classificarErroDeEnvio`):
   *   · transitória  — nada muda na fila, tenta no próximo ciclo
   *   · validação    — 400/422 pode ser de UMA leitura: reenvia em metades até
   *                    isolar a recusada; as boas sobem
   *   · recuperável  — 403/404: leitura segue PENDENTE com recuo; só vira
   *                    recusada depois de várias tentativas ao longo de horas
   *   · definitiva   — recusada e guardada
   * Devolve se o laço pode seguir para o próximo lote.
   */
  async #tratarErroDeEnvio(erro, lote, usuarioId) {
    const classe = classificarErroDeEnvio(erro);
    const uuids = lote.map((l) => l.client_uuid);
    const mensagem = mensagemDoErro(erro, 'Falha de rede');

    if (classe === 'validacao' && lote.length > 1) {
      const meio = Math.ceil(lote.length / 2);
      for (const metade of [lote.slice(0, meio), lote.slice(meio)]) {
        if (this.#usuarioId() !== usuarioId) return false;
        const seguiu = await this.#enviarLote(metade, usuarioId);
        if (!seguiu) return false;
      }
      return true;
    }

    await scanQueue.registrarFalha(uuids, mensagem);
    let definitivo = false;
    let recusadas = 0;
    if (classe === 'definitiva' || classe === 'validacao') {
      definitivo = true;
      recusadas = lote.length;
      await scanQueue.recusar(uuids, mensagemDoErro(erro, 'Recusada pelo servidor'), erro.codigo ?? `HTTP_${erro.status}`);
    } else if (classe === 'recuperavel') {
      recusadas = await scanQueue.adiarRecuperavel(uuids, mensagem);
      definitivo = recusadas > 0;
    } else {
      this.#falhasSeguidas += 1;
    }

    this.#emitir('rejeitados', {
      definitivo,
      mensagem: mensagemDoErro(erro, 'Não foi possível sincronizar.'),
      codigo: erro.codigo,
      total: recusadas || lote.length,
    });

    await this.#anunciarEstado(classe === 'transitoria' ? 'erro' : 'enviando');
    // Recuperável em recuo não trava as demais; transitório espera o próximo ciclo.
    return classe !== 'transitoria';
  }

  async #enviarLote(loteMisto, usuarioId) {
    // Cada leitura guarda o setor em que foi feita (`scanQueue.enfileirar`).
    // O lote vai com UM `area_id`, então só entram leituras do mesmo setor —
    // antes ia tudo com o setor da tela atual, e o que ficou na fila do setor
    // A subia registrado no setor B quando o auditor abria B. O resto da
    // fila sai nas voltas seguintes de `sincronizar()`.
    const areaDoLote = loteMisto[0].area_id ?? (this.#areaId ? String(this.#areaId) : null);
    const lote = loteMisto.filter((l) => (l.area_id ?? (this.#areaId ? String(this.#areaId) : null)) === areaDoLote);
    const corpo = {
      contagem_id: String(this.#contagemId),
      dispositivo_id: dispositivoId() ?? undefined,
      dispositivo_info: dispositivoInfo(),
      ...(areaDoLote ? { area_id: areaDoLote } : {}),
      scans: lote.map((l) => ({
        client_uuid: l.client_uuid,
        codigo_lido: l.codigo_lido,
        quantidade: l.quantidade,
        tipo_entrada: l.tipo_entrada,
        lido_em: l.lido_em,
      })),
    };

    // Última conferência antes de a requisição sair com o token da sessão.
    if (this.#usuarioId() !== usuarioId) return false;

    let resposta;
    try {
      // `usuarioEsperado`: se o refresh do token demorar e a sessão trocar de
      // dono nesse intervalo, o http aborta em vez de subir no nome errado.
      resposta = await contagemApi.enviarScans(this.#auditoriaId, corpo, { usuarioEsperado: usuarioId });
    } catch (erro) {
      return this.#tratarErroDeEnvio(erro, lote, usuarioId);
    }

    this.#falhasSeguidas = 0;

    // Só sai da fila o que o servidor confirmou. `duplicados` conta como
    // confirmação: significa que a leitura já estava lá de um envio anterior.
    // `ignorados` (QR code, que não é código de barras) também sai: o
    // servidor descartou de propósito, reenviar não mudaria nada.
    const confirmados = [
      ...(resposta.aceitos ?? []), ...(resposta.duplicados ?? []), ...(resposta.ignorados ?? []),
    ];
    await scanQueue.confirmar(confirmados);

    if (resposta.nao_encontrados?.length) {
      this.#emitir('pendencias', { itens: resposta.nao_encontrados });
    }

    // Pausa (do Gestor) não é recusa definitiva: as leituras continuam na
    // fila e sobem sozinhas quando a contagem for retomada. Antes, a pausa
    // feita em OUTRO aparelho parava este motor de vez ("Envio bloqueado")
    // e só voltava recarregando a página.
    const rejeitados = resposta.rejeitados ?? [];
    const deNegocio = rejeitados.filter((r) => r.codigo !== CODIGO_PAUSADA);
    const pausadas = rejeitados.length - deNegocio.length;

    // O resto (contagem encerrada, de outra contagem...) não melhora com
    // retentativa: fica guardado como recusada e o envio segue.
    if (deNegocio.length) {
      // Cada leitura guarda o próprio código de recusa (vai ao gestor, RN-70).
      const porCodigo = new Map();
      for (const r of deNegocio) porCodigo.set(r.codigo, [...(porCodigo.get(r.codigo) ?? []), r]);
      for (const [codigo, grupo] of porCodigo) {
        await scanQueue.recusar(grupo.map((r) => r.client_uuid), grupo[0]?.mensagem, codigo);
      }
      this.#emitir('rejeitados', {
        definitivo: true,
        mensagem: deNegocio[0]?.mensagem ?? 'Leituras recusadas pelo servidor.',
        codigo: deNegocio[0]?.codigo,
        total: deNegocio.length,
      });
    }

    if (pausadas) {
      this.#pausadaDesde ??= Date.now();
      this.#emitir('pausada', { total: pausadas });
      await this.#anunciarEstado('pausado');
      return false;
    }

    if (this.#pausadaDesde) {
      this.#pausadaDesde = null;
      this.#emitir('retomada', {});
    }
    if (resposta.progresso) this.#emitir('progresso', resposta.progresso);
    return true;
  }
}

export default SyncEngine;
