import { Auditor } from '../infra/auditoria/auditor.js';
import type { AlcadaService } from '../modules/aprovacoes/services/alcada.service.js';
import type { PedidosDeExcessoService } from '../modules/aprovacoes/services/pedidos-de-excesso.service.js';
import { BaixasController } from '../modules/baixas/controllers/baixas.controller.js';
import { EstornosController } from '../modules/baixas/controllers/estornos.controller.js';
import { BaixaMultiplaMapper } from '../modules/baixas/mappers/baixa-multipla.mapper.js';
import { BaixaMapper } from '../modules/baixas/mappers/baixa.mapper.js';
import { EstornoMapper } from '../modules/baixas/mappers/estorno.mapper.js';
import { PedidoDeExcessoMapper } from '../modules/baixas/mappers/pedido-de-excesso.mapper.js';
import { PreviaDaBaixaMapper } from '../modules/baixas/mappers/previa-da-baixa.mapper.js';
import { BaixaMultiplaService } from '../modules/baixas/services/baixa-multipla.service.js';
import { ComprovanteDoPedido } from '../modules/baixas/services/comprovante-do-pedido.js';
import { ConferenciaDaBaixa } from '../modules/baixas/services/conferencia-da-baixa.js';
import { EstornoDeBaixa } from '../modules/baixas/services/estorno-de-baixa.js';
import { EstornoDeAvulsa } from '../modules/baixas/services/estorno-de-avulsa.js';
import {
  type DependenciasDosEstornos,
  EstornosService,
} from '../modules/baixas/services/estornos.service.js';
import type { FachadaDaBaixa } from '../modules/baixas/services/fachada-da-baixa.js';
import { FachadaDeUmaParcela } from '../modules/baixas/services/fachada-de-uma-parcela.js';
import { FachadaDeVariasParcelas } from '../modules/baixas/services/fachada-de-varias-parcelas.js';
import { GravacaoDaBaixa } from '../modules/baixas/services/gravacao-da-baixa.js';
import { GravacaoDoEstornoDeAvulsa } from '../modules/baixas/services/gravacao-do-estorno-de-avulsa.js';
import { GravacaoDoEstorno } from '../modules/baixas/services/gravacao-do-estorno.js';
import { LimiteDaBaixaService } from '../modules/baixas/services/limite-da-baixa.service.js';
import { NucleoDaBaixa } from '../modules/baixas/services/nucleo-da-baixa.js';
import { PedidoDeExcessoService } from '../modules/baixas/services/pedido-de-excesso.service.js';
import { PreviaDaBaixaService } from '../modules/baixas/services/previa-da-baixa.service.js';
import { RecusaUnica } from '../modules/baixas/services/recusa-unica.js';
import type { RecusasDaBaixa } from '../modules/baixas/services/recusas-da-baixa.js';
import { RecusasJuntas } from '../modules/baixas/services/recusas-juntas.js';
import { RegistroDeBaixaService } from '../modules/baixas/services/registro-de-baixa.service.js';
import { IdDaMovimentacaoValidator } from '../modules/baixas/validators/id-da-movimentacao.validator.js';
import { PreviaDaBaixaValidator } from '../modules/baixas/validators/previa-da-baixa.validator.js';
import type { ArquivosService } from '../modules/arquivos/services/arquivos.service.js';
import type { VinculosDaEmpresaService } from '../modules/equipe/services/vinculos-da-empresa.service.js';
import type { LivroDaBaixaService } from '../modules/movimentacoes/services/livro-da-baixa.service.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import type { TituloSobBaixaService } from '../modules/titulos/services/titulo-sob-baixa.service.js';
import { IdDoTituloValidator } from '../modules/titulos/validators/id-do-titulo.validator.js';
import { montarAberturaDeExcesso, montarAlcada, montarPedidosDeExcesso } from './aprovacoes.js';
import type { Base } from './base.js';
import { montarContasParaLancamento } from './contas-financeiras.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarLivroDaBaixa, montarMovimentacoesConciliadas } from './movimentacoes.js';
import { montarModulosDaEmpresa } from './organizacoes.js';
import { montarCategoriasPorFuncao } from './plano-de-contas.js';
import { montarComprovanteDaBaixa, montarTituloSobBaixa } from './titulos.js';

