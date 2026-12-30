import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { AceiteDeSugestoesService } from '../services/aceite-de-sugestoes.service.js';
import type { ConciliacoesService } from '../services/conciliacoes.service.js';
import type { SugestoesService } from '../services/sugestoes.service.js';
import type { EntradaAceitarSugestoes } from '../validators/aceitar-sugestoes.validator.js';
import type { EntradaConciliar } from '../validators/conciliar.validator.js';
import type { ListarSugestoesValidator } from '../validators/listar-sugestoes.validator.js';

export interface ServicosDaConciliacao {
  readonly sugestoes: Pick<SugestoesService, 'listar'>;
  readonly conciliacoes: Pick<ConciliacoesService, 'conciliar'>;
  readonly aceite: Pick<AceiteDeSugestoesService, 'aceitar'>;
}

/** /conciliacao da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class ConciliacaoController {
  constructor(
    private readonly servicos: ServicosDaConciliacao,
    private readonly filtros: ListarSugestoesValidator,
  ) {}

  sugestoes = async (req: Request, res: Response): Promise<void> => {
    const pagina = await this.servicos.sugestoes.listar(atorDa(req), this.filtros.validar(req.query));
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  aceitarSugestoes: AcaoComCorpo<EntradaAceitarSugestoes> = async (entrada, req, res) => {
    const pedido = { ator: atorDa(req), entrada, origem: origemDa(req) };
    const conciliadas = await this.servicos.aceite.aceitar(pedido);
    res.status(StatusHttp.CRIADO).json(Resposta.ok(conciliadas));
  };

  conciliar: AcaoComCorpo<EntradaConciliar> = async (entrada, req, res) => {
    const pedido = { ator: atorDa(req), entrada, origem: origemDa(req) };
    const conciliada = await this.servicos.conciliacoes.conciliar(pedido);
    res.status(StatusHttp.CRIADO).json(Resposta.ok(conciliada));
  };
}
