import { chaveDeIdempotenciaDa } from '../../../shared/http/chave-de-idempotencia.js';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { IdDoTituloValidator } from '../../titulos/validators/id-do-titulo.validator.js';
import type { RegistroDeBaixaService } from '../services/registro-de-baixa.service.js';
import type { EntradaRegistrarBaixa } from '../validators/registrar-baixa.validator.js';

/** /titulos/:id/baixas. Responde sempre com `res.json` (idempotência). */
export class BaixasController {
  constructor(
    private readonly registro: Pick<RegistroDeBaixaService, 'registrar'>,
    private readonly idDoTitulo: IdDoTituloValidator,
  ) {}

  registrar: AcaoComCorpo<EntradaRegistrarBaixa> = async (entrada, req, res) => {
    const { id: tituloId } = this.idDoTitulo.validar(req.params);
    const chave = chaveDeIdempotenciaDa(req);
    const pedido = { ator: atorDa(req), tituloId, entrada, chave, origem: origemDa(req) };
    res.status(StatusHttp.CRIADO).json(Resposta.ok(await this.registro.registrar(pedido)));
  };
}