interface PecasComuns {
  readonly titulos: TituloSobBaixaService;
  readonly livro: LivroDaBaixaService;
  readonly excessos: PedidosDeExcessoService;
  readonly alcada: AlcadaService;
  readonly conferencia: ConferenciaDaBaixa;
  readonly limite: LimiteDaBaixaService;
  readonly vinculos: VinculosDaEmpresaService;
  readonly fuso: FusoDaEmpresaRepository;
}

/** O que baixar e pedir o excesso têm em comum: as mesmas conferências e o mesmo limite. */
function montarPecas(base: Pick<Base, 'banco'>, recusas: RecusasDaBaixa): PecasComuns {
  const titulos = montarTituloSobBaixa();
  const livro = montarLivroDaBaixa();
  const excessos = montarPedidosDeExcesso();
  const alcada = montarAlcada(base);
  const conferencia = new ConferenciaDaBaixa({
    titulos,
    categorias: montarCategoriasPorFuncao(),
    contas: montarContasParaLancamento(),
    recusas,
  });
  const limite = new LimiteDaBaixaService({ alcada, titulos, livro, excessos });
  const vinculos = montarVinculosDaEmpresa();
  return {
    titulos,
    livro,
    excessos,
    alcada,
    conferencia,
    limite,
    vinculos,
    fuso: new FusoDaEmpresaRepository(),
  };
}

/** O serviço de arquivos, para o comprovante; o relógio só é trocado nos testes. */
export interface OpcoesDoNucleo<Relido, Resposta> {
  readonly arquivos: ArquivosService;
  readonly agora: () => Date;
  readonly fachada: FachadaDaBaixa<Relido, Resposta>;
}

/** O núcleo de toda rota que baixa: as recusas da conferência são as da fachada. */
export function montarNucleoDaBaixa<Relido, Resposta>(
  { banco }: Pick<Base, 'banco'>,
  { arquivos, agora, fachada }: OpcoesDoNucleo<Relido, Resposta>,
): NucleoDaBaixa<Relido, Resposta> {
  const pecas = montarPecas({ banco }, fachada.recusas);
  const comprovantes = new ComprovanteDoPedido(montarComprovanteDaBaixa(arquivos));
  const gravacao = new GravacaoDaBaixa({ ...pecas, comprovantes, auditor: new Auditor() });
  return new NucleoDaBaixa({ ...pecas, banco, comprovantes, gravacao, agora, fachada });
}

/** O relógio só é trocado nos testes. */
export function montarRegistroDeBaixa(
  { banco, logger }: Pick<Base, 'banco' | 'logger'>,
  arquivos: ArquivosService,
  agora: () => Date = () => new Date(),
): RegistroDeBaixaService {
  const titulos = montarTituloSobBaixa();
  const fachada = new FachadaDeUmaParcela({ titulos, recusas: new RecusaUnica(), mapper: new BaixaMapper() });
  return new RegistroDeBaixaService({
    nucleo: montarNucleoDaBaixa({ banco }, { arquivos, agora, fachada }),
    logger,
  });
}

function montarBaixaMultipla(
  { banco, logger }: Pick<Base, 'banco' | 'logger'>,
  arquivos: ArquivosService,
): BaixaMultiplaService {
  const fachada = new FachadaDeVariasParcelas({
    titulos: montarTituloSobBaixa(),
    recusas: new RecusasJuntas(),
    mapper: new BaixaMultiplaMapper(),
  });
  const agora = (): Date => new Date();
  return new BaixaMultiplaService({
    nucleo: montarNucleoDaBaixa({ banco }, { arquivos, agora, fachada }),
    logger,
  });
}

function montarPedidoDeExcesso(base: Pick<Base, 'banco'>): PedidoDeExcessoService {
  const pecas = montarPecas(base, new RecusaUnica());
  return new PedidoDeExcessoService({
    ...pecas,
    banco: base.banco,
    aberturas: montarAberturaDeExcesso(pecas.alcada),
    mapper: new PedidoDeExcessoMapper(),
    agora: () => new Date(),
  });
}

