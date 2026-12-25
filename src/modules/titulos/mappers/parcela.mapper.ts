import { acoesDaParcela, type AcaoDaParcelaNoPainel } from '../../../domain/titulos/acoes-da-parcela.js';
import { cadastroAlterado } from '../../../domain/titulos/aviso-de-cadastro.js';
import type { StatusDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import { estaVencida } from '../../../domain/titulos/situacao-da-parcela.js';
import type { StatusDoTitulo, TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { AtorDaTransicao } from '../../../domain/estados/tipos.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type {
  DadosDaParcelaNaAgenda,
  TituloDaParcela,
} from '../repositories/agenda-de-parcelas.repository.js';

/** Uma parcela na agenda (`GET /parcelas`), com o essencial do título e as ações (D55 j, S6.4b). */
export interface ParcelaDaAgendaDto {
  readonly id: string;
  readonly numero: number;
  readonly valor: string;
  readonly valorBaixado: string;
  readonly saldo: string;
  readonly vencimento: string;
  readonly vencida: boolean;
  readonly dataProgramada: string | null;
  readonly dataPrevista: string;
  readonly contaPrevistaId: string | null;
  readonly status: StatusDaParcela;
  readonly versao: number;
  readonly titulo: {
    readonly id: string;
    readonly tipo: TipoDoTitulo;
    readonly status: StatusDoTitulo;
    readonly descricao: string;
    readonly documentoNumero: string | null;
    readonly pessoa: { readonly id: string; readonly nome: string };
    readonly quantidadeDeParcelas: number;
    readonly cadastroAlterado: boolean;
  };
  readonly acoesPermitidas: AcaoDaParcelaNoPainel[];
}

/** O que falta baixar; parcela cancelada não deve nada. */
function saldoDa(parcela: DadosDaParcelaNaAgenda): Dinheiro {
  return parcela.status === 'cancelada' ? Dinheiro.zero() : parcela.valor.subtrair(parcela.valorBaixado);
}

/** O aviso (D79) é do título, igual ao do detalhe: sai também na parcela já liquidada do título aberto. */
function tituloParaDto(titulo: TituloDaParcela): ParcelaDaAgendaDto['titulo'] {
  return {
    id: titulo.id,
    tipo: titulo.tipo,
    status: titulo.status,
    descricao: titulo.descricao,
    documentoNumero: titulo.documentoNumero,
    pessoa: titulo.pessoa,
    quantidadeDeParcelas: titulo.quantidadeDeParcelas,
    cadastroAlterado: cadastroAlterado({ ...titulo, dadosMudaram: titulo.dadosDePagamentoMudaram }),
  };
}

/** Campo a campo. `hoje` (fuso da empresa) decide a vencida; o ator, as ações. */
export class ParcelaMapper {
  paraDto(parcela: DadosDaParcelaNaAgenda, hoje: DataDeNegocio, ator: AtorDaTransicao): ParcelaDaAgendaDto {
    const { tipo: tipoDoTitulo, status: statusDoTitulo } = parcela.titulo;
    const situacao = { statusDaParcela: parcela.status, tipoDoTitulo, statusDoTitulo };
    return {
      id: parcela.id,
      numero: parcela.numero,
      valor: parcela.valor.paraDecimal(),
      valorBaixado: parcela.valorBaixado.paraDecimal(),
      saldo: saldoDa(parcela).paraDecimal(),
      vencimento: parcela.vencimento.paraTexto(),
      vencida: estaVencida(parcela, hoje),
      dataProgramada: parcela.dataProgramada?.paraTexto() ?? null,
      dataPrevista: (parcela.dataProgramada ?? parcela.vencimento).paraTexto(),
      contaPrevistaId: parcela.contaPrevistaId,
      status: parcela.status,
      versao: parcela.versao,
      titulo: tituloParaDto(parcela.titulo),
      acoesPermitidas: acoesDaParcela(situacao, ator),
    };
  }
}
