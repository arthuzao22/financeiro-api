import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { EquipeService, PedidoSobreMembro } from '../services/equipe.service.js';
import type { EntradaAlterarMembro } from '../validators/alterar-membro.validator.js';
import type { EntradaConvidar } from '../validators/convidar.validator.js';
import type { IdDoMembroValidator } from '../validators/id-do-membro.validator.js';
import type { ListarEquipeValidator } from '../validators/listar-equipe.validator.js';
import type { EntradaVersaoDoMembro } from '../validators/versao-do-membro.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDaEquipe {
  readonly id: IdDoMembroValidator;
  readonly listar: ListarEquipeValidator;
}

/** /equipe: vínculos da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class EquipeController {
  constructor(
    private readonly equipe: EquipeService,
    private readonly validadores: ValidadoresDaEquipe,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const pagina = await this.equipe.listar(atorDa(req), this.validadores.listar.validar(req.query));
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  convidar: AcaoComCorpo<EntradaConvidar> = async (entrada, req, res) => {
    const membro = await this.equipe.convidar({ ator: atorDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.criado(membro));
  };

  alterar: AcaoComCorpo<EntradaAlterarMembro> = async (entrada, req, res) => {
    const membro = await this.equipe.alterar(this.pedido(req, entrada));
    res.status(StatusHttp.OK).json(Resposta.ok(membro));
  };

  suspender: AcaoComCorpo<EntradaVersaoDoMembro> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.equipe.suspender(this.pedido(req, entrada))));
  };

  reativar: AcaoComCorpo<EntradaVersaoDoMembro> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.equipe.reativar(this.pedido(req, entrada))));
  };

  private pedido<E extends { readonly versao: number }>(req: Request, entrada: E): PedidoSobreMembro<E> {
    const { id } = this.validadores.id.validar(req.params);
    return { ator: atorDa(req), id, entrada, origem: origemDa(req) };
  }
}
