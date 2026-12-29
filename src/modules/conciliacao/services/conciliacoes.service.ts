import type { LadoDaConciliacao } from '../../../domain/conciliacao/lado-da-conciliacao.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { ModulosDaEmpresaService } from '../../organizacoes/services/modulos-da-empresa.service.js';
import type { ConciliacaoDto, ConciliacaoMapper } from '../mappers/conciliacao.mapper.js';
import type { ConciliacoesRepository, NovaConciliacao } from '../repositories/conciliacoes.repository.js';
import type { EntradaConciliar } from '../validators/conciliar.validator.js';
import type { ConferenciaDaConciliacao, LadosConferidos } from './conferencia-da-conciliacao.js';
import { traduzindoRecusasDaConciliacao } from './recusas-da-conciliacao.js';

export interface DependenciasDasConciliacoes {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly conferencia: ConferenciaDaConciliacao;
  readonly conciliacoes: ConciliacoesRepository;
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

/** Folga para 500 itens por lado num banco ocupado, ou para esperar quem está com a conta. */
const DURACAO_MAXIMA_MS = 15_000;

const retratoDoLado = ({ entradas, saidas }: LadoDaConciliacao): Record<string, string> => ({
  entradas: entradas.paraDecimal(),
  saidas: saidas.paraDecimal(),
});

/**
 * Liga linhas do extrato a movimentações do livro (S7.7a; RN-19, RN-20). Só liga: saldo, livro, parcela, título,
 * DRE e fluxo não mudam. A conta fica travada do começo ao fim, na mesma fila do estorno e do desfazer da
 * importação. Módulo e próprio vínculo são relidos depois dela, a última trava: quem perdeu o acesso na espera
 * recebe 403.
 */
export class ConciliacoesService {
  constructor(private readonly deps: DependenciasDasConciliacoes) {}

  async conciliar(pedido: PedidoDeConciliacao): Promise<ConciliacaoDto> {
    return traduzindoRecusasDaConciliacao(async () =>
      this.deps.banco.comTenant(pedido.ator.noBanco(), async (tx) => this.naTransacao(tx, pedido), {
        timeoutMs: DURACAO_MAXIMA_MS,
      }),
    );
  }

  private async naTransacao(tx: Tx, pedido: PedidoDeConciliacao): Promise<ConciliacaoDto> {
    const { ator, entrada } = pedido;
    const { conferencia, conciliacoes, mapper, novoId } = this.deps;
    const { organizacaoId, usuarioId: criadaPor } = ator.noBanco();
    const lados = await conferencia.conferir(tx, organizacaoId, entrada);
    await this.relerAcesso(tx, ator);
    const nova = { ...entrada, id: novoId(), organizacaoId, criadaPor };
    await conciliacoes.criar(tx, nova);
    await this.auditar(tx, { nova, lados, origem: pedido.origem });
    await conciliacoes.conferir(tx);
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
