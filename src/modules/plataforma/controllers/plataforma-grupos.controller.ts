import type { Request, Response } from 'express';
import { adminDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type {
  GruposDaPlataformaService,
  PedidoSobreGrupo,
} from '../services/grupos-da-plataforma.service.js';
import type { EntradaCriarGrupo } from '../validators/criar-grupo.validator.js';
import type { EmpresaDoGrupoValidator } from '../validators/empresa-do-grupo.validator.js';
import type { GestorDoGrupoValidator } from '../validators/gestor-do-grupo.validator.js';
import type { IdNaUrlValidator } from '../validators/id-na-url.validator.js';
import type { EntradaIncluirEmpresa } from '../validators/incluir-empresa.validator.js';
import type { ListarGruposValidator } from '../validators/listar-grupos.validator.js';
import type { EntradaNomearGestor } from '../validators/nomear-gestor.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDosGrupos {
  readonly id: IdNaUrlValidator;
  readonly empresa: EmpresaDoGrupoValidator;
  readonly gestor: GestorDoGrupoValidator;
  readonly listar: ListarGruposValidator;
}

/** /plataforma/grupos (S2.4b): só o admin da plataforma. Responde sempre com `res.json`. */
export class PlataformaGruposController {
  constructor(
    private readonly grupos: GruposDaPlataformaService,
    private readonly validadores: ValidadoresDosGrupos,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const pagina = await this.grupos.listar(adminDa(req), this.validadores.listar.validar(req.query));
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  obter = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.id.validar(req.params);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.grupos.obter(adminDa(req), id)));
  };

  criar: AcaoComCorpo<EntradaCriarGrupo> = async (entrada, req, res) => {
    const grupo = await this.grupos.criar({ admin: adminDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.criado(grupo));
  };

  incluirEmpresa: AcaoComCorpo<EntradaIncluirEmpresa> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const grupo = await this.grupos.incluirEmpresa(this.pedido(req, id, entrada));
    res.status(StatusHttp.OK).json(Resposta.ok(grupo));
  };

  /** Sem corpo: a empresa vem na URL. */
  retirarEmpresa = async (req: Request, res: Response): Promise<void> => {
    const { id, organizacaoId } = this.validadores.empresa.validar(req.params);
    const grupo = await this.grupos.retirarEmpresa(this.pedido(req, id, { organizacaoId }));
    res.status(StatusHttp.OK).json(Resposta.ok(grupo));
  };

  nomearGestor: AcaoComCorpo<EntradaNomearGestor> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const grupo = await this.grupos.nomearGestor(this.pedido(req, id, entrada));
    res.status(StatusHttp.OK).json(Resposta.ok(grupo));
  };

  /** Sem corpo: o gestor vem na URL. */
  destituirGestor = async (req: Request, res: Response): Promise<void> => {
    const { id, usuarioId } = this.validadores.gestor.validar(req.params);
    const grupo = await this.grupos.destituirGestor(this.pedido(req, id, { usuarioId }));
    res.status(StatusHttp.OK).json(Resposta.ok(grupo));
  };

  private pedido<E>(req: Request, id: string, entrada: E): PedidoSobreGrupo<E> {
    return { admin: adminDa(req), id, entrada, origem: origemDa(req) };
  }
}
