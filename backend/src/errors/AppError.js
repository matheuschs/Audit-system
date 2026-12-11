/**
 * Hierarquia de erros da aplicação.
 *
 * Todo erro esperado carrega um `codigo` estável — o frontend trata pelo código,
 * nunca pela mensagem, para que ajustes de texto não quebrem a interface.
 */

export class AppError extends Error {
  /**
   * @param {string} codigo    identificador estável (ver errors/codigos.js)
   * @param {string} mensagem  texto legível, em português, para o usuário final
   * @param {number} status    código HTTP
   * @param {unknown} detalhes informação estruturada adicional
   */
  constructor(codigo, mensagem, status = 400, detalhes = undefined) {
    super(mensagem);
    this.name = new.target.name;
    this.codigo = codigo;
    this.status = status;
    this.detalhes = detalhes;
    this.esperado = true;
    Error.captureStackTrace?.(this, new.target);
  }

  toJSON() {
    return {
      error: {
        codigo: this.codigo,
        mensagem: this.message,
        ...(this.detalhes !== undefined ? { detalhes: this.detalhes } : {}),
      },
    };
  }
}

export class ValidationError extends AppError {
  constructor(detalhes, mensagem = 'Dados inválidos.') {
    super('VALIDACAO', mensagem, 400, detalhes);
  }
}

export class NaoAutenticadoError extends AppError {
  constructor(mensagem = 'Sessão expirada ou inexistente. Faça login novamente.', codigo = 'NAO_AUTENTICADO') {
    super(codigo, mensagem, 401);
  }
}

export class NaoAutorizadoError extends AppError {
  constructor(mensagem = 'Você não tem permissão para esta ação.', detalhes) {
    super('NAO_AUTORIZADO', mensagem, 403, detalhes);
  }
}

export class NaoEncontradoError extends AppError {
  constructor(recurso = 'Registro') {
    super('NAO_ENCONTRADO', `${recurso} não encontrado.`, 404);
  }
}

export class ConflitoError extends AppError {
  constructor(codigo, mensagem, detalhes) {
    super(codigo, mensagem, 409, detalhes);
  }
}

/**
 * Regra de negócio não satisfeita. Diferente de ValidationError: os dados
 * estão bem formados, mas o estado do sistema não permite a operação.
 */
export class RegraNegocioError extends AppError {
  constructor(codigo, mensagem, detalhes) {
    super(codigo, mensagem, 422, detalhes);
  }
}

/**
 * Falha ao falar com um sistema externo (ex.: ERP) — não é erro do pedido do
 * usuário, é o outro lado que não respondeu. 502, não 422: a diferença
 * importa para quem monitora o quê quando algo quebra.
 */
export class ServicoExternoError extends AppError {
  constructor(servico, mensagem, detalhes) {
    super('SERVICO_EXTERNO_INDISPONIVEL', mensagem, 502, { servico, ...detalhes });
  }
}

export class TransicaoInvalidaError extends ConflitoError {
  constructor(statusAtual, statusDestino) {
    super(
      'TRANSICAO_INVALIDA',
      `Não é possível mudar a auditoria de ${statusAtual} para ${statusDestino}.`,
      { status_atual: statusAtual, status_destino: statusDestino },
    );
  }
}

/**
 * Falha de canal de notificação que retry NUNCA resolveria: número sem
 * WhatsApp, payload rejeitado pelo provedor (4xx de validação), destinatário
 * inválido. `canalWorker.js` reconhece esta classe e pula direto para
 * `FALHOU` — insistir 5 vezes contra uma rejeição definitiva só atrasa o
 * evento de sistema que avisa o ADMIN, sem chance nenhuma de dar certo.
 */
export class ErroPermanenteEnvioError extends ServicoExternoError {
  constructor(servico, mensagem, detalhes) {
    super(servico, mensagem, detalhes);
    this.permanente = true;
  }
}
