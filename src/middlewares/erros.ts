import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Logger } from '../infra/logger.js';
import { AppError } from '../shared/errors/index.js';
import { Resposta } from '../shared/http/resposta.js';
import { StatusHttp } from '../shared/http/status-http.js';
import '../shared/http/requisicao.js';

/** Rota inexistente: mesmo formato de erro do resto da API. */
export function rotaInexistente(): RequestHandler {
  return (req, res) => {
    const contexto = { detalhes: { metodo: req.method, caminho: req.path }, requestId: req.requestId };
    res
      .status(StatusHttp.NAO_ENCONTRADO)
      .json(Resposta.erro('rota_inexistente', 'Rota não encontrada.', contexto));
  };
}

/** O body-parser avisa com `type: 'entity.too.large'` (arquivos vão direto ao storage, não pela API). */
function corpoGrandeDemais(erro: unknown): boolean {
  return typeof erro === 'object' && erro !== null && 'type' in erro && erro.type === 'entity.too.large';
}

/**
 * Converte qualquer erro na resposta padronizada. Detalhe de erro interno nunca vai ao cliente.
 * O envio ao rastreador de erros (Sentry) entra na S0.9.
 */
export function tratarErros(logger: Logger): ErrorRequestHandler {
  return (erro: unknown, req, res, _next) => {
    if (erro instanceof AppError) {
      const contexto = { detalhes: erro.detalhes, requestId: req.requestId };
      res.status(erro.status).json(Resposta.erro(erro.codigo, erro.message, contexto));
      return;
    }
    if (corpoGrandeDemais(erro)) {
      const contexto = { detalhes: { limite: '100kb' }, requestId: req.requestId };
      res
        .status(StatusHttp.CORPO_GRANDE)
        .json(Resposta.erro('corpo_grande', 'Corpo da requisição grande demais.', contexto));
      return;
    }
    if (erro instanceof SyntaxError) {
      const contexto = { detalhes: {}, requestId: req.requestId };
      res
        .status(StatusHttp.REQUISICAO_INVALIDA)
        .json(Resposta.erro('json_invalido', 'JSON malformado.', contexto));
      return;
    }
    logger.error({ err: erro, requestId: req.requestId }, 'erro não tratado');
    const contexto = { detalhes: {}, requestId: req.requestId };
    res.status(StatusHttp.ERRO_INTERNO).json(Resposta.erro('erro_interno', 'Erro interno.', contexto));
  };
}
