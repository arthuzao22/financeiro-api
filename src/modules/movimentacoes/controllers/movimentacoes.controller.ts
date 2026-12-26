import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { ConsultaDeMovimentacoesService } from '../services/consulta-de-movimentacoes.service.js';
import type { ListarMovimentacoesValidator } from '../validators/listar-movimentacoes.validator.js';

/** /movimentacoes: o livro da empresa ativa, só leitura. Lançar é de `avulsas`; estornar, de `baixas`. */
export class MovimentacoesController {
  constructor(
    private readonly consulta: ConsultaDeMovimentacoesService,
    private readonly filtros: ListarMovimentacoesValidator,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const pagina = await this.consulta.listar(atorDa(req), this.filtros.validar(req.query));
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };
}
