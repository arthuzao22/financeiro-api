import type { Request, RequestHandler, Response } from 'express';
import type { ValidadorEntrada } from './validador-entrada.js';

export type AcaoComCorpo<T> = (corpo: T, req: Request, res: Response) => Promise<void>;

/**
 * Valida o corpo com o validador da ação e entrega o resultado JÁ TIPADO ao controller.
 * Se a validação falhar, lança ErroValidacao e o controller nem é chamado.
 *
 *   router.post('/', exigir('titulos.criar'), comCorpo(new CriarTituloValidator(), c.criar));
 */
export function comCorpo<T>(validador: ValidadorEntrada<T>, acao: AcaoComCorpo<T>): RequestHandler {
  return async (req, res) => {
    await acao(validador.validar(req.body), req, res);
  };
}
