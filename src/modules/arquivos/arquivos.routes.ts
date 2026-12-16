import { Router, type RequestHandler } from 'express';
import { comCorpo } from '../../shared/validators/com-corpo.js';
import type { ArquivosController } from './controllers/arquivos.controller.js';
import { PedirEnvioValidator } from './validators/pedir-envio.validator.js';

export interface MiddlewaresArquivos {
  readonly autenticar: RequestHandler;
  readonly csrf: RequestHandler;
  readonly contextoOrg: RequestHandler;
  readonly idempotencia: RequestHandler;
  /** 30 pedidos de envio por minuto por usuário (depois do `autenticar`). */
  readonly limitarEnvioDeArquivo: readonly RequestHandler[];
}

/**
 * /arquivos (núcleo, sem `exigirModulo`). Sem `exigir` na rota: a permissão depende da categoria
 * do arquivo e é conferida no service pela `PoliticaDeArquivos` (D40). O pedido de envio não usa
 * `idempotencia`: a resposta traz uma URL pré-assinada (segredo de curta duração), que a chave
 * guardaria por 48 h; repetir o pedido só cria outro registro pendente, sem efeito. Por isso o
 * pedido tem limite próprio por usuário (`limitarEnvioDeArquivo`).
 */
export function rotasArquivos(c: ArquivosController, m: MiddlewaresArquivos): Router {
  const sessao = [m.autenticar, m.csrf, m.contextoOrg];
  return Router()
    .post('/envios', ...sessao, ...m.limitarEnvioDeArquivo, comCorpo(new PedirEnvioValidator(), c.pedirEnvio))
    .post('/:id/confirmar', ...sessao, m.idempotencia, c.confirmar)
    .get('/:id/url', ...sessao, c.urlDeLeitura);
}
