import type { Request, Response } from 'express';
import { adminDa } from '../../../shared/http/contexto-de-acesso.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AuditoriaDaPlataformaService } from '../services/auditoria-da-plataforma.service.js';
import type { ListarAuditoriaValidator } from '../validators/listar-auditoria.validator.js';

/** GET /plataforma/auditoria (S2.9): só o admin da plataforma. */
export class PlataformaAuditoriaController {
  constructor(
    private readonly auditoria: AuditoriaDaPlataformaService,
    private readonly filtros: ListarAuditoriaValidator,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const pagina = await this.auditoria.listar(adminDa(req), this.filtros.validar(req.query));
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };
}
