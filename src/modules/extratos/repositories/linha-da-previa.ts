import {
  MOTIVOS_DA_DUPLICIDADE,
  SITUACOES_DA_LINHA,
} from '../../../domain/extratos/correspondencias/regra-de-correspondencia.js';
import {
  type AvisoDoLancamento,
  type ExtratoLido,
  type LinhaIgnorada,
  MOTIVOS_DE_IGNORADA,
} from '../../../domain/extratos/leitor-de-extrato.js';
import type { LinhaClassificada } from '../../../domain/extratos/classificador-de-linhas.js';
import {
  descricaoGravada,
  documentoGravado,
  MAXIMO_DE_AVISOS_DA_LINHA,
} from '../../../domain/extratos/limites-da-gravacao.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';

export const SITUACOES_NA_PREVIA = [...SITUACOES_DA_LINHA, 'ignorada'] as const;
export type SituacaoNaPrevia = (typeof SITUACOES_NA_PREVIA)[number];

/** O da ignorada diz por que não entra; o da possível duplicada, por que é preciso decidir. */
export const MOTIVOS_NA_PREVIA = [...MOTIVOS_DA_DUPLICIDADE, ...MOTIVOS_DE_IGNORADA] as const;
export type MotivoNaPrevia = (typeof MOTIVOS_NA_PREVIA)[number];

/** Uma linha do arquivo na prévia. `posicao` é a ordem no arquivo. */
export interface LinhaDaPrevia {
  readonly id: string;
  readonly posicao: number;
  readonly situacao: SituacaoNaPrevia;
  readonly motivo: MotivoNaPrevia | null;
  readonly data: DataDeNegocio | null;
  readonly valor: Dinheiro | null;
  /** Até 500 caracteres. */
  readonly descricao: string;
  readonly documento: string | null;
  readonly avisos: readonly AvisoDoLancamento[];
}

/** Com a identidade que a linha terá no extrato, se for aceita. */
export interface LinhaAGravar extends Omit<LinhaDaPrevia, 'id'> {
  readonly fitid: string | null;
  readonly impressaoDigital: string | null;
  readonly ocorrencia: number | null;
}

function daClassificada({ lancamento, ...linha }: LinhaClassificada): LinhaAGravar {
  const { posicao, data, valor, descricao, documento, avisos } = lancamento;
  return {
    ...linha,
    posicao,
    data,
    valor,
    descricao: descricaoGravada(descricao),
    documento: documentoGravado(documento),
    avisos: avisos.slice(0, MAXIMO_DE_AVISOS_DA_LINHA),
  };
}

function daIgnorada({ posicao, motivo, data, valor, descricao }: LinhaIgnorada): LinhaAGravar {
  return {
    situacao: 'ignorada',
    motivo,
    posicao,
    data,
    valor,
    descricao: descricaoGravada(descricao),
    documento: null,
    avisos: [],
    fitid: null,
    impressaoDigital: null,
    ocorrencia: null,
  };
}

/** Tudo o que o arquivo traz, na ordem dele: o que não entra também aparece, com o motivo. */
export function linhasDaPrevia(
  classificadas: readonly LinhaClassificada[],
  { ignoradas }: Pick<ExtratoLido, 'ignoradas'>,
): readonly LinhaAGravar[] {
  return [...classificadas.map(daClassificada), ...ignoradas.map(daIgnorada)].toSorted(
    (uma, outra) => uma.posicao - outra.posicao,
  );
}
