import {
  type AcaoDaLinha,
  acoesDaLinha,
  type SituacaoDaLinha,
  situacaoDaLinha,
} from '../../../domain/conciliacao/acoes-da-linha.js';
import type { AcaoDaConciliacao } from '../../../domain/conciliacao/conciliacao.maquina.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { LinhaNaLista } from '../../extratos/services/linhas-do-extrato.service.js';
import type { TamanhoDaConciliacao } from '../repositories/conciliacoes.repository.js';
import { acoesDaConciliacao } from './conciliacao.mapper.js';

export interface ConciliacaoDaLinhaDto {
  readonly id: string;
  readonly quantidadeDeLinhas: number;
  readonly quantidadeDeMovimentacoes: number;
  readonly acoesPermitidas: readonly AcaoDaConciliacao[];
}

export interface LinhaDoExtratoDto {
  readonly id: string;
  readonly contaId: string;
  readonly importacaoId: string;
  readonly data: string;
  /** Com sinal: negativo é saída. */
  readonly valor: string;
  readonly descricao: string;
  readonly documento: string | null;
  readonly situacao: SituacaoDaLinha;
  /** Só na conciliada. */
  readonly conciliacao: ConciliacaoDaLinhaDto | null;
  readonly acoesPermitidas: readonly AcaoDaLinha[];
}

export type TamanhoPorConciliacao = ReadonlyMap<string, TamanhoDaConciliacao>;

/** Uma linha de `GET /extratos`, campo a campo. */
export class LinhaDoExtratoMapper {
  paraDto(linha: LinhaNaLista, tamanhos: TamanhoPorConciliacao, ator: Ator): LinhaDoExtratoDto {
    const { id, contaId, importacaoId, data, valor, descricao, documento, anulada, conciliacaoId } = linha;
    const situacao = situacaoDaLinha({ anulada, conciliada: conciliacaoId !== null });
    return {
      id,
      contaId,
      importacaoId,
      data: data.paraTexto(),
      valor: valor.paraDecimal(),
      descricao,
      documento,
      situacao,
      conciliacao: conciliacaoId === null ? null : this.conciliacaoParaDto(tamanhos.get(conciliacaoId), ator),
      acoesPermitidas: acoesDaLinha(situacao, ator),
    };
  }

  private conciliacaoParaDto(tamanho: TamanhoDaConciliacao | undefined, ator: Ator): ConciliacaoDaLinhaDto {
    if (tamanho === undefined) throw new Error('A conciliação ativa da linha não tem itens ativos.');
    const { id, linhas, movimentacoes } = tamanho;
    return {
      id,
      quantidadeDeLinhas: linhas,
      quantidadeDeMovimentacoes: movimentacoes,
      acoesPermitidas: acoesDaConciliacao('ativa', ator),
    };
  }
}
