import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { CadastroService } from '../services/cadastro.service.js';
import type { EntradaConfirmarCadastro } from '../validators/confirmar-cadastro.validator.js';
import type { EntradaCriarCadastro } from '../validators/criar-cadastro.validator.js';

/**
 * Autocadastro público (S2.5). O pedido responde sempre 202 `{ recebido: true }`, qualquer que
 * seja o caso; a confirmação não abre sessão (o painel leva a pessoa ao login).
 */
export class CadastroController {
  constructor(private readonly cadastros: CadastroService) {}

  criar: AcaoComCorpo<EntradaCriarCadastro> = async (corpo, req, res) => {
    await this.cadastros.criar({ entrada: corpo, origem: origemDa(req) });
    res.status(StatusHttp.ACEITO).json(Resposta.ok({ recebido: true }));
  };

  confirmar: AcaoComCorpo<EntradaConfirmarCadastro> = async (corpo, req, res) => {
    await this.cadastros.confirmar(corpo, origemDa(req));
    res.status(StatusHttp.OK).json(Resposta.ok({ cadastroConfirmado: true }));
  };
}
