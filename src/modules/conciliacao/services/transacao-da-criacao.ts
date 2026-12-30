import type { Ator } from '../../../domain/permissoes/ator.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Logger } from '../../../infra/logger.js';
import {
  REPETIDOS_DAS_AVULSAS,
  traduzindoRecusasDoLivro,
} from '../../movimentacoes/services/recusas-do-livro.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { traduzindoRecusasDaConciliacao } from './recusas-da-conciliacao.js';

export interface DependenciasDaTransacaoDaCriacao {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly fuso: Pick<FusoDaEmpresaRepository, 'ler'>;
  readonly logger: Pick<Logger, 'warn'>;
  /** Relógio do servidor (trocável nos testes). */
  readonly agora: () => Date;
}

export interface QuemCria {
  readonly ator: Ator;
  /** Para o log da recusa do banco. */
  readonly linhaId: string;
}

type Gravacao<T> = (tx: Tx, hoje: DataDeNegocio) => Promise<T>;

/** Folga para esperar quem está com a conta, como ao conciliar. */
const DURACAO_MAXIMA_MS = 15_000;

/** Uma transação `comTenant` para o lançamento e a conciliação, com as recusas do banco dos dois traduzidas. */
export class TransacaoDaCriacao {
  constructor(private readonly deps: DependenciasDaTransacaoDaCriacao) {}

  async executar<T>({ ator, linhaId }: QuemCria, gravar: Gravacao<T>): Promise<T> {
    const alvo = { extratoLinhaId: linhaId };
    const traducao = { logger: this.deps.logger, repetidos: REPETIDOS_DAS_AVULSAS, alvo };
    return traduzindoRecusasDaConciliacao(async () =>
      traduzindoRecusasDoLivro(traducao, async () => this.noTenant(ator, gravar)),
    );
  }

  private async noTenant<T>(ator: Ator, gravar: Gravacao<T>): Promise<T> {
    const { banco, fuso, agora } = this.deps;
    return banco.comTenant(
      ator.noBanco(),
      async (tx) => gravar(tx, DataDeNegocio.hoje(agora(), await fuso.ler(tx, ator.organizacaoId))),
      { timeoutMs: DURACAO_MAXIMA_MS },
    );
  }
}
