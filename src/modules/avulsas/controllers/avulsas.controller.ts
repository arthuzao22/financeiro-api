import type { Request } from 'express';
import { chaveDeIdempotenciaDa } from '../../../shared/http/chave-de-idempotencia.js';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { AvulsasService } from '../services/avulsas.service.js';
import type { PedidoNoLivro } from '../services/pedido-no-livro.js';
import type { TransferenciasService } from '../services/transferencias.service.js';
import type { EntradaLancarAvulsa } from '../validators/lancar-avulsa.validator.js';
import type { EntradaTransferir } from '../validators/transferir.validator.js';

export interface ServicosDasAvulsas {
  readonly transferencias: Pick<TransferenciasService, 'criar'>;
  readonly avulsas: Pick<AvulsasService, 'lancar'>;
}

const pedidoDe = <Entrada>(req: Request, entrada: Entrada): PedidoNoLivro<Entrada> => ({
  ator: atorDa(req),
  entrada,
  chave: chaveDeIdempotenciaDa(req),
  origem: origemDa(req),
});

/** /transferencias e /movimentacoes. Responde sempre com `res.json` (idempotência). */
export class AvulsasController {
  constructor(private readonly servicos: ServicosDasAvulsas) {}

  transferir: AcaoComCorpo<EntradaTransferir> = async (entrada, req, res) => {
    const criada = await this.servicos.transferencias.criar(pedidoDe(req, entrada));
    res.status(StatusHttp.CRIADO).json(Resposta.ok(criada));
  };

  lancar: AcaoComCorpo<EntradaLancarAvulsa> = async (entrada, req, res) => {
    const lancada = await this.servicos.avulsas.lancar(pedidoDe(req, entrada));
    res.status(StatusHttp.CRIADO).json(Resposta.ok(lancada));
  };
}
