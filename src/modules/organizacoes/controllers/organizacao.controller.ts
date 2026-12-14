import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { OrganizacaoService } from '../services/organizacao.service.js';
import type { EntradaAtualizarOrganizacao } from '../validators/atualizar-organizacao.validator.js';

/** /organizacao: os dados da empresa ativa da sessão. Responde sempre com `res.json` (idempotência). */
export class OrganizacaoController {
  constructor(private readonly organizacoes: OrganizacaoService) {}

  obter = async (req: Request, res: Response): Promise<void> => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.organizacoes.obter(atorDa(req))));
  };

  atualizar: AcaoComCorpo<EntradaAtualizarOrganizacao> = async (entrada, req, res) => {
    const pedido = { ator: atorDa(req), entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.organizacoes.atualizar(pedido)));
  };
}
