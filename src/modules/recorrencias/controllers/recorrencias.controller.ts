import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { ConsultaDeRecorrenciasService } from '../services/consulta-de-recorrencias.service.js';
import type { RecorrenciasService } from '../services/recorrencias.service.js';
import type { EntradaCriarRecorrencia } from '../validators/criar-recorrencia.validator.js';
import type { IdDaRecorrenciaValidator } from '../validators/id-da-recorrencia.validator.js';
import type { ListarRecorrenciasValidator } from '../validators/listar-recorrencias.validator.js';

export interface ServicosDeRecorrencias {
  readonly recorrencias: RecorrenciasService;
  readonly consulta: ConsultaDeRecorrenciasService;
}

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDeRecorrencias {
  readonly id: IdDaRecorrenciaValidator;
  readonly listar: ListarRecorrenciasValidator;
}

/** /recorrencias da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class RecorrenciasController {
  constructor(
    private readonly servicos: ServicosDeRecorrencias,
    private readonly validadores: ValidadoresDeRecorrencias,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const entrada = this.validadores.listar.validar(req.query);
    const pagina = await this.servicos.consulta.listar(atorDa(req), entrada);
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  obter = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.id.validar(req.params);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.consulta.obter(atorDa(req), id)));
  };

  criar: AcaoComCorpo<EntradaCriarRecorrencia> = async (entrada, req, res) => {
    const pedido = { ator: atorDa(req), entrada, origem: origemDa(req) };
    res.status(StatusHttp.CRIADO).json(Resposta.criado(await this.servicos.recorrencias.criar(pedido)));
  };
}
