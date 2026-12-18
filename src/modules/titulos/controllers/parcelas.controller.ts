import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { ParcelasService } from '../services/parcelas.service.js';
import type { ListarParcelasValidator } from '../validators/listar-parcelas.validator.js';

/** /parcelas: a agenda por parcela da empresa ativa (S4.4). */
export class ParcelasController {
  constructor(
    private readonly parcelas: ParcelasService,
    private readonly validador: ListarParcelasValidator,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const pagina = await this.parcelas.listar(atorDa(req), this.validador.validar(req.query));
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };
}
