import type { FaixasDoTitulo } from '../aprovacoes/faixas-de-aprovacao.js';
import { Dinheiro } from '../valores/dinheiro.js';
import { encargosDas, type BaixaDaParcela } from './baixa-da-parcela.js';
import type { PrincipalNaData } from './baixa-sugerida.js';
import type { EncargosDasOutras } from './encargos-das-outras.js';
import type { EncargosAcimaDoLimite, LimiteDeEncargos } from './limite-de-encargos.js';
import type { ToleranciaDeBaixa } from './tolerancia-de-baixa.js';

const UM = 1n;
const UM_CENTAVO = Dinheiro.deCentavos(UM);

export interface DadosDoLimiteSemAprovacao {
  /** Soma das parcelas não canceladas. */
  readonly valorDoTitulo: Dinheiro;
  /** Multa e juros das baixas não estornadas das outras parcelas. */
  readonly encargosDasOutras: EncargosDasOutras;
  readonly faixas: FaixasDoTitulo;
  readonly tolerancia: ToleranciaDeBaixa;
}

/**
 * Até quanto de multa e juros se paga num título a pagar que não passou por aprovação (D75). Só para baixa
 * com encargo: sem ele, quem chama nem confere. Duas condições: (a) o valor do título com os encargos não
 * alcança a próxima faixa de aprovação, sem contar os das outras parcelas cobertos por um teto (D77 h);
 * (b) no título que já está na faixa, vale a tolerância da D69.
 */
export class LimiteSemAprovacao implements LimiteDeEncargos {
  constructor(private readonly dados: DadosDoLimiteSemAprovacao) {}

  /** `null` = nenhuma condição violada. O limite é o menor entre as violadas. */
  conferir(anteriores: readonly BaixaDaParcela[], atual: BaixaDaParcela): EncargosAcimaDoLimite | null {
    const informado = encargosDas([...anteriores, atual]);
    const limites = [this.limiteDaFaixa(informado), this.limiteDaTolerancia(anteriores, atual)];
    const [primeiro, segundo] = limites.filter((limite) => limite !== null);
    if (primeiro === undefined) return null;
    const limite = segundo?.menorQue(primeiro) === true ? segundo : primeiro;
    const { cobertos } = this.dados.encargosDasOutras;
    const totalComEncargos = this.semEstaParcela().somar(cobertos).somar(informado);
    const excesso = informado.subtrair(limite);
    return { codigo: 'encargos_exigem_aprovacao', limite, informado, excesso, totalComEncargos };
  }

  /** O menor entre o que resta da faixa e, no título que já está nela, o que a tolerância aceita. */
  maximoPara(anteriores: readonly BaixaDaParcela[], pagamento: PrincipalNaData): Dinheiro | null {
    const { faixas, tolerancia } = this.dados;
    const daFaixa = this.restaDaFaixa(encargosDas(anteriores));
    if (!faixas.naFaixa) return daFaixa;
    const daTolerancia = tolerancia.maximoPara(anteriores, pagamento);
    return daFaixa?.menorQue(daTolerancia) === true ? daFaixa : daTolerancia;
  }

  /** O que o resto do título ocupa da faixa. */
  private semEstaParcela(): Dinheiro {
    return this.dados.valorDoTitulo.somar(this.dados.encargosDasOutras.contam);
  }

  /** (a) Um centavo antes da próxima faixa; zero se as outras parcelas já a alcançaram. */
  private limiteDaFaixa(informado: Dinheiro): Dinheiro | null {
    const { proxima } = this.dados.faixas;
    const semEstaParcela = this.semEstaParcela();
    if (proxima === null || semEstaParcela.somar(informado).menorQue(proxima)) return null;
    return this.ateAntesDe(proxima, Dinheiro.zero());
  }

  /** Quanto ainda cabe antes da próxima faixa, descontado o já pago nesta parcela; `null` = não há outra. */
  private restaDaFaixa(pagos: Dinheiro): Dinheiro | null {
    const { proxima } = this.dados.faixas;
    return proxima === null ? null : this.ateAntesDe(proxima, pagos);
  }

  /** Um centavo antes de `proxima`, com o resto do título e `pagos`; nunca negativo. */
  private ateAntesDe(proxima: Dinheiro, pagos: Dinheiro): Dinheiro {
    const resta = proxima.subtrair(this.semEstaParcela()).subtrair(pagos).subtrair(UM_CENTAVO);
    return resta.ehNegativo() ? Dinheiro.zero() : resta;
  }

  /** (b) */
  private limiteDaTolerancia(anteriores: readonly BaixaDaParcela[], atual: BaixaDaParcela): Dinheiro | null {
    if (!this.dados.faixas.naFaixa) return null;
    const { limite, excesso } = this.dados.tolerancia.conferir(anteriores, atual);
    return excesso.ehZero() ? null : limite;
  }
}
