import type { Request, Response } from 'express';
import { chaveDeIdempotenciaDa } from '../../../shared/http/chave-de-idempotencia.js';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { IdDoTituloValidator } from '../../titulos/validators/id-do-titulo.validator.js';
import type { BaixaMultiplaService } from '../services/baixa-multipla.service.js';
import type { PedidoDeExcessoService } from '../services/pedido-de-excesso.service.js';
import type { PreviaDaBaixaService } from '../services/previa-da-baixa.service.js';
import type { RegistroDeBaixaService } from '../services/registro-de-baixa.service.js';
import type { EntradaBaixaMultipla } from '../validators/baixa-multipla.validator.js';
import type { EntradaPedirExcesso } from '../validators/pedir-excesso.validator.js';
import type { PreviaDaBaixaValidator } from '../validators/previa-da-baixa.validator.js';
import type { EntradaRegistrarBaixa } from '../validators/registrar-baixa.validator.js';

export interface ServicosDeBaixas {
  readonly registro: Pick<RegistroDeBaixaService, 'registrar'>;
  readonly multipla: Pick<BaixaMultiplaService, 'registrar'>;
  readonly previa: Pick<PreviaDaBaixaService, 'calcular'>;
  readonly excessos: Pick<PedidoDeExcessoService, 'pedir'>;
}

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDeBaixas {
  readonly idDoTitulo: IdDoTituloValidator;
  readonly previa: PreviaDaBaixaValidator;
}

/**
 * /titulos/:id/baixas, com a prévia e o pedido de excesso, e /baixas. Responde sempre com `res.json`
 * (idempotência).
 */
export class BaixasController {
  constructor(
    private readonly servicos: ServicosDeBaixas,
    private readonly validadores: ValidadoresDeBaixas,
  ) {}

  previa = async (req: Request, res: Response): Promise<void> => {
    const { id: tituloId } = this.validadores.idDoTitulo.validar(req.params);
    const entrada = this.validadores.previa.validar(req.query);
    const pedido = { ator: atorDa(req), tituloId, entrada };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.previa.calcular(pedido)));
  };

  registrar: AcaoComCorpo<EntradaRegistrarBaixa> = async (entrada, req, res) => {
    const { id: tituloId } = this.validadores.idDoTitulo.validar(req.params);
    const chave = chaveDeIdempotenciaDa(req);
    const pedido = { ator: atorDa(req), tituloId, entrada, chave, origem: origemDa(req) };
    res.status(StatusHttp.CRIADO).json(Resposta.ok(await this.servicos.registro.registrar(pedido)));
  };

  registrarMultipla: AcaoComCorpo<EntradaBaixaMultipla> = async (entrada, req, res) => {
    const pedido = { ator: atorDa(req), entrada, chave: chaveDeIdempotenciaDa(req), origem: origemDa(req) };
    res.status(StatusHttp.CRIADO).json(Resposta.ok(await this.servicos.multipla.registrar(pedido)));
  };

  /** 201 também quando devolve o pedido que já existia (`nova: false`). */
  pedirExcesso: AcaoComCorpo<EntradaPedirExcesso> = async (entrada, req, res) => {
    const { id: tituloId } = this.validadores.idDoTitulo.validar(req.params);
    const pedido = { ator: atorDa(req), tituloId, entrada, origem: origemDa(req) };
    res.status(StatusHttp.CRIADO).json(Resposta.ok(await this.servicos.excessos.pedir(pedido)));
  };
}
