import { Auditor } from '../infra/auditoria/auditor.js';
import { BaixasController } from '../modules/baixas/controllers/baixas.controller.js';
import { BaixaMapper } from '../modules/baixas/mappers/baixa.mapper.js';
import { ConferenciaDaBaixa } from '../modules/baixas/services/conferencia-da-baixa.js';
import { LimiteDaBaixaService } from '../modules/baixas/services/limite-da-baixa.service.js';
import { RegistroDeBaixaService } from '../modules/baixas/services/registro-de-baixa.service.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import { IdDoTituloValidator } from '../modules/titulos/validators/id-do-titulo.validator.js';
import { montarAlcada, montarPedidosDeExcesso } from './aprovacoes.js';
import type { Base } from './base.js';
import { montarContasParaLancamento } from './contas-financeiras.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarLivroDaBaixa } from './movimentacoes.js';
import { montarCategoriasPorFuncao } from './plano-de-contas.js';
import { montarTituloSobBaixa } from './titulos.js';

/** O relógio só é trocado nos testes. */
export function montarRegistroDeBaixa(
  base: Pick<Base, 'banco' | 'logger'>,
  agora: () => Date = () => new Date(),
): RegistroDeBaixaService {
  const titulos = montarTituloSobBaixa();
  const livro = montarLivroDaBaixa();
  const excessos = montarPedidosDeExcesso();
  const conferencia = new ConferenciaDaBaixa({
    titulos,
    categorias: montarCategoriasPorFuncao(),
    contas: montarContasParaLancamento(),
  });
  return new RegistroDeBaixaService({
    banco: base.banco,
    logger: base.logger,
    titulos,
    livro,
    conferencia,
    limite: new LimiteDaBaixaService({ alcada: montarAlcada(base), titulos, livro, excessos }),
    excessos,
    vinculos: montarVinculosDaEmpresa(),
    fuso: new FusoDaEmpresaRepository(),
    auditor: new Auditor(),
    mapper: new BaixaMapper(),
    agora,
  });
}

/** /titulos/:id/baixas (S6.4b): pagar dentro do limite de multa e juros. */
export function montarBaixas(base: Pick<Base, 'banco' | 'logger'>): BaixasController {
  return new BaixasController(montarRegistroDeBaixa(base), new IdDoTituloValidator());
}
