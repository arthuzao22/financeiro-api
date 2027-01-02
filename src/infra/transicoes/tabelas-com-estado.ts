/**
 * Valor de uma coluna gravada junto com o status. Lista vai para coluna `text[]`; dinheiro, data sem hora e
 * jsonb vão como texto (o Postgres converte para o tipo da coluna).
 */
export type ValorDeCampo = string | number | boolean | Date | null | readonly string[];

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
  /**
   * Máquina `importacao`: o resultado da leitura anda junto ao concluir ou falhar (S7.3b); quem fez, o aceite
   * da conta e as justificativas, ao confirmar e ao desfazer (S7.4).
   */
  importacoes_extrato: {
    colunas: [
      'falha_codigo',
      'falha_erros',
      'conta_situacao',
      'contas_do_arquivo',
      'saldo_informado',
      'data_saldo_informado',
      'avisos',
      'novas',
      'ja_importadas',
      'possiveis_duplicadas',
      'ignoradas',
      'pendentes',
      'confirmada_por',
      'conta_divergente_aceita',
      'justificativa_duplicadas',
      'desfeita_por',
      'justificativa_desfazer',
    ],
  },
  /** Máquina `conciliacao` (S7.7a): quem desfez e por quê (RN-17); `desfeita_em` e os itens, só o banco grava. */
  conciliacoes: { colunas: ['desfeita_por', 'justificativa_desfazer'] },
  /**
   * Máquina `recorrencia` (S8.3c): a próxima data anda junto ao retomar, cancelar e encerrar, e o contador ao
   * encerrar pelo último título (S8.4); bloqueio e confirmação de duplicidade só valem na ativa e saem com ela.
   */
  recorrencias: {
    colunas: [
      'proxima_data',
      'ocorrencias_geradas',
      'bloqueio_codigo',
      'duplicidade_confirmada_por',
      'duplicidade_justificativa',
    ],
  },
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
