import { ErroRegra } from '../../shared/errors/index.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';

/** Campos que só mudam enquanto a conta não tem uso (D48 c). */
export const CAMPOS_PROTEGIDOS_PELO_USO = ['tipo', 'saldoInicial', 'dataSaldoInicial'] as const;
export type CampoProtegidoPeloUso = (typeof CAMPOS_PROTEGIDOS_PELO_USO)[number];

/** O que o PATCH muda nos campos protegidos e se a conta já tem uso. */
export interface AlteracaoDaConta {
  readonly camposProtegidos: readonly CampoProtegidoPeloUso[];
  readonly emUso: boolean;
}

/**
 * Regras da conta financeira (D48), puras. Cada método devolve a recusa (`ErroRegra`, 422) ou
 * `null`; quem chama lança.
 */
export class PoliticaDaConta {
  /**
   * D48 (b): o saldo inicial é o da abertura do dia de corte, que é hoje ou passado no fuso da
   * empresa. Futuro → `data_saldo_inicial_futura` com o `hoje` usado.
   */
  recusaDataDeCorte(data: DataDeNegocio, hoje: DataDeNegocio): ErroRegra | null {
    if (!data.maiorQue(hoje)) return null;
    return new ErroRegra('data_saldo_inicial_futura', { hoje: hoje.paraTexto() });
  }

  /**
   * D48 (c), RN-01: tipo, saldo inicial e data de corte só mudam sem uso (movimentação; linha de
   * extrato a partir da S7). Com uso → `conta_em_uso` com os campos recusados.
   */
  recusaAlteracao(alteracao: AlteracaoDaConta): ErroRegra | null {
    if (!alteracao.emUso || alteracao.camposProtegidos.length === 0) return null;
    return new ErroRegra('conta_em_uso', { campos: [...alteracao.camposProtegidos] });
  }

  /** D48 (e): desativar só com saldo atual zero → `conta_com_saldo` com o saldo. */
  recusaDesativar(saldoAtual: Dinheiro): ErroRegra | null {
    if (saldoAtual.ehZero()) return null;
    return new ErroRegra('conta_com_saldo', { saldoAtual: saldoAtual.paraDecimal() });
  }
}
