import type { Sentido, TipoDeMovimentacao } from '../baixas/movimentacao.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { Dinheiro } from '../valores/dinheiro.js';
import type { Candidata, GrupoDaCandidata, PessoaDaCandidata } from './candidata.js';

/** Movimentação da conta da linha, ainda não conciliada. */
export interface DadosDaMovimentacao {
  readonly id: string;
  readonly tipo: TipoDeMovimentacao;
  readonly sentido: Sentido;
  readonly valor: Dinheiro;
  readonly dataEfetiva: DataDeNegocio;
  readonly pessoa: PessoaDaCandidata | null;
  /** É a original de um estorno. */
  readonly estornada: boolean;
}

const COM_SINAL: Readonly<Record<Sentido, (valor: Dinheiro) => Dinheiro>> = {
  entrada: (valor) => valor,
  saida: (valor) => Dinheiro.zero().subtrair(valor),
};

export class MovimentacaoCandidata implements Candidata {
  readonly origem = 'movimentacao';
  readonly id: string;
  readonly grupo: GrupoDaCandidata;
  readonly datas: readonly [DataDeNegocio];
  readonly pessoa: PessoaDaCandidata | null;
  readonly sugerivel: boolean;
  readonly aceitaAlta: boolean;
  private readonly valores: readonly Dinheiro[];

  constructor(dados: DadosDaMovimentacao) {
    this.id = dados.id;
    this.grupo = dados.estornada ? 'movimentacao_estornada' : 'movimentacao';
    this.datas = [dados.dataEfetiva];
    this.pessoa = dados.pessoa;
    // D91: o ajuste não tem linha no extrato; se houver, a pessoa liga à mão.
    this.sugerivel = dados.tipo !== 'ajuste_saldo';
    // O estorno pode nunca ter passado no banco: a linha seria um lançamento que ainda falta no livro.
    this.aceitaAlta = !dados.estornada && dados.tipo !== 'estorno';
    this.valores = [COM_SINAL[dados.sentido](dados.valor)];
  }

  valoresEm(): readonly Dinheiro[] {
    return this.valores;
  }
}
