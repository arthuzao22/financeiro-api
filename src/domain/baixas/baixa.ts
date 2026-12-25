import { ErroRegra } from '../../shared/errors/index.js';
import type { Encargos } from '../titulos/regra-de-encargos.js';
import {
  situacaoApos,
  type PrincipalDaParcela,
  type SituacaoDoPrincipal,
} from '../titulos/situacao-da-parcela.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import { exigirDataEfetiva } from './data-efetiva.js';

/** O que o usuário informa: quanto andou na conta e quanto disso é encargo ou foi abatido. */
export interface PagamentoInformado {
  readonly valorPago: Dinheiro;
  readonly encargos: Encargos;
  readonly data: DataDeNegocio;
}

/** Como o valor pago se divide numa parcela (`movimentacao_alocacoes`). */
export interface Alocacao extends Encargos {
  readonly principal: Dinheiro;
}

/** O inverso da conta da RN-13: o que a alocação tirou da conta (ou pôs nela). */
export const valorPagoDa = ({ principal, multa, juros, desconto }: Alocacao): Dinheiro =>
  principal.somar(multa).somar(juros).subtrair(desconto);

interface DadosDaBaixa extends PrincipalDaParcela {
  readonly alocacao: Alocacao;
  readonly valorPago: Dinheiro;
  readonly data: DataDeNegocio;
}

/**
 * Baixa de uma parcela (RN-13): principal = valor pago − juros − multa + desconto. Só o principal
 * abate a parcela. Os dois tipos de título usam a mesma conta. Imutável e pura; recusas → 422.
 */
export class Baixa {
  readonly alocacao: Alocacao;
  readonly valorPago: Dinheiro;
  readonly data: DataDeNegocio;
  /** Principal baixado da parcela, já com esta baixa. */
  readonly valorBaixado: Dinheiro;
  readonly situacao: SituacaoDoPrincipal;

  private constructor(dados: DadosDaBaixa) {
    this.alocacao = dados.alocacao;
    this.valorPago = dados.valorPago;
    this.data = dados.data;
    this.valorBaixado = dados.valorBaixado;
    this.situacao = situacaoApos(dados);
  }

  /**
   * Recusa, nesta ordem: `data_efetiva_futura`; `baixa_sem_principal` (não há pagamento só de encargos);
   * `desconto_acima_do_principal` (o desconto não quita a parcela sozinho); `baixa_acima_do_saldo` com
   * `detalhes.saldo` (0% de tolerância no principal, D69 a). Encargo diferente do sugerido é ajuste, não
   * recusa (P-05).
   */
  static registrar(parcela: PrincipalDaParcela, pagamento: PagamentoInformado, hoje: DataDeNegocio): Baixa {
    Baixa.exigirSemSinal(pagamento);
    const { valorPago, encargos, data } = pagamento;
    exigirDataEfetiva(data, hoje);
    const { multa, juros, desconto } = encargos;
    const principal = valorPago.subtrair(juros).subtrair(multa).somar(desconto);
    Baixa.conferir(principal, desconto, parcela);
    const valorBaixado = parcela.valorBaixado.somar(principal);
    const alocacao = { principal, multa, juros, desconto };
    return new Baixa({ alocacao, valorPago, data, valorBaixado, valor: parcela.valor });
  }

  private static conferir(principal: Dinheiro, desconto: Dinheiro, parcela: PrincipalDaParcela): void {
    if (principal.ehZero() || principal.ehNegativo()) throw new ErroRegra('baixa_sem_principal');
    if (desconto.maiorOuIgual(principal)) throw new ErroRegra('desconto_acima_do_principal');
    const saldo = parcela.valor.subtrair(parcela.valorBaixado);
    if (principal.maiorQue(saldo)) {
      throw new ErroRegra('baixa_acima_do_saldo', { saldo: saldo.paraDecimal() });
    }
  }

  /** O validator já recusou o sinal: aqui é erro de programação (500). */
  private static exigirSemSinal({ valorPago, encargos }: PagamentoInformado): void {
    const valores = [valorPago, encargos.multa, encargos.juros, encargos.desconto];
    if (valores.some((valor) => valor.ehNegativo())) throw new Error('Baixa.registrar: valor negativo.');
  }
}
