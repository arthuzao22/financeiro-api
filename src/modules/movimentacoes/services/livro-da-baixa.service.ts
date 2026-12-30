import type { Movimentacao } from '../../../domain/baixas/movimentacao.js';
import type { TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type {
  AlocacaoNaParcela,
  AlocacoesRepository,
  BaixasPorParcela,
  ParcelasNoLivro,
} from '../repositories/alocacoes.repository.js';
import type {
  ClassificacaoDoEncargo,
  ClassificacoesRepository,
} from '../repositories/classificacoes.repository.js';
import type { FechamentoDaBaixaRepository } from '../repositories/fechamento-da-baixa.repository.js';
import type {
  ChaveNoLivro,
  IdNoLivro,
  MovimentacaoGravada,
  MovimentacoesRepository,
  ParGravado,
  ParNoLivro,
} from '../repositories/movimentacoes.repository.js';

export type { ClassificacaoDoEncargo, MovimentacaoGravada };

export interface DependenciasDoLivroDaBaixa {
  readonly movimentacoes: MovimentacoesRepository;
  readonly alocacoes: AlocacoesRepository;
  readonly classificacoes: ClassificacoesRepository;
  readonly fechamento: FechamentoDaBaixaRepository;
}

/** A baixa de uma ou mais parcelas, já conferida e com a conta e as categorias travadas. */
export interface LancamentoDaBaixa extends ChaveNoLivro {
  readonly tipo: TipoDoTitulo;
  /** A dos títulos, travados: fica na movimentação mesmo que eles mudem de pessoa depois (D87). */
  readonly pessoaId: string;
  readonly contaId: string;
  /** Quanto anda na conta: a soma do que cada alocação pagou. */
  readonly valor: Dinheiro;
  readonly dataEfetiva: DataDeNegocio;
  readonly alocacoes: readonly AlocacaoNaParcela[];
  /** Já somadas por componente: duas do mesmo violam `movimentacao_classificacoes_destino_uk`. */
  readonly classificacoes: readonly ClassificacaoDoEncargo[];
  readonly descricao: string;
  readonly criadoPor: string;
}

/** O estorno já conferido (`Estorno.de`), com a conta travada. */
export interface LancamentoDoEstorno extends ChaveNoLivro, Omit<Movimentacao, 'tipo'> {
  readonly estornoDeId: string;
  /** A da original; `null` se ela não é baixa. */
  readonly pessoaId: string | null;
  /** Só no estorno de transferência: novo, e o mesmo nas duas pernas. */
  readonly parId?: string | null;
  readonly descricao: string;
  readonly criadoPor: string;
}

/** Como a baixa de cada tipo de título aparece no livro. */
const NO_LIVRO = {
  pagar: { tipo: 'pagamento', sentido: 'saida' },
  receber: { tipo: 'recebimento', sentido: 'entrada' },
} as const;

/**
 * O livro como o módulo `baixas` o usa (baixar e estornar qualquer movimentação), sempre na transação de quem
 * chama.
 */
export class LivroDaBaixaService {
  constructor(private readonly deps: DependenciasDoLivroDaBaixa) {}

  /** A movimentação já gravada com a chave, ou `null`: quem chama compara com o pedido. */
  async buscarPorChave(tx: Tx, chave: ChaveNoLivro): Promise<MovimentacaoGravada | null> {
    return this.deps.movimentacoes.buscarPorChave(tx, chave);
  }

  /** Com o estorno dela, se houver; `null` se não é da empresa. Só leitura, sem trava. */
  async buscarPorId(tx: Tx, chave: IdNoLivro): Promise<MovimentacaoGravada | null> {
    return this.deps.movimentacoes.buscarPorId(tx, chave);
  }

  /** As duas pernas da transferência ou do estorno dela, a saída primeiro. Só leitura, sem trava. */
  async buscarPar(tx: Tx, par: ParNoLivro): Promise<ParGravado> {
    return this.deps.movimentacoes.buscarPar(tx, par);
  }

  /** As baixas não estornadas de cada parcela, a base do limite de encargos (D69 e, D75 a). */
  async baixasPorParcela(tx: Tx, parcelas: ParcelasNoLivro): Promise<BaixasPorParcela> {
    return this.deps.alocacoes.naoEstornadasPorParcela(tx, parcelas);
  }

  /** Movimentação (o gatilho soma no saldo da conta) → alocações → classificações. Devolve o id no livro. */
  async lancar(tx: Tx, lancamento: LancamentoDaBaixa): Promise<string> {
    const { tipo, alocacoes, classificacoes, ...movimentacao } = lancamento;
    const { organizacaoId } = movimentacao;
    const id = novoUuidV7();
    await this.deps.movimentacoes.inserir(tx, { ...movimentacao, ...NO_LIVRO[tipo], id, origem: 'manual' });
    await this.deps.alocacoes.inserirLote(tx, { organizacaoId, movimentacaoId: id, alocacoes });
    await this.deps.classificacoes.inserirLote(tx, { organizacaoId, movimentacaoId: id, classificacoes });
    return id;
  }

  /** Só a linha do livro (o gatilho soma no saldo); títulos e parcelas, depois. Devolve o id do estorno. */
  async lancarEstorno(tx: Tx, lancamento: LancamentoDoEstorno): Promise<string> {
    const id = novoUuidV7();
    const estorno = { ...lancamento, tipo: 'estorno', origem: 'manual', id } as const;
    await this.deps.movimentacoes.inserirEstorno(tx, estorno);
    return id;
  }

  /** Antecipa as conferências do COMMIT: o último comando da transação. */
  async conferirFechamento(tx: Tx): Promise<void> {
    await this.deps.fechamento.conferir(tx);
  }
}
