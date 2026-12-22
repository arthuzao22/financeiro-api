import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { CentralDeAprovacoesService } from '../services/central-de-aprovacoes.service.js';
import type { DecisoesEmLoteService } from '../services/decisoes-em-lote.service.js';
import type { DecisoesService } from '../services/decisoes.service.js';
import type { EntradaAprovarEmLote } from '../validators/aprovar-em-lote.validator.js';
import type { EntradaAprovarSolicitacao } from '../validators/aprovar-solicitacao.validator.js';
import type { IdDaSolicitacaoValidator } from '../validators/id-da-solicitacao.validator.js';
import type { IdDoTituloEmAprovacaoValidator } from '../validators/id-do-titulo-em-aprovacao.validator.js';
import type { ListarAprovacoesValidator } from '../validators/listar-aprovacoes.validator.js';
import type { EntradaRejeitarSolicitacao } from '../validators/rejeitar-solicitacao.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDaCentral {
  readonly id: IdDaSolicitacaoValidator;
  readonly titulo: IdDoTituloEmAprovacaoValidator;
  readonly listar: ListarAprovacoesValidator;
}

export interface ServicosDaCentral {
  readonly consulta: CentralDeAprovacoesService;
  readonly decisoes: DecisoesService;
  readonly lote: DecisoesEmLoteService;
}

/** /aprovacoes e /titulos/:id/aprovacoes: ver e decidir as solicitações da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class CentralDeAprovacoesController {
  constructor(
    private readonly servicos: ServicosDaCentral,
    private readonly validadores: ValidadoresDaCentral,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const entrada = this.validadores.listar.validar(req.query);
    const { itens, proximoCursor } = await this.servicos.consulta.listarPendentes(atorDa(req), entrada);
    res.status(StatusHttp.OK).json(Resposta.lista(itens, proximoCursor));
  };

  historico = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.titulo.validar(req.params);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.consulta.historicoDo(atorDa(req), id)));
  };

  aprovar: AcaoComCorpo<EntradaAprovarSolicitacao> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const decidida = await this.servicos.decisoes.aprovar({
      ator: atorDa(req),
      id,
      entrada,
      origem: origemDa(req),
    });
    res.status(StatusHttp.OK).json(Resposta.ok(decidida));
  };

  aprovarEmLote: AcaoComCorpo<EntradaAprovarEmLote> = async (entrada, req, res) => {
    const pedido = { ator: atorDa(req), entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.lote.aprovar(pedido)));
  };

  rejeitar: AcaoComCorpo<EntradaRejeitarSolicitacao> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const decidida = await this.servicos.decisoes.rejeitar({
      ator: atorDa(req),
      id,
      entrada,
      origem: origemDa(req),
    });
    res.status(StatusHttp.OK).json(Resposta.ok(decidida));
  };
}
