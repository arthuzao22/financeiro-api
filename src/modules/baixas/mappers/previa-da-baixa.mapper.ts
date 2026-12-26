import type { Baixa } from '../../../domain/baixas/baixa.js';
import {
  detalhesDoLimite,
  type DetalhesDoLimite,
  type EncargosAcimaDoLimite,
  type LimiteNaPrevia,
} from '../../../domain/baixas/limite-de-encargos.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';

export interface DadosDaPrevia {
  /** A do título, lida antes das parcelas. */
  readonly versao: number;
  readonly parcelaId: string;
  readonly saldo: Dinheiro;
  readonly baixa: Pick<Baixa, 'alocacao' | 'valorPago' | 'data'>;
  /** `null` = ao pagar, nunca exige. */
  readonly descontoSemJustificativa: Dinheiro | null;
  readonly cadastroAlterado: boolean;
  readonly limite: LimiteNaPrevia | null;
}

/** O código e os `detalhes` do 422 da baixa. */
export interface AcimaDoLimiteDto extends DetalhesDoLimite {
  readonly codigo: EncargosAcimaDoLimite['codigo'];
}

export interface LimiteNaPreviaDto {
  readonly maximo: string;
  readonly acima: AcimaDoLimiteDto | null;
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
  readonly descontoSemJustificativa: string | null;
  readonly cadastroAlterado: boolean;
  readonly limite: LimiteNaPreviaDto | null;
}

function limiteDto({ maximo, acima }: LimiteNaPrevia): LimiteNaPreviaDto {
  return {
    maximo: maximo.paraDecimal(),
    acima: acima === null ? null : { codigo: acima.codigo, ...detalhesDoLimite(acima) },
  };
}

export class PreviaDaBaixaMapper {
  paraDto({ versao, parcelaId, saldo, baixa, limite, ...dados }: DadosDaPrevia): PreviaDaBaixaDto {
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
      descontoSemJustificativa: dados.descontoSemJustificativa?.paraDecimal() ?? null,
      cadastroAlterado: dados.cadastroAlterado,
      limite: limite === null ? null : limiteDto(limite),
    };
  }
}
