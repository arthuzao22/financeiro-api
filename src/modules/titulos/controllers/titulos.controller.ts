import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { TitulosService } from '../services/titulos.service.js';
import type { EntradaCriarTitulo } from '../validators/criar-titulo.validator.js';

/** /titulos: títulos a pagar e a receber da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class TitulosController {
  constructor(private readonly titulos: TitulosService) {}

  criar: AcaoComCorpo<EntradaCriarTitulo> = async (entrada, req, res) => {
    const titulo = await this.titulos.criar({ ator: atorDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.criado(titulo));
  };
}
