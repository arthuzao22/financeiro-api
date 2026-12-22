import { PoliticaDeRitmoDoConvite } from '../domain/equipe/politica-de-ritmo-do-convite.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { OutboxPublisher } from '../infra/outbox/outbox-publisher.js';
import type { SessoesService } from '../modules/auth/services/sessoes.service.js';
import { EquipeController } from '../modules/equipe/controllers/equipe.controller.js';
import { MembroMapper } from '../modules/equipe/mappers/membro.mapper.js';
import { NaoConcederAlemDoProprioRegra } from '../modules/equipe/regras/nao-conceder-alem-do-proprio.regra.js';
import { NaoRemoverUltimoAdminRegra } from '../modules/equipe/regras/nao-remover-ultimo-admin.regra.js';
import { RitmoDoConviteRegra } from '../modules/equipe/regras/ritmo-do-convite.regra.js';
import { EquipeRepository } from '../modules/equipe/repositories/equipe.repository.js';
import { VinculosDaEmpresaRepository } from '../modules/equipe/repositories/vinculos-da-empresa.repository.js';
import { ConvidadorDeMembro } from '../modules/equipe/services/convidador-de-membro.js';
import { EquipeService, type RegrasDaEquipe } from '../modules/equipe/services/equipe.service.js';
import { VinculosDaEmpresaService } from '../modules/equipe/services/vinculos-da-empresa.service.js';
import { IdDoMembroValidator } from '../modules/equipe/validators/id-do-membro.validator.js';
import { ListarEquipeValidator } from '../modules/equipe/validators/listar-equipe.validator.js';
import { ConjuntoDeRegras } from '../shared/validators/conjunto-de-regras.js';
import type { Base } from './base.js';

function montarRegras(equipe: EquipeRepository): RegrasDaEquipe {
  return {
    ultimoAdmin: new ConjuntoDeRegras([new NaoRemoverUltimoAdminRegra(equipe)]),
    concessao: new ConjuntoDeRegras([new NaoConcederAlemDoProprioRegra()]),
    ritmo: new ConjuntoDeRegras([new RitmoDoConviteRegra(equipe, new PoliticaDeRitmoDoConvite())]),
  };
}

/** Convite de membro: usado pela equipe (S1.7) e pela plataforma no primeiro admin (S2.4b). */
export function montarConvidador(equipe: EquipeRepository = new EquipeRepository()): ConvidadorDeMembro {
  return new ConvidadorDeMembro(equipe, new OutboxPublisher());
}

/** Vínculos da empresa e o que cada um pode: usado pelas regras de aprovação (S5.3). */
export function montarVinculosDaEmpresa(): VinculosDaEmpresaService {
  return new VinculosDaEmpresaService(new VinculosDaEmpresaRepository());
}

/** /equipe (S1.7). As sessões são derrubadas pelo service do auth (suspender). */
export function montarEquipe(base: Pick<Base, 'banco'>, sessoes: SessoesService): EquipeController {
  const equipe = new EquipeRepository();
  const service = new EquipeService({
    banco: base.banco,
    equipe,
    sessoes,
    regras: montarRegras(equipe),
    mapper: new MembroMapper(),
    auditor: new Auditor(),
    convidador: montarConvidador(equipe),
  });
  const validadores = { id: new IdDoMembroValidator(), listar: new ListarEquipeValidator() };
  return new EquipeController(service, validadores);
}
