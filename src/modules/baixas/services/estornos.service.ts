import type { TipoDeMovimentacao } from '../../../domain/baixas/movimentacao.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Logger } from '../../../infra/logger.js';
import { ErroNaoEncontrado } from '../../../shared/errors/index.js';
import { exigirJustificativa } from '../../../shared/validators/justificativa.js';
import type { LivroDaBaixaService } from '../../movimentacoes/services/livro-da-baixa.service.js';
import {
  REPETIDOS_DO_ESTORNO,
  traduzindoRecusasDoLivro,
} from '../../movimentacoes/services/recusas-do-livro.js';
import type { EstornoDto } from '../mappers/estorno.mapper.js';
import type { EstornoIniciado, EstornoPorTipo, PedidoDeEstorno } from './estorno-por-tipo.js';
import type { LeitorDoFuso } from './leitor-do-fuso.js';

export interface DependenciasDosEstornos {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly livro: Pick<LivroDaBaixaService, 'buscarPorId'>;
  /** Todo tipo tem o seu: tipo novo no livro não compila sem roteiro. */
  readonly roteiros: Readonly<Record<TipoDeMovimentacao, EstornoPorTipo>>;
  readonly fuso: LeitorDoFuso;
  readonly logger: Pick<Logger, 'warn'>;
  readonly agora: () => Date;
}

/** Cinquenta títulos não cabem nos 5 s do padrão, como na baixa de várias parcelas (D82 d). */
const DURACAO_MAXIMA_MS = 15_000;

/**
 * O estorno de uma movimentação do livro (S6.7, S6.8; RN-04). Aqui fica o que não depende do tipo:
 * justificativa, uma transação `comTenant`, a tradução das recusas do banco, o "hoje" e a original, lida sem
 * trava (404). O tipo dela escolhe o roteiro, que trava, confere, grava e responde.
 */
export class EstornosService {
  constructor(private readonly deps: DependenciasDosEstornos) {}

  async estornar(pedido: PedidoDeEstorno): Promise<EstornoDto> {
    const { ator, movimentacaoId, entrada } = pedido;
    const { banco, logger } = this.deps;
    const justificativa = exigirJustificativa(entrada.justificativa);
    const traducao = { logger, repetidos: REPETIDOS_DO_ESTORNO, alvo: { movimentacaoId } };
    return traduzindoRecusasDoLivro(traducao, async () =>
      banco.comTenant(ator.noBanco(), async (tx) => this.naTransacao(tx, pedido, justificativa), {
        timeoutMs: DURACAO_MAXIMA_MS,
      }),
    );
  }

  private async naTransacao(tx: Tx, pedido: PedidoDeEstorno, justificativa: string): Promise<EstornoDto> {
    const iniciado = await this.iniciar(tx, pedido, justificativa);
    return this.deps.roteiros[iniciado.original.tipo].estornar(tx, iniciado);
  }

  private async iniciar(tx: Tx, pedido: PedidoDeEstorno, justificativa: string): Promise<EstornoIniciado> {
    const { fuso, agora, livro } = this.deps;
    const { organizacaoId } = pedido.ator;
    const hoje = DataDeNegocio.hoje(agora(), await fuso.ler(tx, organizacaoId));
    const original = await livro.buscarPorId(tx, { organizacaoId, id: pedido.movimentacaoId });
    if (original === null) throw new ErroNaoEncontrado('Movimentação');
    return { pedido, justificativa, original, hoje };
  }
}
