import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { SugestoesService } from '../services/sugestoes.service.js';
import type { ListarSugestoesValidator } from '../validators/listar-sugestoes.validator.js';

/** /conciliacao da empresa ativa. */
export class ConciliacaoController {
  constructor(
    private readonly servico: SugestoesService,
    private readonly filtros: ListarSugestoesValidator,
  ) {}

  sugestoes = async (req: Request, res: Response): Promise<void> => {
    const pagina = await this.servico.listar(atorDa(req), this.filtros.validar(req.query));
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };
}
