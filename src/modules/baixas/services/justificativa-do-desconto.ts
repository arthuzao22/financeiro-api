import type { Baixa } from '../../../domain/baixas/baixa.js';
import { descontoAcimaDoSugerido, type ParcelaDoTipo } from '../../../domain/baixas/desconto-ao-receber.js';
import { exigirJustificativa } from '../../../shared/validators/justificativa.js';

const MOTIVO = 'desconto_acima_do_sugerido';

/**
 * Ao receber, desconto acima do sugerido sem justificativa (D89, RN-17) → 422 `justificativa_obrigatoria` com
 * `detalhes.minimo`, `motivo`, `sugerido` e `informado`.
 */
export function exigirDescontoJustificado(
  daParcela: ParcelaDoTipo,
  baixa: Pick<Baixa, 'alocacao' | 'data'>,
  justificativa: string | undefined,
): void {
  const acima = descontoAcimaDoSugerido(daParcela, baixa);
  if (acima === null) return;
  const [sugerido, informado] = [acima.sugerido.paraDecimal(), acima.informado.paraDecimal()];
  exigirJustificativa(justificativa, { motivo: MOTIVO, sugerido, informado });
}
