import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { ConsultaDeRecorrenciasService } from '../services/consulta-de-recorrencias.service.js';
import type { EdicaoDeRecorrenciaService } from '../services/edicao-de-recorrencia.service.js';
import type { EstadosDaRecorrenciaService } from '../services/estados-da-recorrencia.service.js';
import type { ProximaDataDaRecorrenciaService } from '../services/proxima-data-da-recorrencia.service.js';
import type { RecorrenciasService } from '../services/recorrencias.service.js';
import type { ValoresDaRecorrenciaService } from '../services/valores-da-recorrencia.service.js';
import type { EntradaAlterarValor } from '../validators/alterar-valor.validator.js';
import type { EntradaCorrigirValor } from '../validators/corrigir-valor.validator.js';
import type { EntradaCriarRecorrencia } from '../validators/criar-recorrencia.validator.js';
import type { EntradaDecidirData } from '../validators/decidir-data.validator.js';
import type { EntradaEditarRecorrencia } from '../validators/editar-recorrencia.validator.js';
import type { EntradaGerarAtrasadas } from '../validators/gerar-atrasadas.validator.js';
import type { IdDaRecorrenciaValidator } from '../validators/id-da-recorrencia.validator.js';
import type { IdDoValorValidator } from '../validators/id-do-valor.validator.js';
import type { ListarRecorrenciasValidator } from '../validators/listar-recorrencias.validator.js';
import type { ListarTitulosGeradosValidator } from '../validators/listar-titulos-gerados.validator.js';
import type { EntradaMudarEstado } from '../validators/mudar-estado.validator.js';
import type { EntradaPularAtrasadas } from '../validators/pular-atrasadas.validator.js';

export interface ServicosDeRecorrencias {
  readonly recorrencias: RecorrenciasService;
  readonly edicao: EdicaoDeRecorrenciaService;
  readonly valores: ValoresDaRecorrenciaService;
  readonly estados: EstadosDaRecorrenciaService;
  readonly proximaData: ProximaDataDaRecorrenciaService;
  readonly consulta: ConsultaDeRecorrenciasService;
}

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDeRecorrencias {
  readonly id: IdDaRecorrenciaValidator;
  readonly valor: IdDoValorValidator;
  readonly listar: ListarRecorrenciasValidator;
  readonly listarTitulos: ListarTitulosGeradosValidator;
}

/** /recorrencias da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class RecorrenciasController {
  constructor(
    private readonly servicos: ServicosDeRecorrencias,
    private readonly validadores: ValidadoresDeRecorrencias,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const entrada = this.validadores.listar.validar(req.query);
    const pagina = await this.servicos.consulta.listar(atorDa(req), entrada);
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  obter = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.id.validar(req.params);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.consulta.obter(atorDa(req), id)));
  };

  listarTitulos = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.id.validar(req.params);
    const entrada = this.validadores.listarTitulos.validar(req.query);
    const pagina = await this.servicos.consulta.listarTitulos(atorDa(req), id, entrada);
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  criar: AcaoComCorpo<EntradaCriarRecorrencia> = async (entrada, req, res) => {
    const pedido = { ator: atorDa(req), entrada, origem: origemDa(req) };
    res.status(StatusHttp.CRIADO).json(Resposta.criado(await this.servicos.recorrencias.criar(pedido)));
  };

  editar: AcaoComCorpo<EntradaEditarRecorrencia> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.edicao.editar(pedido)));
  };

  alterarValor: AcaoComCorpo<EntradaAlterarValor> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.CRIADO).json(Resposta.criado(await this.servicos.valores.alterar(pedido)));
  };

  corrigirValor: AcaoComCorpo<EntradaCorrigirValor> = async (entrada, req, res) => {
    const { id, valorId } = this.validadores.valor.validar(req.params);
    const pedido = { ator: atorDa(req), id, valorId, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.valores.corrigir(pedido)));
  };

  pausar: AcaoComCorpo<EntradaMudarEstado> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.estados.pausar(pedido)));
  };

  retomar: AcaoComCorpo<EntradaMudarEstado> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.estados.retomar(pedido)));
  };

  cancelar: AcaoComCorpo<EntradaMudarEstado> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.estados.cancelar(pedido)));
  };

  pular: AcaoComCorpo<EntradaDecidirData> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.proximaData.pular(pedido)));
  };

  confirmarDuplicidade: AcaoComCorpo<EntradaDecidirData> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.proximaData.confirmarDuplicidade(pedido)));
  };

  gerarAtrasadas: AcaoComCorpo<EntradaGerarAtrasadas> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.proximaData.gerarAtrasadas(pedido)));
  };

  pularAtrasadas: AcaoComCorpo<EntradaPularAtrasadas> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.proximaData.pularAtrasadas(pedido)));
  };
}
