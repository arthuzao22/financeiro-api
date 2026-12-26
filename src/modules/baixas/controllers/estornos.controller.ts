import { chaveDeIdempotenciaDa } from '../../../shared/http/chave-de-idempotencia.js';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { EstornosService } from '../services/estornos.service.js';
import type { EntradaEstornar } from '../validators/estornar.validator.js';
import type { IdDaMovimentacaoValidator } from '../validators/id-da-movimentacao.validator.js';

/** /movimentacoes/:id/estornar. Responde sempre com `res.json` (idempotência). */
export class EstornosController {
  constructor(
    private readonly estornos: Pick<EstornosService, 'estornar'>,
    private readonly idDaMovimentacao: IdDaMovimentacaoValidator,
  ) {}

  estornar: AcaoComCorpo<EntradaEstornar> = async (entrada, req, res) => {
    const { id: movimentacaoId } = this.idDaMovimentacao.validar(req.params);
    const chave = chaveDeIdempotenciaDa(req);
    const pedido = { ator: atorDa(req), movimentacaoId, entrada, chave, origem: origemDa(req) };
    res.status(StatusHttp.CRIADO).json(Resposta.ok(await this.estornos.estornar(pedido)));
  };
}
