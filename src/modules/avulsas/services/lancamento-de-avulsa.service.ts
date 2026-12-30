import { Avulsa, type DadosDaAvulsa } from '../../../domain/baixas/avulsa.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { LivroDasAvulsasService } from '../../movimentacoes/services/livro-das-avulsas.service.js';
import type { AvulsaDto, AvulsaMapper, DetalhesDaAvulsa } from '../mappers/avulsa.mapper.js';
import type { ConferenciaDaAvulsa } from './conferencia-da-avulsa.js';
import { retratoDaAvulsa } from './retratos-do-lancamento.js';

export type { AvulsaDto };

export interface PedidoDeLancamento {
  readonly ator: Ator;
  readonly dados: DadosDaAvulsa;
  readonly detalhes: DetalhesDaAvulsa;
  /** Já exigida por quem chama; só no ajuste (RN-17). */
  readonly justificativa: string | null;
  /** Já derivada (`chaveDerivada`). */
  readonly chaveIdempotencia: string;
  readonly origem: OrigemRequisicao;
  /** A linha do extrato de que nasce, já conferida; `null` no lançamento manual. Nunca vem do corpo. */
  readonly extratoLinhaId: string | null;
  /** O que a rota exige além de `bancario.movimentar`, relido com as travas. */
  readonly exigeTambem: readonly PermissaoDaEmpresa[];
}

export interface DependenciasDoLancamentoDeAvulsa {
  readonly livro: Pick<LivroDasAvulsasService, 'lancar'>;
  readonly conferencia: Pick<ConferenciaDaAvulsa, 'conferir'>;
  readonly auditor: Pick<Auditor, 'registrar'>;
  readonly mapper: AvulsaMapper;
}

/**
 * Uma avulsa nova, na transação de quem chama: `conferir` e depois `gravar`. Quem chama antecipa as
 * conferências do COMMIT no fim da transação.
 */
export class LancamentoDeAvulsaService {
  constructor(private readonly deps: DependenciasDoLancamentoDeAvulsa) {}

  /** Domínio (data e sentido) e todas as travas e recusas de `ConferenciaDaAvulsa`. Não grava. */
  async conferir(tx: Tx, pedido: PedidoDeLancamento, hoje: DataDeNegocio): Promise<Avulsa> {
    const origem = pedido.extratoLinhaId === null ? 'manual' : 'conciliacao';
    const avulsa = Avulsa.lancar(pedido.dados, hoje, origem);
    await this.deps.conferencia.conferir(tx, pedido, avulsa);
    return avulsa;
  }

  /** Movimentação e classificação → uma auditoria. `avulsa` é a que `conferir` devolveu, nesta transação. */
  async gravar(tx: Tx, pedido: PedidoDeLancamento, avulsa: Avulsa): Promise<AvulsaDto> {
    const { ator, detalhes, chaveIdempotencia } = pedido;
    const { movimentacao, acao, origem } = avulsa;
    const { livro, auditor, mapper } = this.deps;
    const { organizacaoId, usuarioId: criadoPor } = ator.noBanco();
    const comum = { organizacaoId, criadoPor, chaveIdempotencia };
    const id = await livro.lancar(tx, { ...comum, ...detalhes, movimentacao, origem });
    await auditor.registrar(tx, {
      organizacaoId,
      usuarioId: criadoPor,
      acao,
      entidadeTipo: 'movimentacao',
      entidadeId: id,
      depois: retratoDaAvulsa(movimentacao, detalhes, pedido),
      origem: pedido.origem,
    });
    return mapper.paraDto(id, { ...movimentacao, ...detalhes }, ator);
  }
}
