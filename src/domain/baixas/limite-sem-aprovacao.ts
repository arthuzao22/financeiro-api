import { ErroRegra } from '../../shared/errors/index.js';
import type { FaixasDoTitulo } from '../aprovacoes/faixas-de-aprovacao.js';
import { Dinheiro } from '../valores/dinheiro.js';
import { encargosDas, type BaixaDaParcela } from './baixa-da-parcela.js';
import type { LimiteDeEncargos } from './limite-de-encargos.js';
import type { ToleranciaDeBaixa } from './tolerancia-de-baixa.js';

const UM = 1n;
const UM_CENTAVO = Dinheiro.deCentavos(UM);

export interface DadosDoLimiteSemAprovacao {
  /** Soma das parcelas não canceladas. */
  readonly valorDoTitulo: Dinheiro;
  /** Multa e juros das baixas não estornadas das outras parcelas. */
  readonly encargosDasOutras: Dinheiro;
  readonly faixas: FaixasDoTitulo;
  readonly tolerancia: ToleranciaDeBaixa;
}

export interface EncargosAcimaDoLimite {
  readonly limite: Dinheiro;
  /** Multa e juros da parcela, somados com esta baixa. */
  readonly informado: Dinheiro;
  readonly excesso: Dinheiro;
  /** Valor do título mais multa e juros de todas as parcelas. */
  readonly totalComEncargos: Dinheiro;
}

/**
 * Até quanto de multa e juros se paga num título a pagar que não passou por aprovação (D75). Só para baixa
 * com encargo: sem ele, quem chama nem confere. Duas condições: (a) o total com encargos não alcança a
 * próxima faixa de aprovação; (b) no título que já está na faixa, vale a tolerância da D69.
 */
export class LimiteSemAprovacao implements LimiteDeEncargos {
  constructor(private readonly dados: DadosDoLimiteSemAprovacao) {}

  /** `null` = nenhuma condição violada. O limite é o menor entre as violadas. */
  conferir(anteriores: readonly BaixaDaParcela[], atual: BaixaDaParcela): EncargosAcimaDoLimite | null {
    const informado = encargosDas([...anteriores, atual]);
    const totalComEncargos = this.semEstaParcela().somar(informado);
    const limites = [this.limiteDaFaixa(totalComEncargos), this.limiteDaTolerancia(anteriores, atual)];
    const [primeiro, segundo] = limites.filter((limite) => limite !== null);
    if (primeiro === undefined) return null;
    const limite = segundo?.menorQue(primeiro) === true ? segundo : primeiro;
    return { limite, informado, excesso: informado.subtrair(limite), totalComEncargos };
  }

  /** Condição violada → 422 `encargos_exigem_aprovacao`, com os valores em `detalhes`. */
  exigir(anteriores: readonly BaixaDaParcela[], atual: BaixaDaParcela): void {
    const acima = this.conferir(anteriores, atual);
    if (acima === null) return;
    throw new ErroRegra('encargos_exigem_aprovacao', {
      limite: acima.limite.paraDecimal(),
      informado: acima.informado.paraDecimal(),
      excesso: acima.excesso.paraDecimal(),
      totalComEncargos: acima.totalComEncargos.paraDecimal(),
    });
  }

  private semEstaParcela(): Dinheiro {
    return this.dados.valorDoTitulo.somar(this.dados.encargosDasOutras);
  }

  /** (a) Um centavo antes da próxima faixa; zero se as outras parcelas já a alcançaram. */
  private limiteDaFaixa(totalComEncargos: Dinheiro): Dinheiro | null {
    const { proxima } = this.dados.faixas;
    if (proxima === null || totalComEncargos.menorQue(proxima)) return null;
    const limite = proxima.subtrair(this.semEstaParcela()).subtrair(UM_CENTAVO);
    return limite.ehNegativo() ? Dinheiro.zero() : limite;
  }

  /** (b) */
  private limiteDaTolerancia(anteriores: readonly BaixaDaParcela[], atual: BaixaDaParcela): Dinheiro | null {
    if (!this.dados.faixas.naFaixa) return null;
    const { limite, excesso } = this.dados.tolerancia.conferir(anteriores, atual);
    return excesso.ehZero() ? null : limite;
  }
}
