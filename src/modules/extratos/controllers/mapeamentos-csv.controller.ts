import type { Request, Response } from 'express';
import { MODELO_GENERICO } from '../../../domain/extratos/csv/modelo-generico.js';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { MapeamentosCsvService } from '../services/mapeamentos-csv.service.js';
import type { EntradaAlterarMapeamentoCsv } from '../validators/alterar-mapeamento-csv.validator.js';
import type { EntradaCriarMapeamentoCsv } from '../validators/criar-mapeamento-csv.validator.js';
import type { IdDoMapeamentoCsvValidator } from '../validators/id-do-mapeamento-csv.validator.js';
import type { ListarMapeamentosCsvValidator } from '../validators/listar-mapeamentos-csv.validator.js';

export interface ValidadoresDosMapeamentosCsv {
  readonly id: IdDoMapeamentoCsvValidator;
  readonly listar: ListarMapeamentosCsvValidator;
}

/** /mapeamentos-csv: como ler o CSV de cada banco, na empresa ativa. */
export class MapeamentosCsvController {
  constructor(
    private readonly mapeamentos: MapeamentosCsvService,
    private readonly validadores: ValidadoresDosMapeamentosCsv,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const entrada = this.validadores.listar.validar(req.query);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.mapeamentos.listar(atorDa(req), entrada)));
  };

  /** Igual para todas as empresas e fora do banco: só existe na empresa se a pessoa salvar. */
  generico = (_req: Request, res: Response): void => {
    res.status(StatusHttp.OK).json(Resposta.ok(MODELO_GENERICO));
  };

  obter = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.id.validar(req.params);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.mapeamentos.obter(atorDa(req), id)));
  };

  criar: AcaoComCorpo<EntradaCriarMapeamentoCsv> = async (entrada, req, res) => {
    const criado = await this.mapeamentos.criar({ ator: atorDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.criado(criado));
  };

  alterar: AcaoComCorpo<EntradaAlterarMapeamentoCsv> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.mapeamentos.alterar(pedido)));
  };
}
