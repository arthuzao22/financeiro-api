import { valorPagoDa } from '../../../domain/baixas/baixa.js';
import type { StatusDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { BaixasGravadas } from '../services/fachada-da-baixa.js';
import { type AlocacaoDto, alocacaoParaDto } from './alocacao.mapper.js';

/** O título depois da baixa. */
export interface TituloBaixado {
  readonly id: string;
  readonly status: StatusDoTitulo;
  readonly versao: number;
}

export interface TitulosBaixados {
  /** Na ordem do corpo. */
  readonly titulos: readonly TituloBaixado[];
  /** Id da parcela → o título dela. */
  readonly tituloDaParcela: ReadonlyMap<string, string>;
}

export interface ParcelaBaixadaDto extends AlocacaoDto {
  readonly tituloId: string;
  readonly parcelaId: string;
  readonly valorPago: string;
}

export interface BaixaMultiplaDto {
  readonly baixa: {
    readonly id: string;
    readonly contaId: string;
    readonly dataEfetiva: string;
    readonly valorPago: string;
    readonly descricao: string;
    readonly parcelas: readonly ParcelaBaixadaDto[];
  };
  readonly titulos: readonly (TituloBaixado & { readonly cadastroAlterado: boolean })[];
}

type Alocada = BaixasGravadas['movimentacao']['alocacoes'][number];

function parcelaParaDto(alocada: Alocada, donos: TitulosBaixados['tituloDaParcela']): ParcelaBaixadaDto {
  const { parcelaId } = alocada;
  const tituloId = donos.get(parcelaId);
  if (tituloId === undefined) throw new Error('Parcela baixada que o pedido não tem.');
  return { tituloId, parcelaId, valorPago: valorPagoDa(alocada).paraDecimal(), ...alocacaoParaDto(alocada) };
}

/** Enxuta (D82 k): sem os títulos completos, que custariam centenas de leituras. */
export class BaixaMultiplaMapper {
  paraDto(gravadas: BaixasGravadas, { titulos, tituloDaParcela }: TitulosBaixados): BaixaMultiplaDto {
    const { movimentacao, cadastrosAlterados } = gravadas;
    const { id, contaId, dataEfetiva, valor, descricao, alocacoes } = movimentacao;
    return {
      baixa: {
        id,
        contaId,
        dataEfetiva: dataEfetiva.paraTexto(),
        valorPago: valor.paraDecimal(),
        descricao,
        parcelas: alocacoes.map((alocada) => parcelaParaDto(alocada, tituloDaParcela)),
      },
      titulos: titulos.map(({ id: tituloId, status, versao }) => ({
        id: tituloId,
        status,
        versao,
        cadastroAlterado: cadastrosAlterados.has(tituloId),
      })),
    };
  }
}
