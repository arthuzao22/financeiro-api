import {
  type AcaoDaMovimentacaoNoPainel,
  acoesDaMovimentacao,
} from '../../../domain/baixas/acoes-da-movimentacao.js';
import type {
  OrigemDaMovimentacao,
  Sentido,
  TipoDeMovimentacao,
} from '../../../domain/baixas/movimentacao.js';
import type { AtorDaTransicao } from '../../../domain/estados/tipos.js';
import type {
  MovimentacaoNaLista,
  Nomeado,
  TituloDaMovimentacao,
} from '../repositories/listagem-de-movimentacoes.repository.js';

/** Uma linha do livro no painel (`GET /movimentacoes`, D85). */
export interface MovimentacaoDto {
  readonly id: string;
  readonly conta: Nomeado;
  readonly dataEfetiva: string;
  readonly lancadaEm: string;
  readonly tipo: TipoDeMovimentacao;
  readonly sentido: Sentido;
  readonly valor: string;
  readonly descricao: string;
  readonly origem: OrigemDaMovimentacao;
  readonly estornada: boolean;
  readonly estornoId: string | null;
  readonly estornoDeId: string | null;
  readonly parId: string | null;
  readonly outraConta: Nomeado | null;
  readonly pessoa: Nomeado | null;
  readonly titulos: readonly TituloDaMovimentacao[];
  readonly categoria: Nomeado | null;
  readonly conciliacaoId: string | null;
  readonly acoesPermitidas: readonly AcaoDaMovimentacaoNoPainel[];
}

/** A conciliação ativa de cada movimentação conciliada, pelo id desta. */
export type ConciliacaoPorMovimentacao = ReadonlyMap<string, string>;

/** A própria ou a outra perna: o estorno da transferência desfaz as duas (D84 b). */
const conciliadaEm = (
  { id, outraPernaId }: MovimentacaoNaLista,
  conciliacoes: ConciliacaoPorMovimentacao,
): boolean => conciliacoes.has(id) || (outraPernaId !== null && conciliacoes.has(outraPernaId));

/** Campo a campo; o ator decide as ações. `conciliacoes` cobre a linha e a outra perna dela. */
export class MovimentacaoMapper {
  paraDto(
    linha: MovimentacaoNaLista,
    conciliacoes: ConciliacaoPorMovimentacao,
    ator: AtorDaTransicao,
  ): MovimentacaoDto {
    const estornada = linha.estornoId !== null;
    const conciliada = conciliadaEm(linha, conciliacoes);
    return {
      id: linha.id,
      conta: linha.conta,
      dataEfetiva: linha.dataEfetiva.paraTexto(),
      lancadaEm: linha.lancadaEm.toISOString(),
      tipo: linha.tipo,
      sentido: linha.sentido,
      valor: linha.valor.paraDecimal(),
      descricao: linha.descricao,
      origem: linha.origem,
      estornada,
      estornoId: linha.estornoId,
      estornoDeId: linha.estornoDeId,
      parId: linha.parId,
      outraConta: linha.outraConta,
      pessoa: linha.pessoa,
      titulos: linha.titulos,
      categoria: linha.categoria,
      conciliacaoId: conciliacoes.get(linha.id) ?? null,
      acoesPermitidas: acoesDaMovimentacao({ tipo: linha.tipo, estornada, conciliada }, ator),
    };
  }
}
