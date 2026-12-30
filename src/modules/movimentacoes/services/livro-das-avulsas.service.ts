import type { MovimentacaoAvulsa, OrigemDaAvulsa } from '../../../domain/baixas/avulsa.js';
import type { Movimentacao } from '../../../domain/baixas/movimentacao.js';
import type { Transferencia } from '../../../domain/baixas/transferencia.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type {
  ClassificacaoGravada,
  ClassificacoesRepository,
  MovimentacaoClassificada,
} from '../repositories/classificacoes.repository.js';
import type { FechamentoDaBaixaRepository } from '../repositories/fechamento-da-baixa.repository.js';
import type {
  ChaveNoLivro,
  MovimentacaoGravada,
  MovimentacoesRepository,
  ParGravado,
  ParNoLivro,
} from '../repositories/movimentacoes.repository.js';
import type { ContaNoLivro, UsoDasContasRepository } from '../repositories/uso-das-contas.repository.js';

export type { ClassificacaoGravada, MovimentacaoGravada, ParGravado };

export interface DependenciasDoLivroDasAvulsas {
  readonly movimentacoes: MovimentacoesRepository;
  readonly classificacoes: ClassificacoesRepository;
  readonly fechamento: FechamentoDaBaixaRepository;
  readonly uso: Pick<UsoDasContasRepository, 'recebeuTransferencia'>;
}

interface LancamentoComum {
  readonly organizacaoId: string;
  readonly descricao: string;
  readonly criadoPor: string;
}

/** De `Transferencia.entre`, com as duas contas travadas. */
export interface LancamentoDaTransferencia extends LancamentoComum {
  readonly transferencia: Pick<Transferencia, 'saida' | 'entrada'>;
  /** Uma chave derivada por perna: são duas linhas no livro. */
  readonly chaves: { readonly saida: string; readonly entrada: string };
}

export interface TransferenciaLancada {
  readonly parId: string;
  readonly saidaId: string;
  readonly entradaId: string;
}

/** De `Avulsa.lancar`, com a categoria, o centro e a conta travados. */
export interface LancamentoDaAvulsa extends LancamentoComum, ChaveNoLivro {
  readonly movimentacao: MovimentacaoAvulsa;
  readonly origem: OrigemDaAvulsa;
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
}

/** O livro como o módulo `avulsas` o usa (D84), sempre na transação de quem chama. */
export class LivroDasAvulsasService {
  constructor(private readonly deps: DependenciasDoLivroDasAvulsas) {}

  /** A movimentação já gravada com a chave, ou `null`: quem chama compara com o pedido. */
  async buscarPorChave(tx: Tx, chave: ChaveNoLivro): Promise<MovimentacaoGravada | null> {
    return this.deps.movimentacoes.buscarPorChave(tx, chave);
  }

  /** As duas pernas da transferência, a saída primeiro. */
  async buscarPar(tx: Tx, par: ParNoLivro): Promise<ParGravado> {
    return this.deps.movimentacoes.buscarPar(tx, par);
  }

  /** Categoria e centro da tarifa, do rendimento ou do ajuste: uma linha só. */
  async classificacoesDe(tx: Tx, movimentacao: MovimentacaoClassificada): Promise<ClassificacaoGravada[]> {
    return this.deps.classificacoes.daMovimentacao(tx, movimentacao);
  }

  /** Se a conta já recebeu alguma transferência. Com ela travada, ninguém lança a primeira no meio. */
  async recebeuTransferencia(tx: Tx, conta: ContaNoLivro): Promise<boolean> {
    return this.deps.uso.recebeuTransferencia(tx, conta);
  }

  /** As duas pernas com o mesmo par, sem classificação: o gatilho soma no saldo de cada conta. */
  async lancarTransferencia(tx: Tx, lancamento: LancamentoDaTransferencia): Promise<TransferenciaLancada> {
    const { transferencia, chaves, ...comum } = lancamento;
    const { saida, entrada } = transferencia;
    const parId = novoUuidV7();
    const lancarPerna = async (perna: Movimentacao, chaveIdempotencia: string): Promise<string> => {
      const id = novoUuidV7();
      const nova = {
        ...perna,
        ...comum,
        id,
        parId,
        tipo: 'transferencia',
        origem: 'manual',
        chaveIdempotencia,
      } as const;
      await this.deps.movimentacoes.inserirPerna(tx, nova);
      return id;
    };
    const saidaId = await lancarPerna(saida, chaves.saida);
    return { parId, saidaId, entradaId: await lancarPerna(entrada, chaves.entrada) };
  }

  /** Movimentação (o gatilho soma no saldo da conta) → a classificação do valor inteiro. Devolve o id. */
  async lancar(tx: Tx, lancamento: LancamentoDaAvulsa): Promise<string> {
    const { movimentacao, categoriaId, centroDeCustoId, ...comum } = lancamento;
    const { organizacaoId } = comum;
    const id = novoUuidV7();
    await this.deps.movimentacoes.inserirAvulsa(tx, { ...movimentacao, ...comum, id });
    const doValor = { componente: 'valor', categoriaId, centroDeCustoId, valor: movimentacao.valor } as const;
    await this.deps.classificacoes.inserirLote(tx, {
      organizacaoId,
      movimentacaoId: id,
      classificacoes: [doValor],
    });
    return id;
  }

  /** Antecipa as conferências do COMMIT: o último comando da transação. */
  async conferirFechamento(tx: Tx): Promise<void> {
    await this.deps.fechamento.conferir(tx);
  }
}
