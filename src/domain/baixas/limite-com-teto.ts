import type { Dinheiro } from '../valores/dinheiro.js';
import { encargosDas, type BaixaDaParcela } from './baixa-da-parcela.js';
import type { PrincipalNaData } from './baixa-sugerida.js';
import type { EncargosAcimaDoLimite, LimiteDeEncargos } from './limite-de-encargos.js';

/**
 * O limite da parcela com o teto de multa e juros aprovado para ela (D72 a; zero = nenhum). O teto é
 * acumulado, como o limite: vale o maior dos dois, nunca a soma. Acima do teto decide o outro limite, com a
 * exceção do previsto (D70 e).
 */
export class LimiteComTeto implements LimiteDeEncargos {
  constructor(
    private readonly semTeto: LimiteDeEncargos,
    private readonly teto: Dinheiro,
  ) {}

  conferir(anteriores: readonly BaixaDaParcela[], atual: BaixaDaParcela): EncargosAcimaDoLimite | null {
    if (encargosDas([...anteriores, atual]).menorOuIgual(this.teto)) return null;
    const acima = this.semTeto.conferir(anteriores, atual);
    if (acima === null) return null;
    const limite = acima.limite.maiorQue(this.teto) ? acima.limite : this.teto;
    return { ...acima, limite, excesso: acima.informado.subtrair(limite) };
  }

  /** O que resta do teto, se for mais do que o outro limite aceita; sem outro limite, o teto não cria um. */
  maximoPara(anteriores: readonly BaixaDaParcela[], pagamento: PrincipalNaData): Dinheiro | null {
    const semTeto = this.semTeto.maximoPara(anteriores, pagamento);
    if (semTeto === null) return null;
    const restaDoTeto = this.teto.subtrair(encargosDas(anteriores));
    return restaDoTeto.maiorQue(semTeto) ? restaDoTeto : semTeto;
  }
}
