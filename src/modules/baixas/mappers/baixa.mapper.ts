import type { Alocacao } from '../../../domain/baixas/baixa.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { TituloDto } from '../../titulos/mappers/titulo.mapper.js';
import { type AlocacaoDto, alocacaoParaDto } from './alocacao.mapper.js';

/** Uma baixa como está no livro. */
export interface DadosDaBaixa {
  /** O id da movimentação. */
  readonly id: string;
  readonly parcelaId: string;
  readonly contaId: string;
  readonly dataEfetiva: DataDeNegocio;
  readonly valorPago: Dinheiro;
  readonly alocacao: Alocacao;
}

export interface BaixaDto extends AlocacaoDto {
  readonly id: string;
  readonly parcelaId: string;
  readonly contaId: string;
  readonly dataEfetiva: string;
  readonly valorPago: string;
}

export interface BaixaRegistradaDto {
  readonly baixa: BaixaDto;
  readonly titulo: TituloDto;
  /** Na baixa que liquida, o do `titulo` já é false (D79). */
  readonly cadastroAlterado: boolean;
}

export class BaixaMapper {
  paraDto(dados: DadosDaBaixa, titulo: TituloDto, cadastroAlterado: boolean): BaixaRegistradaDto {
    const baixa = {
      id: dados.id,
      parcelaId: dados.parcelaId,
      contaId: dados.contaId,
      dataEfetiva: dados.dataEfetiva.paraTexto(),
      valorPago: dados.valorPago.paraDecimal(),
      ...alocacaoParaDto(dados.alocacao),
    };
    return { baixa, titulo, cadastroAlterado };
  }
}
