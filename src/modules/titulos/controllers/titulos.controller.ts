import type { Request, Response } from 'express';
import { atorDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { AnexosDoTituloService } from '../services/anexos-do-titulo.service.js';
import type { CancelamentoDeTituloService } from '../services/cancelamento-de-titulo.service.js';
import type { ConsultaDeTitulosService } from '../services/consulta-de-titulos.service.js';
import type { EdicaoDeTituloService } from '../services/edicao-de-titulo.service.js';
import type { LeituraDeLinhaService } from '../services/leitura-de-linha.service.js';
import type { NotaFiscalDoTituloService } from '../services/nota-fiscal-do-titulo.service.js';
import type { ReaplicacaoDaAprovacaoService } from '../services/reaplicacao-da-aprovacao.service.js';
import type { ReenvioDaAprovacaoService } from '../services/reenvio-da-aprovacao.service.js';
import type { TitulosService } from '../services/titulos.service.js';
import type { EntradaAnexarArquivo } from '../validators/anexar-arquivo.validator.js';
import type { EntradaCancelarTitulo } from '../validators/cancelar-titulo.validator.js';
import type { EntradaCriarTitulo } from '../validators/criar-titulo.validator.js';
import type { EntradaEditarTitulo } from '../validators/editar-titulo.validator.js';
import type { IdDoAnexoValidator } from '../validators/id-do-anexo.validator.js';
import type { IdDoTituloValidator } from '../validators/id-do-titulo.validator.js';
import type { EntradaLerLinhaDigitavel } from '../validators/ler-linha-digitavel.validator.js';
import type { EntradaReaplicarAprovacao } from '../validators/reaplicar-aprovacao.validator.js';
import type { EntradaReenviarAprovacao } from '../validators/reenviar-aprovacao.validator.js';
import type { EntradaRegistrarNotaFiscal } from '../validators/registrar-nota-fiscal.validator.js';
import type { ListarTitulosValidator } from '../validators/listar-titulos.validator.js';
import type { TotaisDosTitulosValidator } from '../validators/totais-dos-titulos.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDeTitulos {
  readonly id: IdDoTituloValidator;
  readonly anexo: IdDoAnexoValidator;
  readonly listar: ListarTitulosValidator;
  readonly totais: TotaisDosTitulosValidator;
}

/**
 * Os serviços de /titulos: criação (S4.3), consulta (S4.4), edição (S4.5), cancelamento (S4.7),
 * anexos e nota fiscal (S4.8), leitura de linha digitável (S4.9), reaplicar a regra de aprovação (S5.5d),
 * reenviar o rejeitado (S5.7).
 */
export interface ServicosDeTitulos {
  readonly criacao: TitulosService;
  readonly consulta: ConsultaDeTitulosService;
  readonly edicao: EdicaoDeTituloService;
  readonly cancelamento: CancelamentoDeTituloService;
  readonly anexos: AnexosDoTituloService;
  readonly notaFiscal: NotaFiscalDoTituloService;
  readonly leitura: LeituraDeLinhaService;
  readonly reaplicacao: ReaplicacaoDaAprovacaoService;
  readonly reenvio: ReenvioDaAprovacaoService;
}

/** /titulos: títulos a pagar e a receber da empresa ativa. Responde sempre com `res.json` (idempotência). */
export class TitulosController {
  constructor(
    private readonly servicos: ServicosDeTitulos,
    private readonly validadores: ValidadoresDeTitulos,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const pagina = await this.servicos.consulta.listar(
      atorDa(req),
      this.validadores.listar.validar(req.query),
    );
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  totais = async (req: Request, res: Response): Promise<void> => {
    const totais = await this.servicos.consulta.totais(
      atorDa(req),
      this.validadores.totais.validar(req.query),
    );
    res.status(StatusHttp.OK).json(Resposta.ok(totais));
  };

  obter = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.id.validar(req.params);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.consulta.obter(atorDa(req), id)));
  };

  /** Só lê (S4.9): 200 mesmo com a linha já em uso. */
  lerLinhaDigitavel: AcaoComCorpo<EntradaLerLinhaDigitavel> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.leitura.ler(atorDa(req), entrada)));
  };

  criar: AcaoComCorpo<EntradaCriarTitulo> = async (entrada, req, res) => {
    const titulo = await this.servicos.criacao.criar({ ator: atorDa(req), entrada, origem: origemDa(req) });
    res.status(StatusHttp.CRIADO).json(Resposta.criado(titulo));
  };

  editar: AcaoComCorpo<EntradaEditarTitulo> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.edicao.editar(pedido)));
  };

  cancelar: AcaoComCorpo<EntradaCancelarTitulo> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.cancelamento.cancelar(pedido)));
  };

  /** Responde o título; a solicitação nova está em `/titulos/:id/aprovacoes`. */
  reaplicarAprovacao: AcaoComCorpo<EntradaReaplicarAprovacao> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.reaplicacao.reaplicar(pedido)));
  };

  /** Responde o título: `aguardando_aprovacao`, ou `aberto` se saiu de toda regra. */
  reenviarAprovacao: AcaoComCorpo<EntradaReenviarAprovacao> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.reenvio.reenviar(pedido)));
  };

  anexar: AcaoComCorpo<EntradaAnexarArquivo> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.CRIADO).json(Resposta.criado(await this.servicos.anexos.anexar(pedido)));
  };

  /** Sem corpo; responde com `res.json` (a idempotência só conclui por ele). */
  desvincularAnexo = async (req: Request, res: Response): Promise<void> => {
    const { id, anexoId } = this.validadores.anexo.validar(req.params);
    const pedido = { ator: atorDa(req), id, anexoId, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.anexos.desvincular(pedido)));
  };

  registrarNotaFiscal: AcaoComCorpo<EntradaRegistrarNotaFiscal> = async (entrada, req, res) => {
    const { id } = this.validadores.id.validar(req.params);
    const pedido = { ator: atorDa(req), id, entrada, origem: origemDa(req) };
    res.status(StatusHttp.OK).json(Resposta.ok(await this.servicos.notaFiscal.registrar(pedido)));
  };
}
