import { valorPagoDa } from '../baixas/baixa.js';
import { comSinal, type Sentido } from '../baixas/movimentacao.js';
import type { Encargos } from '../titulos/regra-de-encargos.js';
import type { TipoDoTitulo } from '../titulos/titulo.maquina.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import type { Candidata, PessoaDaCandidata } from './candidata.js';

/** De onde sai o valor que a parcela teria no extrato. */
export interface ValorDaParcela {
  readonly tipo: TipoDoTitulo;
  readonly saldoDoPrincipal: Dinheiro;
  /** Os encargos de quitar o saldo nesta data (`encargosSugeridos`). */
  readonly encargosEm: (data: DataDeNegocio) => Encargos;
}

/** Parcela que aceita baixa. */
export interface DadosDaParcela extends ValorDaParcela {
  readonly id: string;
  readonly dataProgramada: DataDeNegocio | null;
  readonly vencimento: DataDeNegocio;
  readonly pessoa: PessoaDaCandidata;
}

const SENTIDO: Readonly<Record<TipoDoTitulo, Sentido>> = { receber: 'entrada', pagar: 'saida' };

/** O sugerido naquele dia, com multa, juros e desconto, ou só o principal em aberto. Com sinal. */
export function valoresDaParcela(
  { tipo, saldoDoPrincipal: principal, encargosEm }: ValorDaParcela,
  data: DataDeNegocio,
): readonly Dinheiro[] {
  const sentido = SENTIDO[tipo];
  return [valorPagoDa({ principal, ...encargosEm(data) }), principal].map((valor) =>
    comSinal({ sentido, valor }),
  );
}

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

  valoresEm(data: DataDeNegocio): readonly Dinheiro[] {
    return valoresDaParcela(this.dados, data);
  }
}
