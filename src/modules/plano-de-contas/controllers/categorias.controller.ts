import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { CategoriasService, PedidoSobreCategoria } from '../services/categorias.service.js';
import type { EntradaAlterarCategoria } from '../validators/alterar-categoria.validator.js';
import type { EntradaAtribuirFuncao } from '../validators/atribuir-funcao.validator.js';
import type { EntradaCriarCategoria } from '../validators/criar-categoria.validator.js';
import type { IdNoPlanoValidator } from '../validators/id-no-plano.validator.js';
import type { ListarCategoriasValidator } from '../validators/listar-categorias.validator.js';
import type { EntradaMoverCategoria } from '../validators/mover-categoria.validator.js';
import type { EntradaVersaoNoPlano } from '../validators/versao-no-plano.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDeCategorias {
  readonly id: IdNoPlanoValidator;
  readonly listar: ListarCategoriasValidator;
}

/** /categorias: plano de contas da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class CategoriasController {
  constructor(
    private readonly categorias: CategoriasService,
    private readonly validadores: ValidadoresDeCategorias,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const entrada = this.validadores.listar.validar(req.query);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.categorias.listar(atorDa(req), entrada)));
  };

  criar: AcaoComCorpo<EntradaCriarCategoria> = async (entrada, req, res) => {
    const categoria = await this.categorias.criar({ ator: atorDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.criado(categoria));
  };

  alterar: AcaoComCorpo<EntradaAlterarCategoria> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.categorias.alterar(this.pedido(req, entrada))));
  };

  mover: AcaoComCorpo<EntradaMoverCategoria> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.categorias.mover(this.pedido(req, entrada))));
  };

  desativar: AcaoComCorpo<EntradaVersaoNoPlano> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.categorias.desativar(this.pedido(req, entrada))));
  };

  ativar: AcaoComCorpo<EntradaVersaoNoPlano> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.categorias.ativar(this.pedido(req, entrada))));
  };

  atribuirFuncao: AcaoComCorpo<EntradaAtribuirFuncao> = async (entrada, req, res) => {
    res
      .status(StatusHttp.OK)
      .json(Resposta.ok(await this.categorias.atribuirFuncao(this.pedido(req, entrada))));
  };

  private pedido<E extends { readonly versao: number }>(req: Request, entrada: E): PedidoSobreCategoria<E> {
    const { id } = this.validadores.id.validar(req.params);
    return { ator: atorDa(req), id, entrada, origem: origemDa(req) };
  }
}
