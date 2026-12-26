import { Transferencia } from '../../../domain/baixas/transferencia.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import { chaveDerivada } from '../../../infra/idempotencia/chave-derivada.js';
import type { AvisosDaContaService } from '../../contas-financeiras/services/avisos-da-conta.service.js';
import type { ContasParaLancamentoService } from '../../contas-financeiras/services/contas-para-lancamento.service.js';
import type {
  LivroDasAvulsasService,
  MovimentacaoGravada,
  TransferenciaLancada,
} from '../../movimentacoes/services/livro-das-avulsas.service.js';
import type { TransferenciaDto, TransferenciaMapper } from '../mappers/transferencia.mapper.js';
import type { EntradaTransferir } from '../validators/transferir.validator.js';
import type { AcessoBancario } from './acesso-bancario.js';
import { exigirMesmaTransferencia } from './lancamento-repetido.js';
import type { PedidoNoLivro } from './pedido-no-livro.js';
import { retratoDaTransferencia } from './retratos-do-lancamento.js';
import type { TransacaoNoLivro } from './transacao-no-livro.js';

export type PedidoDeTransferencia = PedidoNoLivro<EntradaTransferir>;

export interface DependenciasDasTransferencias {
  readonly transacao: Pick<TransacaoNoLivro, 'executar'>;
  readonly livro: Pick<
    LivroDasAvulsasService,
    'buscarPorChave' | 'buscarPar' | 'recebeuTransferencia' | 'lancarTransferencia' | 'conferirFechamento'
  >;
  readonly contas: Pick<ContasParaLancamentoService, 'travarVarias'>;
  readonly acesso: Pick<AcessoBancario, 'reler'>;
  readonly avisos: Pick<AvisosDaContaService, 'primeiraTransferencia'>;
  readonly auditor: Pick<Auditor, 'registrar'>;
  readonly mapper: TransferenciaMapper;
}

/** O `operationId` da rota: entra na chave do livro, então mudar faz uma repetição transferir de novo. */
const OPERACAO = 'transferencias.criar';

function chavesDe({ ator, chave }: PedidoDeTransferencia): { saida: string; entrada: string } {
  const { usuarioId } = ator.noBanco();
  const daPerna = (perna: string): string => chaveDerivada({ usuarioId, operacao: OPERACAO, chave, perna });
  return { saida: daPerna('saida'), entrada: daPerna('entrada') };
}

/**
 * Transferência entre contas da empresa (S6.8c; D84 b, j). Chave do livro → domínio (data e contas
 * diferentes) → as duas contas travadas num comando só, por id → módulo e próprio vínculo relidos (403), a
 * última trava → o aviso, se é a primeira que o destino recebe (D88) → as duas pernas → uma auditoria →
 * conferências antecipadas. O saldo pode ficar negativo.
 */
export class TransferenciasService {
  constructor(private readonly deps: DependenciasDasTransferencias) {}

  async criar(pedido: PedidoDeTransferencia): Promise<TransferenciaDto> {
    const { ator, entrada } = pedido;
    const { organizacaoId } = ator;
    const { transacao, livro } = this.deps;
    const contaIds = [entrada.contaOrigemId, entrada.contaDestinoId];
    return transacao.executar({ ator, contaIds }, async (tx, hoje) => {
      const chave = { organizacaoId, chaveIdempotencia: chavesDe(pedido).saida };
      const gravada = await livro.buscarPorChave(tx, chave);
      const lancada =
        gravada === null ? await this.gravar(tx, pedido, hoje) : await this.repetir(tx, pedido, gravada);
      return this.deps.mapper.paraDto(lancada, entrada, ator);
    });
  }

  /** O que a chave já gravou, sem gravar nem auditar. */
  private async repetir(
    tx: Tx,
    { ator, entrada }: PedidoDeTransferencia,
    { parId }: MovimentacaoGravada,
  ): Promise<TransferenciaLancada> {
    await this.deps.acesso.reler(tx, ator);
    if (parId === null) throw new Error('Transferência sem par no livro.');
    const par = await this.deps.livro.buscarPar(tx, { organizacaoId: ator.organizacaoId, parId });
    exigirMesmaTransferencia(par, entrada);
    const [saida, daEntrada] = par;
    return { parId, saidaId: saida.id, entradaId: daEntrada.id };
  }

  private async gravar(
    tx: Tx,
    pedido: PedidoDeTransferencia,
    hoje: DataDeNegocio,
  ): Promise<TransferenciaLancada> {
    const { ator, entrada } = pedido;
    const { organizacaoId } = ator;
    const { contas, acesso, livro } = this.deps;
    const { contaOrigemId, contaDestinoId, valor, dataEfetiva: data, descricao } = entrada;
    const transferencia = Transferencia.entre({ contaOrigemId, contaDestinoId, valor, data }, hoje);
    await contas.travarVarias(tx, { organizacaoId, contaIds: [contaOrigemId, contaDestinoId], data });
    await acesso.reler(tx, ator);
    await this.avisarSeForAPrimeira(tx, pedido);
    const { usuarioId: criadoPor } = ator.noBanco();
    const comum = { organizacaoId, descricao, criadoPor, chaves: chavesDe(pedido) };
    const lancada = await livro.lancarTransferencia(tx, { ...comum, transferencia });
    await this.auditar(tx, pedido, lancada);
    await livro.conferirFechamento(tx);
    return lancada;
  }

  /** Antes de lançar e com a conta travada: a transferência simultânea espera e já vê esta. */
  private async avisarSeForAPrimeira(tx: Tx, { ator, entrada }: PedidoDeTransferencia): Promise<void> {
    const { livro, avisos } = this.deps;
    const contaId = entrada.contaDestinoId;
    if (await livro.recebeuTransferencia(tx, { organizacaoId: ator.organizacaoId, contaId })) return;
    await avisos.primeiraTransferencia(tx, { ator, contaId });
  }

  /** Um registro só, na perna de saída, como no estorno (D84 j). */
  private async auditar(
    tx: Tx,
    { ator, entrada, origem }: PedidoDeTransferencia,
    lancada: TransferenciaLancada,
  ): Promise<void> {
    await this.deps.auditor.registrar(tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: 'movimentacao.transferir',
      entidadeTipo: 'movimentacao',
      entidadeId: lancada.saidaId,
      depois: retratoDaTransferencia(lancada, entrada),
      origem,
    });
  }
}
