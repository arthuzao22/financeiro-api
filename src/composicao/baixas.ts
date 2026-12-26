import { Auditor } from '../infra/auditoria/auditor.js';
import type { AlcadaService } from '../modules/aprovacoes/services/alcada.service.js';
import { BaixasController } from '../modules/baixas/controllers/baixas.controller.js';
import { BaixaMapper } from '../modules/baixas/mappers/baixa.mapper.js';
import { PedidoDeExcessoMapper } from '../modules/baixas/mappers/pedido-de-excesso.mapper.js';
import { PreviaDaBaixaMapper } from '../modules/baixas/mappers/previa-da-baixa.mapper.js';
import { ConferenciaDaBaixa } from '../modules/baixas/services/conferencia-da-baixa.js';
import { LimiteDaBaixaService } from '../modules/baixas/services/limite-da-baixa.service.js';
import { PedidoDeExcessoService } from '../modules/baixas/services/pedido-de-excesso.service.js';
import { PreviaDaBaixaService } from '../modules/baixas/services/previa-da-baixa.service.js';
import {
  type DependenciasDoRegistroDeBaixa,
  RegistroDeBaixaService,
} from '../modules/baixas/services/registro-de-baixa.service.js';
import { PreviaDaBaixaValidator } from '../modules/baixas/validators/previa-da-baixa.validator.js';
import type { ArquivosService } from '../modules/arquivos/services/arquivos.service.js';
import type { LivroDaBaixaService } from '../modules/movimentacoes/services/livro-da-baixa.service.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import type { TituloSobBaixaService } from '../modules/titulos/services/titulo-sob-baixa.service.js';
import { IdDoTituloValidator } from '../modules/titulos/validators/id-do-titulo.validator.js';
import { montarAberturaDeExcesso, montarAlcada, montarPedidosDeExcesso } from './aprovacoes.js';
import type { Base } from './base.js';
import { montarContasParaLancamento } from './contas-financeiras.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarLivroDaBaixa } from './movimentacoes.js';
import { montarCategoriasPorFuncao } from './plano-de-contas.js';
import { montarComprovanteDaBaixa, montarTituloSobBaixa } from './titulos.js';

type PecasComuns = Pick<
  DependenciasDoRegistroDeBaixa,
  'excessos' | 'conferencia' | 'limite' | 'vinculos' | 'fuso'
> & {
  readonly titulos: TituloSobBaixaService;
  readonly livro: LivroDaBaixaService;
  readonly alcada: AlcadaService;
};

/** O que baixar e pedir o excesso têm em comum: as mesmas conferências e o mesmo limite. */
function montarPecas(base: Pick<Base, 'banco'>): PecasComuns {
  const titulos = montarTituloSobBaixa();
  const livro = montarLivroDaBaixa();
  const excessos = montarPedidosDeExcesso();
  const alcada = montarAlcada(base);
  const conferencia = new ConferenciaDaBaixa({
    titulos,
    categorias: montarCategoriasPorFuncao(),
    contas: montarContasParaLancamento(),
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

/** O relógio só é trocado nos testes. */
export function montarRegistroDeBaixa(
  base: Pick<Base, 'banco' | 'logger'>,
  arquivos: ArquivosService,
  agora: () => Date = () => new Date(),
): RegistroDeBaixaService {
  const { banco, logger } = base;
  return new RegistroDeBaixaService({
    ...montarPecas(base),
    comprovantes: montarComprovanteDaBaixa(arquivos),
    banco,
    logger,
    auditor: new Auditor(),
    mapper: new BaixaMapper(),
    agora,
  });
}

function montarPedidoDeExcesso(base: Pick<Base, 'banco'>): PedidoDeExcessoService {
  const pecas = montarPecas(base);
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
    alcada: { faixasPara: async (tx, consulta) => alcada.faixasParaConsulta(tx, consulta) },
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
 * encargos sugeridos e o limite (S6.5b); e pedir o que passa do limite (S6.4e3). O serviço de arquivos, para
 * o comprovante (S6.4f2), é o mesmo do /arquivos.
 */
export function montarBaixas(
  base: Pick<Base, 'banco' | 'logger'>,
  arquivos: ArquivosService,
): BaixasController {
  return new BaixasController(
    {
      registro: montarRegistroDeBaixa(base, arquivos),
      previa: montarPrevia(base),
      excessos: montarPedidoDeExcesso(base),
    },
    { idDoTitulo: new IdDoTituloValidator(), previa: new PreviaDaBaixaValidator() },
  );
}
