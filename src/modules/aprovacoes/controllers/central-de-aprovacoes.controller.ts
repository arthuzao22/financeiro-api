import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { DecisoesService } from '../services/decisoes.service.js';
import type { EntradaAprovarSolicitacao } from '../validators/aprovar-solicitacao.validator.js';
import type { IdDaSolicitacaoValidator } from '../validators/id-da-solicitacao.validator.js';
import type { EntradaRejeitarSolicitacao } from '../validators/rejeitar-solicitacao.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDaCentral {
  readonly id: IdDaSolicitacaoValidator;
}

/** /aprovacoes: decidir as solicitações da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class CentralDeAprovacoesController {
  constructor(
    private readonly decisoes: DecisoesService,
    private readonly validadores: ValidadoresDaCentral,
  ) {}

  aprovar: AcaoComCorpo<EntradaAprovarSolicitacao> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const decidida = await this.decisoes.aprovar({ ator: atorDa(req), id, entrada, origem: origemDa(req) });
    res.status(StatusHttp.OK).json(Resposta.ok(decidida));
  };

  rejeitar: AcaoComCorpo<EntradaRejeitarSolicitacao> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const decidida = await this.decisoes.rejeitar({ ator: atorDa(req), id, entrada, origem: origemDa(req) });
    res.status(StatusHttp.OK).json(Resposta.ok(decidida));
  };
}
