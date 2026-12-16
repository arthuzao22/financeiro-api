import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { CentrosDeCustoService, PedidoSobreCentro } from '../services/centros-de-custo.service.js';
import type { EntradaAlterarCentroDeCusto } from '../validators/alterar-centro-de-custo.validator.js';
import type { EntradaCriarCentroDeCusto } from '../validators/criar-centro-de-custo.validator.js';
import type { IdDoCentroDeCustoValidator } from '../validators/id-do-centro-de-custo.validator.js';
import type { ListarCentrosDeCustoValidator } from '../validators/listar-centros-de-custo.validator.js';
import type { EntradaMoverCentroDeCusto } from '../validators/mover-centro-de-custo.validator.js';
import type { EntradaVersaoDoCentroDeCusto } from '../validators/versao-do-centro-de-custo.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDeCentrosDeCusto {
  readonly id: IdDoCentroDeCustoValidator;
  readonly listar: ListarCentrosDeCustoValidator;
}

/** /centros-custo: centros de custo da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class CentrosDeCustoController {
  constructor(
    private readonly centros: CentrosDeCustoService,
    private readonly validadores: ValidadoresDeCentrosDeCusto,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const entrada = this.validadores.listar.validar(req.query);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.centros.listar(atorDa(req), entrada)));
  };

  criar: AcaoComCorpo<EntradaCriarCentroDeCusto> = async (entrada, req, res) => {
    const centro = await this.centros.criar({ ator: atorDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.criado(centro));
  };

  alterar: AcaoComCorpo<EntradaAlterarCentroDeCusto> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.centros.alterar(this.pedido(req, entrada))));
  };

  mover: AcaoComCorpo<EntradaMoverCentroDeCusto> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.centros.mover(this.pedido(req, entrada))));
  };

  desativar: AcaoComCorpo<EntradaVersaoDoCentroDeCusto> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.centros.desativar(this.pedido(req, entrada))));
  };

  ativar: AcaoComCorpo<EntradaVersaoDoCentroDeCusto> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.centros.ativar(this.pedido(req, entrada))));
  };

  private pedido<E extends { readonly versao: number }>(req: Request, entrada: E): PedidoSobreCentro<E> {
    const { id } = this.validadores.id.validar(req.params);
    return { ator: atorDa(req), id, entrada, origem: origemDa(req) };
  }
}
