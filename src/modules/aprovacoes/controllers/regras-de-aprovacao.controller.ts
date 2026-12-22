import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { RegrasDeAprovacaoService } from '../services/regras-de-aprovacao.service.js';
import type { EntradaAlterarRegra } from '../validators/alterar-regra-de-aprovacao.validator.js';
import type { EntradaCriarRegra } from '../validators/criar-regra-de-aprovacao.validator.js';
import type { IdDaRegraDeAprovacaoValidator } from '../validators/id-da-regra-de-aprovacao.validator.js';
import type { ListarRegrasDeAprovacaoValidator } from '../validators/listar-regras-de-aprovacao.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDeRegras {
  readonly id: IdDaRegraDeAprovacaoValidator;
  readonly listar: ListarRegrasDeAprovacaoValidator;
}

/** /aprovacoes/regras: a alçada da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class RegrasDeAprovacaoController {
  constructor(
    private readonly regras: RegrasDeAprovacaoService,
    private readonly validadores: ValidadoresDeRegras,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const entrada = this.validadores.listar.validar(req.query);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.regras.listar(atorDa(req), entrada)));
  };

  obter = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.id.validar(req.params);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.regras.obter(atorDa(req), id)));
  };

  criar: AcaoComCorpo<EntradaCriarRegra> = async (entrada, req, res) => {
    const regra = await this.regras.criar({ ator: atorDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.criado(regra));
  };

  alterar: AcaoComCorpo<EntradaAlterarRegra> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const regra = await this.regras.alterar({ ator: atorDa(req), id, entrada, origem: origemDa(req) });
    res.status(StatusHttp.OK).json(Resposta.ok(regra));
  };
}