/**
 * O limite da prévia (S6.5b2): a mesma montagem, com a alçada que não trava o módulo nem as regras. NUNCA o
 * use para baixar ou pedir o excesso, que ficam com o de `montarPecas`.
 */
export function montarLimiteDaPrevia(base: Pick<Base, 'banco'>): Pick<LimiteDaBaixaService, 'limiteDe'> {
  const alcada = montarAlcada(base);
  return new LimiteDaBaixaService({
    alcada: { faixasDeVarios: async (tx, titulos) => alcada.faixasDeVariosParaConsulta(tx, titulos) },
    titulos: montarTituloSobBaixa(),
    livro: montarLivroDaBaixa(),
    excessos: montarPedidosDeExcesso(),
  });
}

function montarPrevia({ banco }: Pick<Base, 'banco'>): PreviaDaBaixaService {
  return new PreviaDaBaixaService({
    banco,
    titulos: montarTituloSobBaixa(),
    limite: montarLimiteDaPrevia({ banco }),
    fuso: new FusoDaEmpresaRepository(),
    mapper: new PreviaDaBaixaMapper(),
    agora: () => new Date(),
  });
}

/**
 * /titulos/:id/baixas (S6.4b, S6.5): pagar, dentro do limite de multa e juros, ou receber; ver antes os
 * encargos sugeridos e o limite (S6.5b); e pedir o que passa do limite (S6.4e3). /baixas (S6.6c): várias
 * parcelas de uma vez. O serviço de arquivos, para o comprovante (S6.4f2), é o mesmo do /arquivos.
 */
export function montarBaixas(
  base: Pick<Base, 'banco' | 'logger'>,
  arquivos: ArquivosService,
): BaixasController {
  return new BaixasController(
    {
      registro: montarRegistroDeBaixa(base, arquivos),
      multipla: montarBaixaMultipla(base, arquivos),
      previa: montarPrevia(base),
      excessos: montarPedidoDeExcesso(base),
    },
    { idDoTitulo: new IdDoTituloValidator(), previa: new PreviaDaBaixaValidator() },
  );
}

/**
 * O estorno e o intragrupo ficam com a baixa, que os recusa com o código deles sem pedir o módulo bancario.
 */
const roteirosDoEstorno = (
  baixa: EstornoDeBaixa,
  avulsa: EstornoDeAvulsa,
): DependenciasDosEstornos['roteiros'] => ({
  pagamento: baixa,
  recebimento: baixa,
  estorno: baixa,
  intragrupo: baixa,
  transferencia: avulsa,
  tarifa: avulsa,
  rendimento: avulsa,
  ajuste_saldo: avulsa,
});

/** /movimentacoes/:id/estornar: a baixa inteira (S6.7c) ou a avulsa, com o par da transferência (S6.8b). */
export function montarEstornos({ banco, logger }: Pick<Base, 'banco' | 'logger'>): EstornosController {
  const titulos = montarTituloSobBaixa();
  const livro = montarLivroDaBaixa();
  const auditor = new Auditor();
  const comum = {
    livro,
    contas: montarContasParaLancamento(),
    conciliadas: montarMovimentacoesConciliadas(),
    vinculos: montarVinculosDaEmpresa(),
    mapper: new EstornoMapper(),
  };
  const gravacao = new GravacaoDoEstorno({ titulos, livro, auditor });
  const baixa = new EstornoDeBaixa({ ...comum, titulos, gravacao });
  const avulsa = new EstornoDeAvulsa({
    ...comum,
    modulos: montarModulosDaEmpresa({ banco }),
    gravacao: new GravacaoDoEstornoDeAvulsa({ livro, auditor }),
  });
  const estornos = new EstornosService({
    banco,
    logger,
    livro,
    roteiros: roteirosDoEstorno(baixa, avulsa),
    fuso: new FusoDaEmpresaRepository(),
    agora: () => new Date(),
  });
  return new EstornosController(estornos, new IdDaMovimentacaoValidator());
}
