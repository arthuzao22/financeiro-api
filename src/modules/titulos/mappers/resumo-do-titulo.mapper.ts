import type { Ator } from '../../../domain/permissoes/ator.js';
import { acoesDoTitulo, type AcaoDoTituloNoPainel } from '../../../domain/titulos/acoes-do-titulo.js';
import { cadastroAlterado } from '../../../domain/titulos/aviso-de-cadastro.js';
import type { StatusDoTitulo, TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type {
  DadosDoResumo,
  TotaisDoTipo,
  TotaisPorTipo,
} from '../repositories/listagem-de-titulos.repository.js';

/** Um título na lista (`GET /titulos`): números do título inteiro, dinheiro em string decimal. */
export interface ResumoDoTituloDto {
  readonly id: string;
  readonly tipo: TipoDoTitulo;
  readonly status: StatusDoTitulo;
  readonly pessoa: { readonly id: string; readonly nome: string };
  readonly descricao: string;
  readonly documentoNumero: string | null;
  readonly competencia: string;
  readonly valorTotal: string;
  readonly valorBaixado: string;
  readonly saldo: string;
  readonly quantidadeDeParcelas: number;
  readonly parcelasLiquidadas: number;
  readonly proximoVencimento: string | null;
  readonly vencido: boolean;
  readonly cadastroAlterado: boolean;
  readonly criadoEm: string;
  readonly versao: number;
  readonly acoesPermitidas: readonly AcaoDoTituloNoPainel[];
}

export interface TotaisDoTipoDto {
  readonly quantidade: number;
  readonly valorTotal: string;
  readonly valorBaixado: string;
  readonly saldo: string;
  readonly saldoVencido: string;
}

/** `GET /titulos/totais`: a pagar e a receber separados (D53 h). */
export interface TotaisDosTitulosDto {
  readonly pagar: TotaisDoTipoDto;
  readonly receber: TotaisDoTipoDto;
}

const ZERO: TotaisDoTipo = {
  quantidade: 0,
  valorTotal: Dinheiro.zero(),
  valorBaixado: Dinheiro.zero(),
  saldo: Dinheiro.zero(),
  saldoVencido: Dinheiro.zero(),
};

function totaisDoTipoParaDto(totais: TotaisDoTipo | undefined): TotaisDoTipoDto {
  const { quantidade, valorTotal, valorBaixado, saldo, saldoVencido } = totais ?? ZERO;
  return {
    quantidade,
    valorTotal: valorTotal.paraDecimal(),
    valorBaixado: valorBaixado.paraDecimal(),
    saldo: saldo.paraDecimal(),
    saldoVencido: saldoVencido.paraDecimal(),
  };
}

/** Campo a campo. O DTO é o mesmo para todo papel com `titulos.ver`; só `acoesPermitidas` varia (D53 k). */
export class ResumoDoTituloMapper {
  paraDto(dados: DadosDoResumo, ator: Ator): ResumoDoTituloDto {
    return {
      id: dados.id,
      tipo: dados.tipo,
      status: dados.status,
      pessoa: dados.pessoa,
      descricao: dados.descricao,
      documentoNumero: dados.documentoNumero,
      competencia: dados.competencia.paraTexto(),
      valorTotal: dados.valorTotal.paraDecimal(),
      valorBaixado: dados.valorBaixado.paraDecimal(),
      saldo: dados.saldo.paraDecimal(),
      quantidadeDeParcelas: dados.quantidadeDeParcelas,
      parcelasLiquidadas: dados.parcelasLiquidadas,
      proximoVencimento: dados.proximoVencimento?.paraTexto() ?? null,
      vencido: dados.vencido,
      cadastroAlterado: cadastroAlterado({ ...dados, dadosMudaram: dados.dadosDePagamentoMudaram }),
      criadoEm: dados.criadoEm.toISOString(),
      versao: dados.versao,
      acoesPermitidas: acoesDoTitulo({ status: dados.status, temBaixas: !dados.valorBaixado.ehZero() }, ator),
    };
  }

  /** O tipo sem título sai zerado. */
  totaisParaDto(totais: TotaisPorTipo): TotaisDosTitulosDto {
    return { pagar: totaisDoTipoParaDto(totais.pagar), receber: totaisDoTipoParaDto(totais.receber) };
  }
}
