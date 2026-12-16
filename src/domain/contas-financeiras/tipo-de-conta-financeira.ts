/** Tipos de conta financeira, iguais ao CHECK `contas_financeiras_tipo_ck` (D48). */
export const TIPOS_DE_CONTA_FINANCEIRA = ['banco', 'caixa', 'gateway', 'aplicacao'] as const;
export type TipoDeContaFinanceira = (typeof TIPOS_DE_CONTA_FINANCEIRA)[number];

/** Quanto o tipo exige do trio bancário (`bancoCodigo`, `agencia`, `conta`). */
export type ExigenciaDosDadosBancarios = 'obrigatorio' | 'opcional' | 'proibido';

/**
 * D48 (f): o trio é obrigatório em banco, opcional em gateway e aplicação, proibido em caixa.
 * Espelha `contas_financeiras_dados_bancarios_ck`.
 */
export const EXIGENCIA_DOS_DADOS_BANCARIOS: Readonly<
  Record<TipoDeContaFinanceira, ExigenciaDosDadosBancarios>
> = {
  banco: 'obrigatorio',
  caixa: 'proibido',
  gateway: 'opcional',
  aplicacao: 'opcional',
};

const ACEITA: Readonly<Record<ExigenciaDosDadosBancarios, (temTrio: boolean) => boolean>> = {
  obrigatorio: (temTrio) => temTrio,
  opcional: () => true,
  proibido: (temTrio) => !temTrio,
};

export function ehTipoDeContaFinanceira(valor: unknown): valor is TipoDeContaFinanceira {
  return TIPOS_DE_CONTA_FINANCEIRA.some((tipo) => tipo === valor);
}

/** Se o tipo aceita a conta com (`temTrio`) ou sem o trio bancário completo. */
export function dadosBancariosAceitos(tipo: TipoDeContaFinanceira, temTrio: boolean): boolean {
  return ACEITA[EXIGENCIA_DOS_DADOS_BANCARIOS[tipo]](temTrio);
}
