import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { AgendamentoDeParcelaService } from '../services/agendamento-de-parcela.service.js';
import type { ParcelasService } from '../services/parcelas.service.js';
import type { EntradaAgendarParcela } from '../validators/agendar-parcela.validator.js';
import type { IdDaParcelaValidator } from '../validators/id-da-parcela.validator.js';
import type { ListarParcelasValidator } from '../validators/listar-parcelas.validator.js';

/** Os serviços de /parcelas: agenda (S4.4) e agendamento (S4.6). */
export interface ServicosDeParcelas {
  readonly consulta: ParcelasService;
  readonly agendamento: AgendamentoDeParcelaService;
}

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDeParcelas {
  readonly id: IdDaParcelaValidator;
  readonly listar: ListarParcelasValidator;
}

/** /parcelas: a agenda por parcela da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class ParcelasController {
  constructor(
    private readonly servicos: ServicosDeParcelas,
    private readonly validadores: ValidadoresDeParcelas,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const entrada = this.validadores.listar.validar(req.query);
    const pagina = await this.servicos.consulta.listar(atorDa(req), entrada);
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  agendar: AcaoComCorpo<EntradaAgendarParcela> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.agendamento.agendar(pedido)));
  };
}
