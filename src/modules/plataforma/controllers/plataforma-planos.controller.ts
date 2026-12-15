import type { Request, Response } from 'express';
import { adminDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { PlanosService } from '../services/planos.service.js';
import type { EntradaCriarPlano } from '../validators/criar-plano.validator.js';
import type { EntradaEditarPlano } from '../validators/editar-plano.validator.js';
import type { IdDoPlanoValidator } from '../validators/id-do-plano.validator.js';
import type { ListarPlanosValidator } from '../validators/listar-planos.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDosPlanos {
  readonly id: IdDoPlanoValidator;
  readonly listar: ListarPlanosValidator;
}

/** /plataforma/planos (S2.3): só o admin da plataforma. Responde sempre com `res.json` (idempotência). */
export class PlataformaPlanosController {
  constructor(
    private readonly planos: PlanosService,
    private readonly validadores: ValidadoresDosPlanos,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const planos = await this.planos.listar(adminDa(req), this.validadores.listar.validar(req.query));
    res.status(StatusHttp.OK).json(Resposta.ok(planos));
  };

  obter = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.id.validar(req.params);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.planos.obter(adminDa(req), id)));
  };

  criar: AcaoComCorpo<EntradaCriarPlano> = async (entrada, req, res) => {
    const plano = await this.planos.criar({ admin: adminDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.criado(plano));
  };

  editar: AcaoComCorpo<EntradaEditarPlano> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const plano = await this.planos.editar({ admin: adminDa(req), id, entrada, origem: origemDa(req) });
    res.status(StatusHttp.OK).json(Resposta.ok(plano));
  };
}
