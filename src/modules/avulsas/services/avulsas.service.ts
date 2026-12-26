import { Avulsa, type DadosDaAvulsa } from '../../../domain/baixas/avulsa.js';
import type { Sentido } from '../../../domain/baixas/movimentacao.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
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
import type { ConferenciaDaAvulsa } from './conferencia-da-avulsa.js';
import { exigirMesmaAvulsa } from './lancamento-repetido.js';
import type { PedidoNoLivro } from './pedido-no-livro.js';
import { retratoDaAvulsa } from './retratos-do-lancamento.js';
import type { TransacaoNoLivro } from './transacao-no-livro.js';

export type PedidoDeAvulsa = PedidoNoLivro<EntradaLancarAvulsa>;

export interface DependenciasDasAvulsas {
  readonly transacao: Pick<TransacaoNoLivro, 'executar'>;
  readonly livro: Pick<
    LivroDasAvulsasService,
    'buscarPorChave' | 'classificacoesDe' | 'lancar' | 'conferirFechamento'
  >;
  readonly conferencia: Pick<ConferenciaDaAvulsa, 'conferir'>;
  readonly acesso: Pick<AcessoBancario, 'reler'>;
  readonly auditor: Pick<Auditor, 'registrar'>;
  readonly mapper: AvulsaMapper;
}

/** O que o pedido novo leva além da entrada. */
interface Preparo {
  readonly hoje: DataDeNegocio;
  readonly chaveIdempotencia: string;
  /** Só no ajuste (RN-17). */
  readonly justificativa: string | null;
}

interface Lancada {
  readonly id: string;
  readonly sentido: Sentido;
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
 * domínio (data e sentido) → `ConferenciaDaAvulsa`, com todas as travas → movimentação e classificação →
 * uma auditoria → conferências antecipadas. Nunca trava título.
 */
export class AvulsasService {
  constructor(private readonly deps: DependenciasDasAvulsas) {}

  async lancar(pedido: PedidoDeAvulsa): Promise<AvulsaDto> {
    const { ator, entrada, chave } = pedido;
    const { transacao, livro, mapper } = this.deps;
    const { usuarioId, organizacaoId } = ator.noBanco();
    const justificativa = entrada.tipo === 'ajuste_saldo' ? exigirJustificativa(entrada.justificativa) : null;
    const chaveIdempotencia = chaveDerivada({ usuarioId, operacao: OPERACAO, chave, perna: PERNA });
    return transacao.executar({ ator, contaIds: [entrada.contaId] }, async (tx, hoje) => {
      const gravada = await livro.buscarPorChave(tx, { organizacaoId, chaveIdempotencia });
      const lancada =
        gravada === null
          ? await this.gravar(tx, pedido, { hoje, chaveIdempotencia, justificativa })
          : await this.repetir(tx, pedido, gravada);
      return mapper.paraDto(lancada, entrada, ator);
    });
  }

  /** O que a chave já gravou, sem gravar nem auditar. */
  private async repetir(
    tx: Tx,
    { ator, entrada }: PedidoDeAvulsa,
    gravada: MovimentacaoGravada,
  ): Promise<Lancada> {
    await this.deps.acesso.reler(tx, ator);
    const { organizacaoId } = ator;
    const daGravada = { organizacaoId, movimentacaoId: gravada.id };
    exigirMesmaAvulsa(gravada, await this.deps.livro.classificacoesDe(tx, daGravada), entrada);
    return gravada;
  }

  private async gravar(tx: Tx, pedido: PedidoDeAvulsa, preparo: Preparo): Promise<Lancada> {
    const { conferencia, livro } = this.deps;
    const { hoje, chaveIdempotencia, justificativa } = preparo;
    const avulsa = Avulsa.lancar(dadosDe(pedido.entrada), hoje);
    await conferencia.conferir(tx, pedido, avulsa);
    const { organizacaoId, usuarioId: criadoPor } = pedido.ator.noBanco();
    const { descricao, categoriaId, centroDeCustoId } = pedido.entrada;
    const { movimentacao, acao } = avulsa;
    const comum = { organizacaoId, criadoPor, chaveIdempotencia, movimentacao };
    const id = await livro.lancar(tx, { ...comum, descricao, categoriaId, centroDeCustoId });
    await this.deps.auditor.registrar(tx, {
      organizacaoId,
      usuarioId: criadoPor,
      acao,
      entidadeTipo: 'movimentacao',
      entidadeId: id,
      depois: retratoDaAvulsa(movimentacao, pedido.entrada, justificativa),
      origem: pedido.origem,
    });
    await livro.conferirFechamento(tx);
    return { id, sentido: movimentacao.sentido };
  }
}
