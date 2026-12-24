import type { Alocacao, Baixa } from '../../../domain/baixas/baixa.js';
import type { BaixaDaParcela } from '../../../domain/baixas/tolerancia-de-baixa.js';
import type { TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { AlocacoesRepository, ParcelaNoLivro } from '../repositories/alocacoes.repository.js';
import type {
  ClassificacaoDoEncargo,
  ClassificacoesRepository,
} from '../repositories/classificacoes.repository.js';
import type { FechamentoDaBaixaRepository } from '../repositories/fechamento-da-baixa.repository.js';
import type {
  ChaveNoLivro,
  MovimentacaoGravada,
  MovimentacoesRepository,
} from '../repositories/movimentacoes.repository.js';

export type { ClassificacaoDoEncargo, MovimentacaoGravada };

export interface DependenciasDoLivroDaBaixa {
  readonly movimentacoes: MovimentacoesRepository;
  readonly alocacoes: AlocacoesRepository;
  readonly classificacoes: ClassificacoesRepository;
  readonly fechamento: FechamentoDaBaixaRepository;
}

/** A baixa de uma parcela, já conferida e com a conta e as categorias travadas. */
export interface LancamentoDaBaixa extends ParcelaNoLivro, ChaveNoLivro {
  readonly tipo: TipoDoTitulo;
  readonly contaId: string;
  readonly baixa: Pick<Baixa, 'valorPago' | 'data'> & { readonly alocacao: Alocacao };
  readonly classificacoes: readonly ClassificacaoDoEncargo[];
  readonly descricao: string;
  readonly criadoPor: string;
}

/** Como a baixa de cada tipo de título aparece no livro. */
const NO_LIVRO = {
  pagar: { tipo: 'pagamento', sentido: 'saida' },
  receber: { tipo: 'recebimento', sentido: 'entrada' },
} as const;

/** O livro como o módulo `baixas` o usa, sempre na transação de quem chama. */
export class LivroDaBaixaService {
  constructor(private readonly deps: DependenciasDoLivroDaBaixa) {}

  /** A movimentação já gravada com a chave, ou `null`: quem chama compara com o pedido. */
  async buscarPorChave(tx: Tx, chave: ChaveNoLivro): Promise<MovimentacaoGravada | null> {
    return this.deps.movimentacoes.buscarPorChave(tx, chave);
  }

  /** As baixas não estornadas da parcela, a base da tolerância (D69 e). */
  async baixasDaParcela(tx: Tx, parcela: ParcelaNoLivro): Promise<BaixaDaParcela[]> {
    return this.deps.alocacoes.naoEstornadasDaParcela(tx, parcela);
  }

  /** Movimentação (o gatilho soma no saldo da conta) → alocação → classificações. Devolve o id no livro. */
  async lancar(tx: Tx, lancamento: LancamentoDaBaixa): Promise<string> {
    const { organizacaoId, parcelaId, contaId, tipo, baixa, classificacoes } = lancamento;
    const { descricao, chaveIdempotencia, criadoPor } = lancamento;
    const id = novoUuidV7();
    await this.deps.movimentacoes.inserir(tx, {
      id,
      organizacaoId,
      contaId,
      ...NO_LIVRO[tipo],
      valor: baixa.valorPago,
      dataEfetiva: baixa.data,
      descricao,
      chaveIdempotencia,
      criadoPor,
    });
    const alocacao = { id: novoUuidV7(), organizacaoId, movimentacaoId: id, parcelaId };
    await this.deps.alocacoes.inserir(tx, { ...alocacao, alocacao: baixa.alocacao });
    await this.deps.classificacoes.inserirLote(tx, { organizacaoId, movimentacaoId: id, classificacoes });
    return id;
  }

  /** Antecipa as conferências do COMMIT: o último comando da transação. */
  async conferirFechamento(tx: Tx): Promise<void> {
    await this.deps.fechamento.conferir(tx);
  }
}
