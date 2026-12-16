import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { PedidoSobrePessoa, PessoasService } from '../services/pessoas.service.js';
import type { EntradaAlterarPessoa } from '../validators/alterar-pessoa.validator.js';
import type { EntradaCriarPessoa } from '../validators/criar-pessoa.validator.js';
import type { IdDaPessoaValidator } from '../validators/id-da-pessoa.validator.js';
import type { ListarPessoasValidator } from '../validators/listar-pessoas.validator.js';
import type { EntradaVersaoDaPessoa } from '../validators/versao-da-pessoa.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDePessoas {
  readonly id: IdDaPessoaValidator;
  readonly listar: ListarPessoasValidator;
}

/** /pessoas: clientes e fornecedores da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class PessoasController {
  constructor(
    private readonly pessoas: PessoasService,
    private readonly validadores: ValidadoresDePessoas,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const pagina = await this.pessoas.listar(atorDa(req), this.validadores.listar.validar(req.query));
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  obter = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.id.validar(req.params);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.pessoas.obter(atorDa(req), id)));
  };

  criar: AcaoComCorpo<EntradaCriarPessoa> = async (entrada, req, res) => {
    const pessoa = await this.pessoas.criar({ ator: atorDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.criado(pessoa));
  };

  alterar: AcaoComCorpo<EntradaAlterarPessoa> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.pessoas.alterar(this.pedido(req, entrada))));
  };

  desativar: AcaoComCorpo<EntradaVersaoDaPessoa> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.pessoas.desativar(this.pedido(req, entrada))));
  };

  ativar: AcaoComCorpo<EntradaVersaoDaPessoa> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.pessoas.ativar(this.pedido(req, entrada))));
  };

  private pedido<E extends { readonly versao: number }>(req: Request, entrada: E): PedidoSobrePessoa<E> {
    const { id } = this.validadores.id.validar(req.params);
    return { ator: atorDa(req), id, entrada, origem: origemDa(req) };
  }
}
