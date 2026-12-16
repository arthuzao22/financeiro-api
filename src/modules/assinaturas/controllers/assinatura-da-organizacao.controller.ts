import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AssinaturaDaOrganizacaoService } from '../services/assinatura-da-organizacao.service.js';

/** /organizacao/assinatura (S2.6): a assinatura que cobre a empresa ativa da sessão. */
export class AssinaturaDaOrganizacaoController {
  constructor(private readonly assinatura: AssinaturaDaOrganizacaoService) {}

  obter = async (req: Request, res: Response): Promise<void> => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.assinatura.obter(atorDa(req).noBanco())));
  };
}
