import type { DadosDaAvulsa } from '../../../domain/baixas/avulsa.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Tx } from '../../../infra/db/banco.js';
import { chaveDerivada } from '../../../infra/idempotencia/chave-derivada.js';
import { exigirJustificativa } from '../../../shared/validators/justificativa.js';
import type {
  LivroDasAvulsasService,
  MovimentacaoGravada,
} from '../../movimentacoes/services/livro-das-avulsas.service.js';
import type { AvulsaDto, AvulsaMapper } from '../mappers/avulsa.mapper.js';
import type { EntradaLancarAvulsa } from '../validators/lancar-avulsa.validator.js';
import type { AcessoBancario } from './acesso-bancario.js';
import type { LancamentoDeAvulsaService, PedidoDeLancamento } from './lancamento-de-avulsa.service.js';
import { exigirMesmaAvulsa } from './lancamento-repetido.js';
import type { PedidoNoLivro } from './pedido-no-livro.js';
import type { TransacaoNoLivro } from './transacao-no-livro.js';

export type PedidoDeAvulsa = PedidoNoLivro<EntradaLancarAvulsa>;

export interface DependenciasDasAvulsas {
  readonly transacao: Pick<TransacaoNoLivro, 'executar'>;
  readonly livro: Pick<LivroDasAvulsasService, 'buscarPorChave' | 'classificacoesDe' | 'conferirFechamento'>;
  readonly lancamento: Pick<LancamentoDeAvulsaService, 'conferir' | 'gravar'>;
  readonly acesso: Pick<AcessoBancario, 'reler'>;
  readonly mapper: AvulsaMapper;
}

/** O `operationId` da rota: entra na chave do livro, então mudar faz uma repetição lançar de novo. */
const OPERACAO = 'movimentacoes.criar';
const PERNA = 'lancamento';

function dadosDe(entrada: EntradaLancarAvulsa): DadosDaAvulsa {
  const { contaId, valor, dataEfetiva: data } = entrada;
  const comum = { contaId, valor, data };
  if (entrada.tipo !== 'ajuste_saldo') return { ...comum, tipo: entrada.tipo };
  return { ...comum, tipo: entrada.tipo, sentido: entrada.sentido };
}

/**
 * Tarifa, rendimento e ajuste de saldo (S6.8d; D84 c a j). Justificativa do ajuste → chave do livro →
 * `LancamentoDeAvulsaService`, com todas as travas → conferências antecipadas. Nunca trava título.
 */
export class AvulsasService {
  constructor(private readonly deps: DependenciasDasAvulsas) {}

  async lancar(pedido: PedidoDeAvulsa): Promise<AvulsaDto> {
    const { ator, entrada, chave, origem } = pedido;
    const { transacao, livro } = this.deps;
    const { usuarioId, organizacaoId } = ator.noBanco();
    const justificativa = entrada.tipo === 'ajuste_saldo' ? exigirJustificativa(entrada.justificativa) : null;
    const chaveIdempotencia = chaveDerivada({ usuarioId, operacao: OPERACAO, chave, perna: PERNA });
    const { descricao, categoriaId, centroDeCustoId } = entrada;
    const detalhes = { descricao, categoriaId, centroDeCustoId };
    const daRota = { ator, origem, extratoLinhaId: null, exigeTambem: [] };
    const nova = { ...daRota, dados: dadosDe(entrada), detalhes, justificativa, chaveIdempotencia };
    return transacao.executar({ ator, contaIds: [entrada.contaId] }, async (tx, hoje) => {
      const gravada = await livro.buscarPorChave(tx, { organizacaoId, chaveIdempotencia });
      return gravada === null ? this.gravar(tx, nova, hoje) : this.repetir(tx, pedido, gravada);
    });
  }

  /** O que a chave já gravou, sem gravar nem auditar. */
  private async repetir(
    tx: Tx,
    { ator, entrada }: PedidoDeAvulsa,
    gravada: MovimentacaoGravada,
  ): Promise<AvulsaDto> {
    await this.deps.acesso.reler(tx, ator);
    const { organizacaoId } = ator;
    const daGravada = { organizacaoId, movimentacaoId: gravada.id };
    exigirMesmaAvulsa(gravada, await this.deps.livro.classificacoesDe(tx, daGravada), entrada);
    return this.deps.mapper.paraDto(gravada.id, { ...entrada, sentido: gravada.sentido }, ator);
  }

  private async gravar(tx: Tx, nova: PedidoDeLancamento, hoje: DataDeNegocio): Promise<AvulsaDto> {
    const { lancamento, livro } = this.deps;
    const avulsa = await lancamento.conferir(tx, nova, hoje);
    const lancada = await lancamento.gravar(tx, nova, avulsa);
    await livro.conferirFechamento(tx);
    return lancada;
  }
}
