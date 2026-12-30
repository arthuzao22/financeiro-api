import type { LadoDaConciliacao } from '../../../domain/conciliacao/lado-da-conciliacao.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { ModulosDaEmpresaService } from '../../organizacoes/services/modulos-da-empresa.service.js';
import type { ConciliacaoDto, ConciliacaoMapper } from '../mappers/conciliacao.mapper.js';
import type { ConciliacoesRepository, NovaConciliacao } from '../repositories/conciliacoes.repository.js';
import type { EntradaConciliar } from '../validators/conciliar.validator.js';
import type { ConferenciaDaConciliacao, LadosConferidos } from './conferencia-da-conciliacao.js';

export interface DependenciasDaLigacao {
  readonly conferencia: ConferenciaDaConciliacao;
  readonly conciliacoes: Pick<ConciliacoesRepository, 'criar'>;
  readonly modulos: Pick<ModulosDaEmpresaService, 'exigirContratado'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'exigirDoProprio'>;
  readonly auditor: Pick<Auditor, 'registrar'>;
  readonly mapper: ConciliacaoMapper;
  readonly novoId: () => string;
}

export interface PedidoDeConciliacao {
  readonly ator: Ator;
  readonly entrada: EntradaConciliar;
  readonly origem: OrigemRequisicao;
}

const retratoDoLado = ({ entradas, saidas }: LadoDaConciliacao): Record<string, string> => ({
  entradas: entradas.paraDecimal(),
  saidas: saidas.paraDecimal(),
});

/**
 * Uma conciliação nova, na transação de quem chama: trava a conta e confere → relê módulo e próprio vínculo, a
 * última trava (quem perdeu o acesso na espera recebe 403) → grava → audita. Quem abre a transação chama
 * `ConciliacoesRepository.conferir` uma vez, no fim: depois dele, a conciliação seguinte seria conferida ainda
 * sem itens.
 */
export class LigacaoDaConciliacao {
  constructor(private readonly deps: DependenciasDaLigacao) {}

  async ligar(tx: Tx, { ator, entrada, origem }: PedidoDeConciliacao): Promise<ConciliacaoDto> {
    const { conferencia, conciliacoes, mapper, novoId } = this.deps;
    const { organizacaoId, usuarioId: criadaPor } = ator.noBanco();
    const lados = await conferencia.conferir(tx, organizacaoId, entrada);
    await this.relerAcesso(tx, ator);
    const nova = { ...entrada, id: novoId(), organizacaoId, criadaPor };
    await conciliacoes.criar(tx, nova);
    await this.auditar(tx, { nova, lados, origem });
    return mapper.recemCriada({ ...entrada, id: nova.id, total: lados.extrato.total }, ator);
  }

  private async relerAcesso(tx: Tx, ator: Ator): Promise<void> {
    await this.deps.modulos.exigirContratado(tx, ator.organizacaoId, 'bancario');
    await this.deps.vinculos.exigirDoProprio(tx, ator, ['conciliacao.operar']);
  }

  /** Entradas e saídas de cada lado: a soma igual pode esconder valores diferentes. Sem descrição do extrato. */
  private async auditar(
    tx: Tx,
    { nova, lados, origem }: { nova: NovaConciliacao; lados: LadosConferidos; origem: OrigemRequisicao },
  ): Promise<void> {
    const { id, organizacaoId, contaId, linhaIds, movimentacaoIds, criadaPor: usuarioId } = nova;
    await this.deps.auditor.registrar(tx, {
      organizacaoId,
      usuarioId,
      acao: 'conciliacao.conciliar',
      entidadeTipo: 'conciliacao',
      entidadeId: id,
      depois: {
        contaId,
        linhaIds,
        movimentacaoIds,
        total: lados.extrato.total.paraDecimal(),
        extrato: retratoDoLado(lados.extrato),
        livro: retratoDoLado(lados.livro),
      },
      origem,
    });
  }
}
