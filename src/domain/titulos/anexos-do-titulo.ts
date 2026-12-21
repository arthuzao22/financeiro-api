import { ErroRegra } from '../../shared/errors/index.js';

/** Tipos do anexo (CHECK `titulo_anexos_tipo_ck`, D58 b). */
export const TIPOS_DE_ANEXO = ['nf', 'boleto', 'comprovante', 'outro'] as const;
export type TipoDeAnexo = (typeof TIPOS_DE_ANEXO)[number];

/** D58 (i): anexos ativos (não desvinculados) por título. Só o service confere. */
export const MAXIMO_DE_ANEXOS_DO_TITULO = 50;

const CONJUNTO_DE_TIPOS: ReadonlySet<string> = new Set(TIPOS_DE_ANEXO);

/** O texto lido do banco é um tipo de anexo (o CHECK garante; aqui, para o tipo). */
export function ehTipoDeAnexo(valor: string): valor is TipoDeAnexo {
  return CONJUNTO_DE_TIPOS.has(valor);
}

/**
 * D58 (i): com `ativos` anexos já vinculados, cabe mais um? Senão 422 `titulo_com_anexos_demais`
 * com `detalhes.limite` e `detalhes.total` (o total que ficaria com o novo).
 */
export function exigirEspacoParaAnexo(ativos: number): void {
  const total = ativos + 1;
  if (total <= MAXIMO_DE_ANEXOS_DO_TITULO) return;
  throw new ErroRegra('titulo_com_anexos_demais', { limite: MAXIMO_DE_ANEXOS_DO_TITULO, total });
}
