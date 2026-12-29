import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { ImportacoesService } from '../services/importacoes.service.js';
import type { PreviaService } from '../services/previa.service.js';
import type { EntradaCriarImportacao } from '../validators/criar-importacao.validator.js';
import type { IdDaImportacaoValidator } from '../validators/id-da-importacao.validator.js';
import type { VerPreviaValidator } from '../validators/ver-previa.validator.js';

export interface ServicosDasImportacoes {
  readonly importacoes: ImportacoesService;
  readonly previa: PreviaService;
}

export interface ValidadoresDasImportacoes {
  readonly id: IdDaImportacaoValidator;
  readonly previa: VerPreviaValidator;
}

/** /importacoes: o extrato do banco da empresa ativa. */
export class ImportacoesController {
  constructor(
    private readonly servicos: ServicosDasImportacoes,
    private readonly validadores: ValidadoresDasImportacoes,
  ) {}

  criar: AcaoComCorpo<EntradaCriarImportacao> = async (entrada, req, res) => {
    const pedido = { ator: atorDa(req), entrada, origem: origemDa(req) };
    res.status(StatusHttp.CRIADO).json(Resposta.criado(await this.servicos.importacoes.criar(pedido)));
  };

  ver = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.id.validar(req.params);
    const entrada = this.validadores.previa.validar(req.query);
    const { dados, proximoCursor } = await this.servicos.previa.ver({ ator: atorDa(req), id, entrada });
    res.status(StatusHttp.OK).json(Resposta.comPagina(dados, proximoCursor));
  };
}
