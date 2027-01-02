import { apararJustificativa, exigirJustificativa } from '../../../shared/validators/justificativa.js';

/**
 * O que diminui o que o cliente vai dever, com os nomes da edição do título (D94, D96, D118 g), e as cobranças
 * vencidas puladas ao retomar (D119 d) ou ao editar (D121 f).
 */
export type MotivoDaJustificativa = 'desconto_criado_ou_aumentado' | 'valor_reduzido' | 'datas_puladas';

/**
 * RN-17: com algum motivo, a justificativa é obrigatória → 422 `justificativa_obrigatoria` com `detalhes.motivos`.
 * Enviada sem ser exigida, vai para a auditoria do mesmo jeito; nula se não veio.
 */
export function justificativaDaMudanca(
  motivos: readonly MotivoDaJustificativa[],
  texto: string | undefined,
): string | null {
  if (motivos.length > 0) return exigirJustificativa(texto, { motivos });
  const aparada = apararJustificativa(texto);
  return aparada === '' ? null : aparada;
}
