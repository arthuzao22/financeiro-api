import type { Request, Response } from 'express';
import { adminDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { ModeloDaPlataformaService } from '../services/modelo-da-plataforma.service.js';
import type { EntradaTrocarModelo } from '../validators/trocar-modelo.validator.js';

/** /plataforma/modelo-plano-de-contas (S3.2): só o admin da plataforma. Responde com `res.json` (idempotência). */
export class ModeloDaPlataformaController {
  constructor(private readonly modelo: ModeloDaPlataformaService) {}

  obter = async (req: Request, res: Response): Promise<void> => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.modelo.obter(adminDa(req))));
  };

  trocar: AcaoComCorpo<EntradaTrocarModelo> = async (entrada, req, res) => {
    const modelo = await this.modelo.trocar({ admin: adminDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.OK).json(Resposta.ok(modelo));
  };
}
