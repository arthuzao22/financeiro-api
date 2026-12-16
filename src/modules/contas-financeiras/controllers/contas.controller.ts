import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { ContasService, PedidoSobreConta } from '../services/contas.service.js';
import type { EntradaAlterarConta } from '../validators/alterar-conta.validator.js';
import type { EntradaCriarConta } from '../validators/criar-conta.validator.js';
import type { IdDaContaValidator } from '../validators/id-da-conta.validator.js';
import type { ListarContasValidator } from '../validators/listar-contas.validator.js';
import type { EntradaVersaoDaConta } from '../validators/versao-da-conta.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDeContas {
  readonly id: IdDaContaValidator;
  readonly listar: ListarContasValidator;
}

/** /contas: contas financeiras da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class ContasController {
  constructor(
    private readonly contas: ContasService,
    private readonly validadores: ValidadoresDeContas,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const entrada = this.validadores.listar.validar(req.query);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.contas.listar(atorDa(req), entrada)));
  };

  obter = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.id.validar(req.params);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.contas.obter(atorDa(req), id)));
  };

  criar: AcaoComCorpo<EntradaCriarConta> = async (entrada, req, res) => {
    const conta = await this.contas.criar({ ator: atorDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.criado(conta));
  };

  alterar: AcaoComCorpo<EntradaAlterarConta> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.contas.alterar(this.pedido(req, entrada))));
  };

  desativar: AcaoComCorpo<EntradaVersaoDaConta> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.contas.desativar(this.pedido(req, entrada))));
  };

  ativar: AcaoComCorpo<EntradaVersaoDaConta> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.contas.ativar(this.pedido(req, entrada))));
  };

  private pedido<E extends { readonly versao: number }>(req: Request, entrada: E): PedidoSobreConta<E> {
    const { id } = this.validadores.id.validar(req.params);
    return { ator: atorDa(req), id, entrada, origem: origemDa(req) };
  }
}
