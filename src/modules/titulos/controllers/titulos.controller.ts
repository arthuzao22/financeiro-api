import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { ConsultaDeTitulosService } from '../services/consulta-de-titulos.service.js';
import type { TitulosService } from '../services/titulos.service.js';
import type { EntradaCriarTitulo } from '../validators/criar-titulo.validator.js';
import type { IdDoTituloValidator } from '../validators/id-do-titulo.validator.js';
import type { ListarTitulosValidator } from '../validators/listar-titulos.validator.js';
import type { TotaisDosTitulosValidator } from '../validators/totais-dos-titulos.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDeTitulos {
  readonly id: IdDoTituloValidator;
  readonly listar: ListarTitulosValidator;
  readonly totais: TotaisDosTitulosValidator;
}

/** /titulos: títulos a pagar e a receber da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class TitulosController {
  constructor(
    private readonly titulos: TitulosService,
    private readonly consulta: ConsultaDeTitulosService,
    private readonly validadores: ValidadoresDeTitulos,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const pagina = await this.consulta.listar(atorDa(req), this.validadores.listar.validar(req.query));
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  totais = async (req: Request, res: Response): Promise<void> => {
    const totais = await this.consulta.totais(atorDa(req), this.validadores.totais.validar(req.query));
    res.status(StatusHttp.OK).json(Resposta.ok(totais));
  };

  obter = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.id.validar(req.params);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.consulta.obter(atorDa(req), id)));
  };

  criar: AcaoComCorpo<EntradaCriarTitulo> = async (entrada, req, res) => {
    const titulo = await this.titulos.criar({ ator: atorDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.criado(titulo));
  };
}
