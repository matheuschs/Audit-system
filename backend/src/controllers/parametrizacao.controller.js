import configService from '../services/config/configService.js';
import parametrizacaoService from '../services/parametrizacao/parametrizacaoService.js';
import { dadosValidados } from '../middlewares/validate.js';
import {
  serializarConfiguracao,
  serializarCriticidade,
  serializarMotivo,
  serializarMotivoDevolucao,
} from '../serializers/cadastro.serializer.js';

function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

// --- configurações ---------------------------------------------------------

export async function listarConfiguracoes(req, res) {
  const { escopo_tipo: escopoTipo, escopo_id: escopoId } = dadosValidados(req, 'query');
  const linhas = await configService.listar({
    escopoTipo: escopoTipo ?? 'GLOBAL',
    escopoId: escopoId ?? null,
  });
  res.json({ data: linhas.map(serializarConfiguracao) });
}

export async function definirConfiguracao(req, res) {
  const { chave } = dadosValidados(req, 'params');
  const salvo = await configService.definir(
    {
      chave,
      escopoTipo: req.body.escopo_tipo ?? 'GLOBAL',
      escopoId: req.body.escopo_id ?? null,
      valor: req.body.valor,
    },
    autorDe(req),
  );
  res.json(serializarConfiguracao(salvo));
}

// --- criticidades ----------------------------------------------------------

export async function listarCriticidades(req, res) {
  const { loja_id: lojaId, regional_id: regionalId, base } = req.query;
  const faixas = await parametrizacaoService.listarCriticidades({
    lojaId: lojaId ?? null,
    regionalId: regionalId ?? null,
    baseCalculo: base === 'VENDA' ? 'VENDA' : 'CUSTO',
  });
  res.json({ data: faixas.map(serializarCriticidade) });
}

export async function criarCriticidade(req, res) {
  const faixa = await parametrizacaoService.criarCriticidade(req.body, autorDe(req));
  res.status(201).json(serializarCriticidade(faixa));
}

export async function atualizarCriticidade(req, res) {
  const { id } = dadosValidados(req, 'params');
  const faixa = await parametrizacaoService.atualizarCriticidade(id, req.body, autorDe(req));
  res.json(serializarCriticidade(faixa));
}

// --- motivos ---------------------------------------------------------------

export async function listarMotivos(req, res) {
  const motivos = await parametrizacaoService.listarMotivos({
    apenasAtivos: req.query.todos !== 'true',
    tipo: req.query.tipo,
  });
  res.json({ data: motivos.map(serializarMotivo) });
}

export async function criarMotivo(req, res) {
  res.status(201).json(serializarMotivo(await parametrizacaoService.criarMotivo(req.body, autorDe(req))));
}

export async function atualizarMotivo(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(serializarMotivo(await parametrizacaoService.atualizarMotivo(id, req.body, autorDe(req))));
}

// --- motivos de devolução/reprovação de etapa -------------------------------

export async function listarMotivosDevolucao(req, res) {
  const motivos = await parametrizacaoService.listarMotivosDevolucao({
    apenasAtivos: req.query.todos !== 'true',
    tipo: req.query.tipo,
  });
  res.json({ data: motivos.map(serializarMotivoDevolucao) });
}

export default {
  listarConfiguracoes,
  definirConfiguracao,
  listarCriticidades,
  criarCriticidade,
  atualizarCriticidade,
  listarMotivos,
  criarMotivo,
  atualizarMotivo,
  listarMotivosDevolucao,
};
