import { valorPagoDa } from '../baixas/baixa.js';
import type { Encargos } from '../titulos/regra-de-encargos.js';
import type { TipoDoTitulo } from '../titulos/titulo.maquina.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { Dinheiro } from '../valores/dinheiro.js';
import type { Candidata, PessoaDaCandidata } from './candidata.js';

/** Parcela que aceita baixa. */
export interface DadosDaParcela {
  readonly id: string;
  readonly tipo: TipoDoTitulo;
  readonly saldoDoPrincipal: Dinheiro;
  /** Os encargos de quitar o saldo nesta data (`encargosSugeridos`). */
  readonly encargosEm: (data: DataDeNegocio) => Encargos;
  readonly dataProgramada: DataDeNegocio | null;
  readonly vencimento: DataDeNegocio;
  readonly pessoa: PessoaDaCandidata;
}

const COM_SINAL: Readonly<Record<TipoDoTitulo, (valor: Dinheiro) => Dinheiro>> = {
  receber: (valor) => valor,
  pagar: (valor) => Dinheiro.zero().subtrair(valor),
};

/** Aceitar uma parcela cria a baixa: ela nunca chega a confiança alta nem ao aceite em lote. */
export class ParcelaCandidata implements Candidata {
  readonly origem = 'parcela';
  readonly grupo = 'parcela';
  readonly sugerivel = true;
  readonly aceitaAlta = false;
  readonly id: string;
  readonly datas: readonly [DataDeNegocio, ...DataDeNegocio[]];
  readonly pessoa: PessoaDaCandidata;

  constructor(private readonly dados: DadosDaParcela) {
    const { vencimento, dataProgramada } = dados;
    this.id = dados.id;
    this.datas = dataProgramada === null ? [vencimento] : [dataProgramada, vencimento];
    this.pessoa = dados.pessoa;
  }

  /** O sugerido naquele dia, com multa, juros e desconto, ou só o principal em aberto. */
  valoresEm(data: DataDeNegocio): readonly Dinheiro[] {
    const { tipo, saldoDoPrincipal: principal, encargosEm } = this.dados;
    return [valorPagoDa({ principal, ...encargosEm(data) }), principal].map(COM_SINAL[tipo]);
  }
}
