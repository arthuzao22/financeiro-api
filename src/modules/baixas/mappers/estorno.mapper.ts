import type { Sentido } from '../../../domain/baixas/movimentacao.js';
import type { StatusDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import type { StatusDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { MovimentacaoGravada } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { SituacaoDaParcela, TituloParaBaixa } from '../../titulos/services/titulo-sob-baixa.service.js';

/** O estorno como está no livro. */
export interface EstornoGravado extends Pick<
  MovimentacaoGravada,
  'id' | 'contaId' | 'dataEfetiva' | 'valor' | 'sentido' | 'descricao' | 'parId'
> {
  readonly estornoDeId: string;
}

/** Os títulos que a movimentação pagou, como estão agora. */
export interface TitulosEstornados {
  readonly titulos: readonly Pick<TituloParaBaixa, 'id' | 'status' | 'versao'>[];
  /** Só as que ela pagou. */
  readonly parcelas: readonly SituacaoDaParcela[];
  /** As da original: o estorno não tem. */
  readonly alocacoes: MovimentacaoGravada['alocacoes'];
  /** Os ids dos títulos que avisam (D79). */
  readonly cadastrosAlterados: ReadonlySet<string>;
}

export interface ParcelaEstornadaDto {
  readonly id: string;
  readonly status: StatusDaParcela;
  readonly principalEstornado: string;
  readonly valorBaixado: string;
}

export interface LinhaDoEstornoDto {
  readonly id: string;
  readonly estornoDeId: string;
  readonly parId: string | null;
  readonly contaId: string;
  readonly dataEfetiva: string;
  readonly valor: string;
  readonly sentido: Sentido;
  readonly descricao: string;
}

export interface EstornoDto {
  readonly estorno: LinhaDoEstornoDto;
  /** Só na transferência. */
  readonly estornoDaOutraPerna: LinhaDoEstornoDto | null;
  readonly titulos: readonly {
    readonly id: string;
    readonly status: StatusDoTitulo;
    readonly versao: number;
    readonly cadastroAlterado: boolean;
    readonly parcelas: readonly ParcelaEstornadaDto[];
  }[];
}

function linhaParaDto(estorno: EstornoGravado): LinhaDoEstornoDto {
  const { id, estornoDeId, parId, contaId, dataEfetiva, valor, sentido, descricao } = estorno;
  const comum = { id, estornoDeId, parId, contaId, sentido, descricao };
  return { ...comum, dataEfetiva: dataEfetiva.paraTexto(), valor: valor.paraDecimal() };
}

function parcelaParaDto(
  { id, status, valorBaixado }: SituacaoDaParcela,
  alocacoes: TitulosEstornados['alocacoes'],
): ParcelaEstornadaDto {
  const alocacao = alocacoes.find(({ parcelaId }) => parcelaId === id);
  if (alocacao === undefined) throw new Error('Parcela estornada que a movimentação não pagou.');
  const principalEstornado = alocacao.principal.paraDecimal();
  return { id, status, principalEstornado, valorBaixado: valorBaixado.paraDecimal() };
}

/** Enxuta, como a da baixa de várias parcelas (D83 m): o título completo sai de `GET /titulos/:id`. */
export class EstornoMapper {
  /** O de tarifa, rendimento, ajuste ou transferência; `daOutraPerna`, só nesta. */
  semTitulos(estorno: EstornoGravado, daOutraPerna: EstornoGravado | null): EstornoDto {
    return {
      estorno: linhaParaDto(estorno),
      estornoDaOutraPerna: daOutraPerna === null ? null : linhaParaDto(daOutraPerna),
      titulos: [],
    };
  }

  paraDto(estorno: EstornoGravado, estornados: TitulosEstornados): EstornoDto {
    const { titulos, parcelas, alocacoes, cadastrosAlterados } = estornados;
    return {
      ...this.semTitulos(estorno, null),
      titulos: titulos.map(({ id, status, versao }) => ({
        id,
        status,
        versao,
        cadastroAlterado: cadastrosAlterados.has(id),
        parcelas: parcelas
          .filter(({ tituloId }) => tituloId === id)
          .map((parcela) => parcelaParaDto(parcela, alocacoes)),
      })),
    };
  }
}
