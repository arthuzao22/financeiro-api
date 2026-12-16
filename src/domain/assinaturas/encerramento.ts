import { ErroConflito, ErroRegra, ErroTransicao } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { alcanca, fecharEm, type AssinaturaDatada, type Fechamento } from './assinatura-datada.js';

/** `POST .../assinaturas/encerrar`: as assinaturas do titular e o `ate` pedido (padrão: hoje). */
export interface PedidoDeEncerramento {
  /** Hoje no fuso da empresa (no grupo, o da titular). */
  readonly hoje: DataDeNegocio;
  readonly ate: DataDeNegocio;
  readonly assinaturas: readonly AssinaturaDatada[];
}

/**
 * Encerramento manual (D39 2). `ate` antes de hoje, ou antes do início de uma assinatura que
 * ainda vale (agendada: cancelar fica pendente) → 422 `encerramento_invalido`. Nenhuma que alcance
 * hoje → 409 `sem_assinatura_vigente`. A que cobre `ate` (a de início mais recente) fecha em
 * `ate`; se já tem fim, só antecipar é aceito (L3), senão 409 `transicao_invalida`.
 */
export class Encerramento {
  planejar(pedido: PedidoDeEncerramento): Fechamento {
    const { hoje, ate } = pedido;
    if (ate.menorQue(hoje)) throw new ErroRegra('encerramento_invalido', { hoje: hoje.paraTexto() });
    const valendo = pedido.assinaturas.filter((assinatura) => alcanca(assinatura, hoje));
    if (valendo.length === 0) throw new ErroConflito('sem_assinatura_vigente');
    const agendada = valendo.find((assinatura) => assinatura.vigencia.de.maiorQue(ate));
    if (agendada !== undefined) {
      throw new ErroRegra('encerramento_invalido', { vigenteDe: agendada.vigencia.de.paraTexto() });
    }
    const alvo = this.maisRecente(valendo);
    const fimAtual = alvo.vigencia.ate;
    if (fimAtual !== null && !ate.menorQue(fimAtual)) {
      throw new ErroTransicao('assinatura', 'encerrar', 'com_fim_definido');
    }
    return fecharEm(alvo, ate);
  }

  private maisRecente(assinaturas: readonly AssinaturaDatada[]): AssinaturaDatada {
    return assinaturas.reduce((atual, assinatura) =>
      assinatura.vigencia.de.maiorQue(atual.vigencia.de) ? assinatura : atual,
    );
  }
}
