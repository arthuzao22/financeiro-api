import type { Request, Response } from 'express';
import { chaveDeIdempotenciaDa } from '../../../shared/http/chave-de-idempotencia.js';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { ConsultaDeExtratosService } from '../services/consulta-de-extratos.service.js';
import type { CriacaoPelaLinhaService } from '../services/criacao-pela-linha.service.js';
import type { EntradaCriarPelaLinha } from '../validators/criar-pela-linha.validator.js';
import type { IdDaLinhaValidator } from '../validators/id-da-linha.validator.js';
import type { ListarExtratosValidator } from '../validators/listar-extratos.validator.js';

export interface ServicosDosExtratos {
  readonly consulta: Pick<ConsultaDeExtratosService, 'listar'>;
  readonly criacao: Pick<CriacaoPelaLinhaService, 'criar'>;
}

/** /extratos: as linhas do extrato já importado. Responde sempre com `res.json` (idempotência). */
export class ExtratosController {
  constructor(
    private readonly servicos: ServicosDosExtratos,
    private readonly filtros: ListarExtratosValidator,
    private readonly parametros: IdDaLinhaValidator,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const pagina = await this.servicos.consulta.listar(atorDa(req), this.filtros.validar(req.query));
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  criarMovimentacao: AcaoComCorpo<EntradaCriarPelaLinha> = async (entrada, req, res) => {
    const { linhaId } = this.parametros.validar(req.params);
    const pedido = { ator: atorDa(req), linhaId, entrada, chave: chaveDeIdempotenciaDa(req) };
    const criada = await this.servicos.criacao.criar({ ...pedido, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.ok(criada));
  };
}
