import { Auditor } from '../infra/auditoria/auditor.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import { TitulosController } from '../modules/titulos/controllers/titulos.controller.js';
import { TituloMapper } from '../modules/titulos/mappers/titulo.mapper.js';
import { ParcelasRepository } from '../modules/titulos/repositories/parcelas.repository.js';
import { RateiosRepository } from '../modules/titulos/repositories/rateios.repository.js';
import { ReferenciasDoTituloRepository } from '../modules/titulos/repositories/referencias-do-titulo.repository.js';
import { TitulosRepository } from '../modules/titulos/repositories/titulos.repository.js';
import { CategoriasAnaliticasAtivasRegra } from '../modules/titulos/regras/categorias-analiticas-ativas.regra.js';
import { CentrosDeCustoAtivosRegra } from '../modules/titulos/regras/centros-de-custo-ativos.regra.js';
import { ContaPrevistaAtivaRegra } from '../modules/titulos/regras/conta-prevista-ativa.regra.js';
import type { ContextoDasReferencias } from '../modules/titulos/regras/contexto-das-referencias.js';
import { PessoaAtivaRegra } from '../modules/titulos/regras/pessoa-ativa.regra.js';
import { DuplicidadeDeTituloService } from '../modules/titulos/services/duplicidade-de-titulo.service.js';
import { TitulosService } from '../modules/titulos/services/titulos.service.js';
import { ConjuntoDeRegras } from '../shared/validators/conjunto-de-regras.js';
import type { Base } from './base.js';

/** Referências do título na ordem das travas (D52 j): pessoa, categorias, centros, conta. */
function montarRegras(): ConjuntoDeRegras<ContextoDasReferencias> {
  const referencias = new ReferenciasDoTituloRepository();
  return new ConjuntoDeRegras<ContextoDasReferencias>([
    new PessoaAtivaRegra(referencias),
    new CategoriasAnaliticasAtivasRegra(referencias),
    new CentrosDeCustoAtivosRegra(referencias),
    new ContaPrevistaAtivaRegra(referencias),
  ]);
}

/** /titulos (S4.3). */
export function montarTitulos(base: Pick<Base, 'banco'>): TitulosController {
  const titulos = new TitulosRepository();
  const parcelas = new ParcelasRepository();
  const service = new TitulosService({
    banco: base.banco,
    titulos,
    parcelas,
    rateios: new RateiosRepository(),
    regras: montarRegras(),
    duplicidade: new DuplicidadeDeTituloService(titulos, parcelas),
    fuso: new FusoDaEmpresaRepository(),
    mapper: new TituloMapper(),
    auditor: new Auditor(),
    agora: () => new Date(),
  });
  return new TitulosController(service);
}
