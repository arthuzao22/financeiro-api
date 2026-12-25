import type { Alocacao } from '../../../domain/baixas/baixa.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { TituloDto } from '../../titulos/mappers/titulo.mapper.js';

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

export interface BaixaDto {
  readonly id: string;
  readonly parcelaId: string;
  readonly contaId: string;
  readonly dataEfetiva: string;
  readonly valorPago: string;
  readonly principal: string;
  readonly multa: string;
  readonly juros: string;
  readonly desconto: string;
}

export interface BaixaRegistradaDto {
  readonly baixa: BaixaDto;
  readonly titulo: TituloDto;
  /** Na baixa que liquida, o do `titulo` já é false (D79). */
  readonly cadastroAlterado: boolean;
}

export class BaixaMapper {
  paraDto(dados: DadosDaBaixa, titulo: TituloDto, cadastroAlterado: boolean): BaixaRegistradaDto {
    const { principal, multa, juros, desconto } = dados.alocacao;
    const baixa = {
      id: dados.id,
      parcelaId: dados.parcelaId,
      contaId: dados.contaId,
      dataEfetiva: dados.dataEfetiva.paraTexto(),
      valorPago: dados.valorPago.paraDecimal(),
      principal: principal.paraDecimal(),
      multa: multa.paraDecimal(),
      juros: juros.paraDecimal(),
      desconto: desconto.paraDecimal(),
    };
    return { baixa, titulo, cadastroAlterado };
  }
}
