import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { IdDaContaValidator } from '../../contas-financeiras/validators/id-da-conta.validator.js';
import type { ExtratoService } from '../services/extrato.service.js';
import type { SaldosService } from '../services/saldos.service.js';
import type { ExtratoDaContaValidator } from '../validators/extrato-da-conta.validator.js';

export interface ServicosDoLivroNasContas {
  readonly extrato: ExtratoService;
  readonly saldos: SaldosService;
}

export interface ValidadoresDoExtrato {
  readonly id: IdDaContaValidator;
  readonly extrato: ExtratoDaContaValidator;
}

/** O que o livro mostra das contas da empresa ativa: extrato por dia e saldos. */
export class ContasExtratoController {
  constructor(
    private readonly servicos: ServicosDoLivroNasContas,
    private readonly validadores: ValidadoresDoExtrato,
  ) {}

  extrato = async (req: Request, res: Response): Promise<void> => {
    const { id: contaId } = this.validadores.id.validar(req.params);
    const pedido = { contaId, ...this.validadores.extrato.validar(req.query) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.extrato.obter(atorDa(req), pedido)));
  };

  saldos = async (req: Request, res: Response): Promise<void> => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.saldos.listar(atorDa(req))));
  };
}
