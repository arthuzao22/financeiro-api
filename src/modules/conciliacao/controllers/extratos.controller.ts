import { chaveDeIdempotenciaDa } from '../../../shared/http/chave-de-idempotencia.js';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { CriacaoPelaLinhaService } from '../services/criacao-pela-linha.service.js';
import type { EntradaCriarPelaLinha } from '../validators/criar-pela-linha.validator.js';
import type { IdDaLinhaValidator } from '../validators/id-da-linha.validator.js';

/** /extratos: as linhas do extrato já importado. Responde sempre com `res.json` (idempotência). */
export class ExtratosController {
  constructor(
    private readonly criacao: Pick<CriacaoPelaLinhaService, 'criar'>,
    private readonly parametros: IdDaLinhaValidator,
  ) {}

  criarMovimentacao: AcaoComCorpo<EntradaCriarPelaLinha> = async (entrada, req, res) => {
    const { linhaId } = this.parametros.validar(req.params);
    const pedido = { ator: atorDa(req), linhaId, entrada, chave: chaveDeIdempotenciaDa(req) };
    const criada = await this.criacao.criar({ ...pedido, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.ok(criada));
  };
}
