import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { EstruturaDreService, PedidoSobreLinhaDre } from '../services/estrutura-dre.service.js';
import type { EntradaAlterarLinhaDre } from '../validators/alterar-linha-dre.validator.js';
import type { EntradaCriarLinhaDre } from '../validators/criar-linha-dre.validator.js';
import type { IdNoPlanoValidator } from '../validators/id-no-plano.validator.js';
import type { ListarLinhasDreValidator } from '../validators/listar-linhas-dre.validator.js';
import type { EntradaReordenarLinhasDre } from '../validators/reordenar-linhas-dre.validator.js';
import type { EntradaVersaoNoPlano } from '../validators/versao-no-plano.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDaEstruturaDre {
  readonly id: IdNoPlanoValidator;
  readonly listar: ListarLinhasDreValidator;
}

/** /dre/estrutura: linhas da DRE da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class EstruturaDreController {
  constructor(
    private readonly estrutura: EstruturaDreService,
    private readonly validadores: ValidadoresDaEstruturaDre,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const entrada = this.validadores.listar.validar(req.query);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.estrutura.listar(atorDa(req), entrada)));
  };

  criar: AcaoComCorpo<EntradaCriarLinhaDre> = async (entrada, req, res) => {
    const linha = await this.estrutura.criar({ ator: atorDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.criado(linha));
  };

  alterar: AcaoComCorpo<EntradaAlterarLinhaDre> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.estrutura.alterar(this.pedido(req, entrada))));
  };

  desativar: AcaoComCorpo<EntradaVersaoNoPlano> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.estrutura.desativar(this.pedido(req, entrada))));
  };

  ativar: AcaoComCorpo<EntradaVersaoNoPlano> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.estrutura.ativar(this.pedido(req, entrada))));
  };

  reordenar: AcaoComCorpo<EntradaReordenarLinhasDre> = async (entrada, req, res) => {
    const linhas = await this.estrutura.reordenar({ ator: atorDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.OK).json(Resposta.ok(linhas));
  };

  private pedido<E extends { readonly versao: number }>(req: Request, entrada: E): PedidoSobreLinhaDre<E> {
    const { id } = this.validadores.id.validar(req.params);
    return { ator: atorDa(req), id, entrada, origem: origemDa(req) };
  }
}
