import type { Baixa } from '../../../domain/baixas/baixa.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';

export interface DadosDaPrevia {
  /** A do título, lida antes das parcelas. */
  readonly versao: number;
  readonly parcelaId: string;
  readonly saldo: Dinheiro;
  readonly baixa: Pick<Baixa, 'alocacao' | 'valorPago' | 'data'>;
  readonly cadastroAlterado: boolean;
}

export interface PreviaDaBaixaDto {
  readonly versao: number;
  readonly parcelaId: string;
  readonly dataEfetiva: string;
  readonly saldo: string;
  readonly principal: string;
  readonly multa: string;
  readonly juros: string;
  readonly desconto: string;
  readonly valorPago: string;
  readonly cadastroAlterado: boolean;
}

export class PreviaDaBaixaMapper {
  paraDto({ versao, parcelaId, saldo, baixa, cadastroAlterado }: DadosDaPrevia): PreviaDaBaixaDto {
    const { principal, multa, juros, desconto } = baixa.alocacao;
    return {
      versao,
      parcelaId,
      dataEfetiva: baixa.data.paraTexto(),
      saldo: saldo.paraDecimal(),
      principal: principal.paraDecimal(),
      multa: multa.paraDecimal(),
      juros: juros.paraDecimal(),
      desconto: desconto.paraDecimal(),
      valorPago: baixa.valorPago.paraDecimal(),
      cadastroAlterado,
    };
  }
}
