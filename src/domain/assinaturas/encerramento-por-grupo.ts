import { ErroConflito } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { alcanca, fecharEm, type AssinaturaDatada, type Fechamento } from './assinatura-datada.js';

/** Uma empresa que está (ou entra) num grupo, com as assinaturas próprias dela. */
export interface PedidoDeEncerramentoPorGrupo {
  /** Hoje no fuso **da empresa** (D39 L4). */
  readonly hoje: DataDeNegocio;
  readonly proprias: readonly AssinaturaDatada[];
  readonly assinaturasDoGrupo: readonly AssinaturaDatada[];
}

/** O que muda: o dia em que as próprias terminam e cada fechamento (vazio se nada muda). */
export interface EncerramentoPlanejado {
  readonly ate: DataDeNegocio;
  readonly fechamentos: readonly Fechamento[];
}

/**
 * P-16 (D39 3): empresa que entra num grupo com assinatura vigente ou agendada (ou cujo grupo
 * passa a ter uma) tem a assinatura própria encerrada no "fim do mês pago". Até a S13 (sem
 * faturamento), `ate = max(fimDoMes(hoje da empresa), início da assinatura do grupo − 1)`.
 *
 * O início do grupo é o da primeira assinatura dele que alcança hoje. Sem nenhuma, nada muda
 * (null). Cada própria que alcança depois de `ate` fecha em `ate`; uma que só começa depois de
 * `ate` → 409 `assinatura_propria_agendada` (cancelar agendada fica pendente). Retirar do grupo
 * não reabre nada.
 */
export class EncerramentoPorGrupo {
  planejar(pedido: PedidoDeEncerramentoPorGrupo): EncerramentoPlanejado | null {
    const inicio = this.inicioDoGrupo(pedido);
    if (inicio === null) return null;
    const fimDoMes = pedido.hoje.fimDoMes();
    const vespera = inicio.somarDias(-1);
    const ate = vespera.maiorQue(fimDoMes) ? vespera : fimDoMes;
    const abertas = pedido.proprias.filter((propria) => alcanca(propria, ate.somarDias(1)));
    const agendada = abertas.find((propria) => propria.vigencia.de.maiorQue(ate));
    if (agendada !== undefined) {
      throw new ErroConflito('assinatura_propria_agendada', {
        assinaturaId: agendada.id,
        vigenteDe: agendada.vigencia.de.paraTexto(),
      });
    }
    return { ate, fechamentos: abertas.map((propria) => fecharEm(propria, ate)) };
  }

  private inicioDoGrupo(pedido: PedidoDeEncerramentoPorGrupo): DataDeNegocio | null {
    const ativas = pedido.assinaturasDoGrupo.filter((assinatura) => alcanca(assinatura, pedido.hoje));
    return ativas.reduce<DataDeNegocio | null>((menor, assinatura) => {
      const { de } = assinatura.vigencia;
      return menor === null || de.menorQue(menor) ? de : menor;
    }, null);
  }
}
