import { ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';

/** O agendamento gravado na parcela. */
export interface AgendamentoDaParcela {
  readonly dataProgramada: DataDeNegocio | null;
  readonly contaPrevistaId: string | null;
}

/** D55 (a): ausente mantém; `null` limpa. */
export interface PedidoDeAgendamento {
  readonly dataProgramada?: DataDeNegocio | null | undefined;
  readonly contaPrevistaId?: string | null | undefined;
}

/** O agendamento final e o que mudou de fato. */
export interface PlanoDeAgendamento extends AgendamentoDaParcela {
  readonly dataMudou: boolean;
  readonly contaMudou: boolean;
}

function mesmaData(a: DataDeNegocio | null, b: DataDeNegocio | null): boolean {
  return a === null ? b === null : (b?.igual(a) ?? false);
}

/** D55 (c): só a data que muda para um valor não nulo é conferida; hoje vale. */
function conferirData(dataProgramada: DataDeNegocio | null, hoje: DataDeNegocio): void {
  if (!(dataProgramada?.menorQue(hoje) ?? false)) return;
  throw new ErroRegra('data_programada_invalida', { hoje: hoje.paraTexto() });
}

/**
 * Agendar, reagendar ou desagendar a parcela (D55 a, c, e). Data nova antes de hoje (fuso da
 * empresa) → 422 `data_programada_invalida` com `detalhes.hoje`; data depois do vencimento é
 * aceita (sem encargos aqui). Sem mudança real → `null` (nada a gravar). A conta é conferida pelo
 * service (banco) só quando `contaMudou` para um id.
 */
export function planejarAgendamento(
  atual: AgendamentoDaParcela,
  pedido: PedidoDeAgendamento,
  hoje: DataDeNegocio,
): PlanoDeAgendamento | null {
  const dataProgramada = pedido.dataProgramada === undefined ? atual.dataProgramada : pedido.dataProgramada;
  const contaPrevistaId =
    pedido.contaPrevistaId === undefined ? atual.contaPrevistaId : pedido.contaPrevistaId;
  const dataMudou = !mesmaData(dataProgramada, atual.dataProgramada);
  const contaMudou = contaPrevistaId !== atual.contaPrevistaId;
  if (!dataMudou && !contaMudou) return null;
  if (dataMudou) conferirData(dataProgramada, hoje);
  return { dataProgramada, contaPrevistaId, dataMudou, contaMudou };
}
