import { criteriosDeConciliacao } from '../domain/conciliacao/criterios-de-conciliacao.js';
import { PontuadorDeConciliacao } from '../domain/conciliacao/pontuador-de-conciliacao.js';
import { Auditor } from '../infra/auditoria/auditor.js';
import { novoUuidV7 } from '../infra/ids/uuid-v7.js';
import { ConciliacaoController } from '../modules/conciliacao/controllers/conciliacao.controller.js';
import { ExtratosController } from '../modules/conciliacao/controllers/extratos.controller.js';
import { ConciliacaoMapper } from '../modules/conciliacao/mappers/conciliacao.mapper.js';
import { CriacaoPelaLinhaMapper } from '../modules/conciliacao/mappers/criacao-pela-linha.mapper.js';
import { SugestaoMapper } from '../modules/conciliacao/mappers/sugestao.mapper.js';
import { AjusteDasConsultasRepository } from '../modules/conciliacao/repositories/ajuste-das-consultas.repository.js';
import { ConciliacoesRepository } from '../modules/conciliacao/repositories/conciliacoes.repository.js';
import { ConciliacoesService } from '../modules/conciliacao/services/conciliacoes.service.js';
import { ConferenciaDaConciliacao } from '../modules/conciliacao/services/conferencia-da-conciliacao.js';
import { CriacaoPelaLinhaService } from '../modules/conciliacao/services/criacao-pela-linha.service.js';
import { DisputasService } from '../modules/conciliacao/services/disputas.service.js';
import { LigacaoDaConciliacao } from '../modules/conciliacao/services/ligacao-da-conciliacao.js';
import { LinhaALancarService } from '../modules/conciliacao/services/linha-a-lancar.service.js';
import { SugestoesService } from '../modules/conciliacao/services/sugestoes.service.js';
import { TransacaoDaCriacao } from '../modules/conciliacao/services/transacao-da-criacao.js';
import { IdDaLinhaValidator } from '../modules/conciliacao/validators/id-da-linha.validator.js';
import { ListarSugestoesValidator } from '../modules/conciliacao/validators/listar-sugestoes.validator.js';
import { FusoDaEmpresaRepository } from '../modules/organizacoes/repositories/fuso-da-empresa.repository.js';
import { montarLancamentoDeAvulsa } from './avulsas.js';
import type { Base } from './base.js';
import { montarContasParaConciliar } from './contas-financeiras.js';
import { montarVinculosDaEmpresa } from './equipe.js';
import { montarLinhasPendentes } from './extratos.js';
import { montarLivroAConciliar } from './movimentacoes.js';
import { montarModulosDaEmpresa } from './organizacoes.js';
import { montarParcelasAConciliar } from './titulos.js';

const montarRepositorio = (): ConciliacoesRepository => new ConciliacoesRepository(() => novoUuidV7());

/** Quem precisa saber se há conciliação pergunta ao livro ou ao extrato, nunca a este módulo. */
function montarLigacao({ banco }: Pick<Base, 'banco'>): LigacaoDaConciliacao {
  const conferencia = new ConferenciaDaConciliacao({
    contas: montarContasParaConciliar(),
    extrato: montarLinhasPendentes(),
    livro: montarLivroAConciliar(),
  });
  return new LigacaoDaConciliacao({
    conferencia,
    conciliacoes: montarRepositorio(),
    modulos: montarModulosDaEmpresa({ banco }),
    vinculos: montarVinculosDaEmpresa(),
    auditor: new Auditor(),
    mapper: new ConciliacaoMapper(),
    novoId: () => novoUuidV7(),
  });
}

/** /conciliacao (S7.6, S7.7a). */
export function montarConciliacao({ banco }: Pick<Base, 'banco'>): ConciliacaoController {
  const criterios = criteriosDeConciliacao();
  const extrato = montarLinhasPendentes();
  const sugestoes = new SugestoesService({
    banco,
    ajuste: new AjusteDasConsultasRepository(),
    contas: montarContasParaConciliar(),
    extrato,
    disputas: new DisputasService({
      extrato,
      livro: montarLivroAConciliar(),
      parcelas: montarParcelasAConciliar(),
    }),
    pontuador: new PontuadorDeConciliacao(criterios),
    mapper: new SugestaoMapper(criterios),
  });
  const conciliacoes = new ConciliacoesService({
    banco,
    ligacao: montarLigacao({ banco }),
    conciliacoes: montarRepositorio(),
  });
  const servicos = { sugestoes, conciliacoes };
  return new ConciliacaoController(servicos, new ListarSugestoesValidator());
}

/** /extratos (S7.7b): lançar e conciliar a partir da linha. */
export function montarExtratos({ banco, logger }: Pick<Base, 'banco' | 'logger'>): ExtratosController {
  const fuso = new FusoDaEmpresaRepository();
  const criacao = new CriacaoPelaLinhaService({
    transacao: new TransacaoDaCriacao({ banco, logger, fuso, agora: () => new Date() }),
    linhas: new LinhaALancarService({ extrato: montarLinhasPendentes(), livro: montarLivroAConciliar() }),
    lancamento: montarLancamentoDeAvulsa({ banco }),
    ligacao: montarLigacao({ banco }),
    conciliacoes: montarRepositorio(),
    mapper: new CriacaoPelaLinhaMapper(),
  });
  return new ExtratosController(criacao, new IdDaLinhaValidator());
}
