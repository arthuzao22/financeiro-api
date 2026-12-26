import type { Ator } from '../../../domain/permissoes/ator.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Logger } from '../../../infra/logger.js';
import {
  REPETIDOS_DAS_AVULSAS,
  traduzindoRecusasDoLivro,
} from '../../movimentacoes/services/recusas-do-livro.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';

export interface DependenciasDaTransacaoNoLivro {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly fuso: Pick<FusoDaEmpresaRepository, 'ler'>;
  readonly logger: Pick<Logger, 'warn'>;
  /** Relógio do servidor (trocável nos testes). */
  readonly agora: () => Date;
}

export interface QuemLanca {
  readonly ator: Ator;
  /** Para o log da recusa do banco. */
  readonly contaIds: readonly string[];
}

/** Uma transação `comTenant` por lançamento, com o "hoje" da empresa e as recusas do banco traduzidas. */
export class TransacaoNoLivro {
  constructor(private readonly deps: DependenciasDaTransacaoNoLivro) {}

  async executar<T>(
    { ator, contaIds }: QuemLanca,
    lancar: (tx: Tx, hoje: DataDeNegocio) => Promise<T>,
  ): Promise<T> {
    const { banco, fuso, logger, agora } = this.deps;
    const traducao = { logger, repetidos: REPETIDOS_DAS_AVULSAS, alvo: { contaIds } };
    return traduzindoRecusasDoLivro(traducao, async () =>
      banco.comTenant(ator.noBanco(), async (tx) =>
        lancar(tx, DataDeNegocio.hoje(agora(), await fuso.ler(tx, ator.organizacaoId))),
      ),
    );
  }
}
