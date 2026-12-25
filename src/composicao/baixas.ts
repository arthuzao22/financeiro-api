import { Auditor } from '../infra/auditoria/auditor.js';
import type { AlcadaService } from '../modules/aprovacoes/services/alcada.service.js';
import { BaixasController } from '../modules/baixas/controllers/baixas.controller.js';
import { BaixaMapper } from '../modules/baixas/mappers/baixa.mapper.js';
import { PedidoDeExcessoMapper } from '../modules/baixas/mappers/pedido-de-excesso.mapper.js';
import { ConferenciaDaBaixa } from '../modules/baixas/services/conferencia-da-baixa.js';
import { LimiteDaBaixaService } from '../modules/baixas/services/limite-da-baixa.service.js';
import { PedidoDeExcessoService } from '../modules/baixas/services/pedido-de-excesso.service.js';
import {
  type DependenciasDoRegistroDeBaixa,
  RegistroDeBaixaService,
} from '../modules/baixas/services/registro-de-baixa.service.js';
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
import { montarTituloSobBaixa } from './titulos.js';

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
  agora: () => Date = () => new Date(),
): RegistroDeBaixaService {
  const { banco, logger } = base;
  return new RegistroDeBaixaService({
    ...montarPecas(base),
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

/** /titulos/:id/baixas (S6.4b): pagar dentro do limite de multa e juros e pedir o que passa dele (S6.4e3). */
export function montarBaixas(base: Pick<Base, 'banco' | 'logger'>): BaixasController {
  return new BaixasController(
    montarRegistroDeBaixa(base),
    montarPedidoDeExcesso(base),
    new IdDoTituloValidator(),
  );
}
