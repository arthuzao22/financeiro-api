import { ErroConflito, ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { alcanca, fecharEm, type AssinaturaDatada, type Fechamento } from './assinatura-datada.js';

/** A última versão do titular (a de `vigente_de` mais recente), com o plano dela. */
export interface UltimaVersao extends AssinaturaDatada {
  readonly planoId: string;
}

/** O que o POST da assinatura pede, já com o que foi lido (e travado) no banco. */
export interface PedidoDeVigencia {
  readonly vigenteDe: DataDeNegocio;
  /** Hoje no fuso da empresa (no grupo, o da titular). */
  readonly hoje: DataDeNegocio;
  readonly planoId: string;
  readonly planoAtivo: boolean;
  readonly ultima: UltimaVersao | null;
  /**
   * Só na assinatura própria de empresa que está num grupo ativo: as assinaturas do grupo. Alguma
   * que alcance `vigenteDe` → 409 `empresa_coberta_pelo_grupo` (RN-23, D39 T2).
   */
  readonly assinaturasDoGrupo: readonly AssinaturaDatada[];
}

/** Quem executa a decisão (o service, na transação): criar uma versão nova ou trocar as condições. */
export interface AplicadorDeVigencia<R> {
  /** INSERT da versão nova; `anterior` é a versão que fecha na véspera (ou nula). */
  criar(anterior: Fechamento | null): R;
  /** UPDATE das condições da versão que começa no mesmo dia (`versao + 1`). */
  alterar(id: string): R;
}

/** O resultado da decisão, aplicado por polimorfismo (sem `switch` no service). */
export interface DecisaoDeVigencia {
  aplicar<R>(aplicador: AplicadorDeVigencia<R>): R;
}

function criar(anterior: Fechamento | null): DecisaoDeVigencia {
  return { aplicar: (aplicador) => aplicador.criar(anterior) };
}

function alterar(id: string): DecisaoDeVigencia {
  return { aplicar: (aplicador) => aplicador.alterar(id) };
}

/**
 * Nova vigência de assinatura (D39 c): decide entre criar uma versão (fechando a anterior na
 * véspera), trocar as condições da versão que começa no mesmo dia ou recusar.
 *
 * - `vigenteDe` antes de hoje → 422 `vigencia_no_passado`;
 * - plano inativo, só quando o plano muda em relação à última versão → 422 `plano_inativo` (L2);
 * - empresa coberta por assinatura do grupo que alcança `vigenteDe` → 409 `empresa_coberta_pelo_grupo`;
 * - última versão começa depois de `vigenteDe` → 409 `vigencia_retroativa`.
 */
export class NovaVigencia {
  decidir(pedido: PedidoDeVigencia): DecisaoDeVigencia {
    const { vigenteDe, ultima } = pedido;
    if (vigenteDe.menorQue(pedido.hoje)) {
      throw new ErroRegra('vigencia_no_passado', { hoje: pedido.hoje.paraTexto() });
    }
    this.conferirPlano(pedido);
    this.conferirGrupo(pedido);
    if (ultima === null) return criar(null);
    return this.depoisDa(ultima, vigenteDe);
  }

  private depoisDa(ultima: UltimaVersao, vigenteDe: DataDeNegocio): DecisaoDeVigencia {
    const inicio = ultima.vigencia.de;
    if (inicio.maiorQue(vigenteDe)) {
      throw new ErroConflito('vigencia_retroativa', { ultimaVigenteDe: inicio.paraTexto() });
    }
    if (inicio.igual(vigenteDe)) return alterar(ultima.id);
    if (!alcanca(ultima, vigenteDe)) return criar(null);
    return criar(fecharEm(ultima, vigenteDe.somarDias(-1)));
  }

  private conferirPlano(pedido: PedidoDeVigencia): void {
    if (pedido.planoAtivo || pedido.ultima?.planoId === pedido.planoId) return;
    throw new ErroRegra('plano_inativo');
  }

  private conferirGrupo(pedido: PedidoDeVigencia): void {
    const cruza = pedido.assinaturasDoGrupo.find((assinatura) => alcanca(assinatura, pedido.vigenteDe));
    if (cruza === undefined) return;
    throw new ErroConflito('empresa_coberta_pelo_grupo', { assinaturaDoGrupoId: cruza.id });
  }
}
