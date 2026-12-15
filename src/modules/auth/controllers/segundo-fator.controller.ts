import type { Request, Response } from 'express';
import { sessaoDa } from '../../../middlewares/autenticar.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { PedidoDoSegundoFator, SegundoFatorService } from '../services/segundo-fator.service.js';
import type { EntradaCodigoDoSegundoFator } from '../validators/codigo-do-segundo-fator.validator.js';
import type { EntradaVerificarSegundoFator } from '../validators/verificar-segundo-fator.validator.js';

function pedidoDa(req: Request): PedidoDoSegundoFator {
  return { sessao: sessaoDa(req), origem: origemDa(req) };
}

/** /auth/segundo-fator (S2.4a): 2FA do próprio usuário da sessão. */
export class SegundoFatorController {
  constructor(private readonly segundoFator: SegundoFatorService) {}

  obter = async (req: Request, res: Response): Promise<void> => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.segundoFator.obter(sessaoDa(req))));
  };

  iniciarCadastro = async (req: Request, res: Response): Promise<void> => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.segundoFator.iniciarCadastro(pedidoDa(req))));
  };

  confirmarCadastro: AcaoComCorpo<EntradaCodigoDoSegundoFator> = async (corpo, req, res) => {
    const confirmado = await this.segundoFator.confirmarCadastro(pedidoDa(req), corpo.codigo);
    res.status(StatusHttp.OK).json(Resposta.ok(confirmado));
  };

  verificar: AcaoComCorpo<EntradaVerificarSegundoFator> = async (corpo, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.segundoFator.verificar(pedidoDa(req), corpo)));
  };

  regenerarCodigos: AcaoComCorpo<EntradaCodigoDoSegundoFator> = async (corpo, req, res) => {
    const codigos = await this.segundoFator.regenerarCodigos(pedidoDa(req), corpo.codigo);
    res.status(StatusHttp.OK).json(Resposta.ok(codigos));
  };
}
