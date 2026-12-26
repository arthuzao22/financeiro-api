import type { ErrorRequestHandler, Request, RequestHandler } from 'express';
import { z } from 'zod';
import type { RastreadorDeErros } from '../infra/observabilidade/rastreador-de-erros.js';
import { AppError, ErroValidacao } from '../shared/errors/index.js';
import { Resposta } from '../shared/http/resposta.js';
import { StatusHttp } from '../shared/http/status-http.js';
import '../shared/http/requisicao.js';

const RotaDoExpress = z.object({ path: z.string() });
const ROTA_DESCONHECIDA = 'desconhecida';

/** Segmento de prefixo que pode ir ao log: só nome fixo de rota (`api`, `v1`, `contas-a-pagar`). */
const SEGMENTO_FIXO = /^[a-z][a-z0-9-]*$/;

/**
 * Molde da rota (`/api/v1/titulos/:id`), nunca o caminho real: ids e valores ficam de fora.
 * No tratador de erros do app o Express já restaurou `req.baseUrl` (vazio) ao sair do Router;
 * por isso o prefixo sai do `originalUrl` sem os segmentos que o molde da rota cobre, e
 * qualquer segmento do prefixo que não seja nome fixo vira `:param`.
 */
function moldeDaRota(req: Request): string {
  const rota = RotaDoExpress.safeParse(req.route);
  if (!rota.success) return ROTA_DESCONHECIDA;
  const caminho = req.originalUrl.split('?')[0] ?? '';
  const segmentos = caminho.split('/').filter(Boolean);
  const daRota = rota.data.path.split('/').filter(Boolean).length;
  const prefixo = segmentos
    .slice(0, Math.max(0, segmentos.length - daRota))
    .map((segmento) => (SEGMENTO_FIXO.test(segmento) ? segmento : ':param'));
  const molde = rota.data.path === '/' ? '' : rota.data.path;
  return `/${prefixo.join('/')}${molde}`.replace(/\/{2,}/g, '/') || '/';
}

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

/** `:id` com percent-encoding inválido (`/titulos/%`): o Express marca o `URIError` da rota com 400. */
function enderecoMalformado(erro: unknown): boolean {
  return erro instanceof URIError && 'status' in erro && erro.status === StatusHttp.REQUISICAO_INVALIDA;
}

/**
 * Converte qualquer erro na resposta padronizada. Detalhe de erro interno nunca vai ao cliente;
 * o erro inesperado (500) vai ao rastreador (log e, com `SENTRY_DSN`, Sentry), só com ids e o
 * molde da rota.
 */
export function tratarErros(rastreador: RastreadorDeErros): ErrorRequestHandler {
  return (recebido: unknown, req, res, _next) => {
    const erro = enderecoMalformado(recebido) ? new ErroValidacao('validacao') : recebido;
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
    // O rastreador registra no log (`erro inesperado`) e, com DSN, envia ao Sentry.
    rastreador.capturar(erro, { requestId: req.requestId, metodo: req.method, caminho: moldeDaRota(req) });
    const contexto = { detalhes: {}, requestId: req.requestId };
    res.status(StatusHttp.ERRO_INTERNO).json(Resposta.erro('erro_interno', 'Erro interno.', contexto));
  };
}
