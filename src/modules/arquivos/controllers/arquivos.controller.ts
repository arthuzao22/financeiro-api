import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { ArquivosService, PedidoSobreArquivo } from '../services/arquivos.service.js';
import type { IdDoArquivoValidator } from '../validators/id-do-arquivo.validator.js';
import type { EntradaPedirEnvio } from '../validators/pedir-envio.validator.js';

/** /arquivos: envio direto ao storage, confirmação e URL de leitura. Responde sempre com `res.json`. */
export class ArquivosController {
  constructor(
    private readonly arquivos: ArquivosService,
    private readonly id: IdDoArquivoValidator,
  ) {}

  pedirEnvio: AcaoComCorpo<EntradaPedirEnvio> = async (entrada, req, res) => {
    const preparado = await this.arquivos.pedirEnvio(atorDa(req), entrada);
    res.status(StatusHttp.CRIADO).json(Resposta.criado(preparado));
  };

  confirmar = async (req: Request, res: Response): Promise<void> => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.arquivos.confirmar(this.pedido(req))));
  };

  urlDeLeitura = async (req: Request, res: Response): Promise<void> => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.arquivos.urlDeLeitura(this.pedido(req))));
  };

  private pedido(req: Request): PedidoSobreArquivo {
    return { ator: atorDa(req), id: this.id.validar(req.params).id };
  }
}
