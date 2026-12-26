import type { Sentido } from '../../../domain/baixas/movimentacao.js';
import type { StatusDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import type { StatusDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { MovimentacaoGravada } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { SituacaoDaParcela, TituloParaBaixa } from '../../titulos/services/titulo-sob-baixa.service.js';

/** O estorno como está no livro. */
export interface EstornoGravado extends Pick<
  MovimentacaoGravada,
  'id' | 'contaId' | 'dataEfetiva' | 'valor' | 'sentido' | 'descricao'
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

export interface EstornoDto {
  readonly estorno: {
    readonly id: string;
    readonly estornoDeId: string;
    readonly contaId: string;
    readonly dataEfetiva: string;
    readonly valor: string;
    readonly sentido: Sentido;
    readonly descricao: string;
  };
  readonly titulos: readonly {
    readonly id: string;
    readonly status: StatusDoTitulo;
    readonly versao: number;
    readonly cadastroAlterado: boolean;
    readonly parcelas: readonly ParcelaEstornadaDto[];
  }[];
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
  paraDto(estorno: EstornoGravado, estornados: TitulosEstornados): EstornoDto {
    const { titulos, parcelas, alocacoes, cadastrosAlterados } = estornados;
    return {
      estorno: {
        id: estorno.id,
        estornoDeId: estorno.estornoDeId,
        contaId: estorno.contaId,
        dataEfetiva: estorno.dataEfetiva.paraTexto(),
        valor: estorno.valor.paraDecimal(),
        sentido: estorno.sentido,
        descricao: estorno.descricao,
      },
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
