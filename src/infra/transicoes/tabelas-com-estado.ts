/** Valor de uma coluna gravada junto com o status. */
export type ValorDeCampo = string | number | boolean | Date | null;

/**
 * Colunas gravadas no mesmo UPDATE do status (ex.: valor_baixado). Nunca id, organizacao_id,
 * status, versao, updated_at, created_at.
 */
export type CamposExtras = Readonly<Record<string, ValorDeCampo>>;

/** Colunas que o executor pode gravar junto com o status (lista fechada por tabela). */
export interface ConfiguracaoDeTabela {
  readonly colunas: readonly string[];
}

/**
 * Tabelas cujo status é controlado por máquina de estados. Lista fechada: o `EstadoRepository`
 * só aceita estas tabelas e, em cada uma, só as colunas listadas. Nasce vazia e cresce a cada
 * parte do docs/04 (ex.: `titulos` e `parcelas` na P11). Toda tabela daqui tem `id`,
 * `organizacao_id`, `status`, `versao` e `updated_at`.
 */
export const TABELAS_COM_ESTADO = {
  /** Máquina `titulo` (S4.2): `aprovado_em` (aprovar; null ao voltar para aprovação) e `cancelado_motivo`. */
  titulos: { colunas: ['aprovado_em', 'cancelado_motivo'] },
  /** Máquina `parcela` (S4.2): `valor_baixado` anda junto com o status (`parcelas_situacao_ck`). */
  parcelas: { colunas: ['valor_baixado'] },
  /** Máquina `aprovacao` (S5.2): `nivel_atual` anda junto ao avançar de nível. */
  solicitacoes_aprovacao: { colunas: ['nivel_atual'] },
} as const satisfies Readonly<Record<string, ConfiguracaoDeTabela>>;

/** As tabelas que aceitam transição pelo executor. */
export type TabelaComEstado = Extract<keyof typeof TABELAS_COM_ESTADO, string>;

/** O mapa que o `EstadoRepository` recebe: em produção, `TABELAS_COM_ESTADO`; nos testes, outro. */
export type MapaDeTabelas<T extends string> = Readonly<Record<T, ConfiguracaoDeTabela>>;

/** Colunas que só o próprio repositório grava: nunca aceitas em `CamposExtras`. */
export const COLUNAS_RESERVADAS = [
  'id',
  'organizacao_id',
  'status',
  'versao',
  'updated_at',
  'created_at',
] as const;

/**
 * A linha que muda de estado. `T` só é trocado nos testes (fakes das portas); em produção vale
 * a lista fechada.
 */
export interface AlvoTransicao<T extends string = TabelaComEstado> {
  readonly tabela: T;
  readonly id: string;
}
