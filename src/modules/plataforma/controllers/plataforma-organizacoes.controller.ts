import type { Request, Response } from 'express';
import { adminDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type {
  OrganizacoesDaPlataformaService,
  PedidoSobreOrganizacao,
} from '../services/organizacoes-da-plataforma.service.js';
import type { EntradaCriarOrganizacao } from '../validators/criar-organizacao.validator.js';
import type { IdNaUrlValidator } from '../validators/id-na-url.validator.js';
import type { ListarOrganizacoesValidator } from '../validators/listar-organizacoes.validator.js';
import type { EntradaVersaoDaOrganizacao } from '../validators/versao-da-organizacao.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDasOrganizacoes {
  readonly id: IdNaUrlValidator;
  readonly listar: ListarOrganizacoesValidator;
}

/** /plataforma/organizacoes (S2.4b): só o admin da plataforma. Responde sempre com `res.json`. */
export class PlataformaOrganizacoesController {
  constructor(
    private readonly organizacoes: OrganizacoesDaPlataformaService,
    private readonly validadores: ValidadoresDasOrganizacoes,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const entrada = this.validadores.listar.validar(req.query);
    const pagina = await this.organizacoes.listar(adminDa(req), entrada);
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  obter = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.id.validar(req.params);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.organizacoes.obter(adminDa(req), id)));
  };

  criar: AcaoComCorpo<EntradaCriarOrganizacao> = async (entrada, req, res) => {
    const criada = await this.organizacoes.criar({ admin: adminDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.criado(criada));
  };

  aprovar: AcaoComCorpo<EntradaVersaoDaOrganizacao> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.organizacoes.aprovar(this.pedido(req, entrada))));
  };

  rejeitar: AcaoComCorpo<EntradaVersaoDaOrganizacao> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.organizacoes.rejeitar(this.pedido(req, entrada))));
  };

  suspender: AcaoComCorpo<EntradaVersaoDaOrganizacao> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.organizacoes.suspender(this.pedido(req, entrada))));
  };

  reativar: AcaoComCorpo<EntradaVersaoDaOrganizacao> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.organizacoes.reativar(this.pedido(req, entrada))));
  };

  /** Sem corpo: reenvia o convite do primeiro admin ainda pendente. */
  reenviarConvite = async (req: Request, res: Response): Promise<void> => {
    const organizacao = await this.organizacoes.reenviarConvite(this.pedido(req, null));
    res.status(StatusHttp.OK).json(Resposta.ok(organizacao));
  };

  private pedido<E>(req: Request, entrada: E): PedidoSobreOrganizacao<E> {
    const { id } = this.validadores.id.validar(req.params);
    return { admin: adminDa(req), id, entrada, origem: origemDa(req) };
  }
}
