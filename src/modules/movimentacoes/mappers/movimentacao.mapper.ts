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
  readonly acoesPermitidas: readonly AcaoDaMovimentacaoNoPainel[];
}

/** Campo a campo; o ator decide as ações. */
export class MovimentacaoMapper {
  paraDto(linha: MovimentacaoNaLista, ator: AtorDaTransicao): MovimentacaoDto {
    const estornada = linha.estornoId !== null;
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
      acoesPermitidas: acoesDaMovimentacao({ tipo: linha.tipo, estornada }, ator),
    };
  }
}
