import type { LinhaGravada } from '../linha-gravada.js';
import type { LinhaLida } from '../linha-lida.js';

/** O que a linha do arquivo é diante do que já está na conta. As ignoradas já saem do leitor. */
export const SITUACOES_DA_LINHA = ['nova', 'ja_importada', 'possivel_duplicada'] as const;
export type SituacaoDaLinha = (typeof SITUACOES_DA_LINHA)[number];

/** Por que a pessoa precisa decidir. Em `repetida_com_outro_codigo`, a tela sugere importar. */
export const MOTIVOS_DA_DUPLICIDADE = [
  'codigo_reaproveitado',
  'mesmo_conteudo_com_outro_codigo',
  'mesma_data_e_valor',
  'repetida_no_arquivo',
  'repetida_com_outro_codigo',
] as const;
export type MotivoDaDuplicidade = (typeof MOTIVOS_DA_DUPLICIDADE)[number];

export interface Veredito {
  readonly situacao: SituacaoDaLinha;
  /** Só em `possivel_duplicada`. */
  readonly motivo: MotivoDaDuplicidade | null;
}

/** Um jeito de reconhecer, entre as gravadas, a que corresponde à linha do arquivo. */
export interface RegraDeCorrespondencia {
  readonly veredito: Veredito;
  /** A gravada encontrada fica ocupada e não casa com outra linha, salvo em `CodigoReaproveitadoRegra`. */
  casar(linha: LinhaLida): LinhaGravada | null;
}
