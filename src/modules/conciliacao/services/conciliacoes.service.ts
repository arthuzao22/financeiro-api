import type { Banco } from '../../../infra/db/banco.js';
import type { ConciliacaoDto } from '../mappers/conciliacao.mapper.js';
import type { ConciliacoesRepository } from '../repositories/conciliacoes.repository.js';
import type { LigacaoDaConciliacao, PedidoDeConciliacao } from './ligacao-da-conciliacao.js';
import { traduzindoRecusasDaConciliacao } from './recusas-da-conciliacao.js';

export interface DependenciasDasConciliacoes {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly ligacao: Pick<LigacaoDaConciliacao, 'ligar'>;
  readonly conciliacoes: Pick<ConciliacoesRepository, 'conferir'>;
}

/** Folga para 500 itens por lado num banco ocupado, ou para esperar quem está com a conta. */
const DURACAO_MAXIMA_MS = 15_000;

/**
 * Liga linhas do extrato a movimentações do livro (S7.7a; RN-19, RN-20). Só liga: saldo, livro, parcela, título,
 * DRE e fluxo não mudam. A conta fica travada do começo ao fim, na mesma fila do estorno e do desfazer da
 * importação.
 */
export class ConciliacoesService {
  constructor(private readonly deps: DependenciasDasConciliacoes) {}

  async conciliar(pedido: PedidoDeConciliacao): Promise<ConciliacaoDto> {
    const { banco, ligacao, conciliacoes } = this.deps;
    return traduzindoRecusasDaConciliacao(async () =>
      banco.comTenant(
        pedido.ator.noBanco(),
        async (tx) => {
          const conciliada = await ligacao.ligar(tx, pedido);
          await conciliacoes.conferir(tx);
          return conciliada;
        },
        { timeoutMs: DURACAO_MAXIMA_MS },
      ),
    );
  }
}
