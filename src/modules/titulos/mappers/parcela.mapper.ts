import { acoesDaParcela, type AcaoDaParcelaNoPainel } from '../../../domain/titulos/acoes-da-parcela.js';
import type { StatusDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import { estaVencida } from '../../../domain/titulos/situacao-da-parcela.js';
import type { StatusDoTitulo, TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { AtorDaTransicao } from '../../../domain/estados/tipos.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { DadosDaParcelaNaAgenda } from '../repositories/agenda-de-parcelas.repository.js';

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
  };
  readonly acoesPermitidas: AcaoDaParcelaNoPainel[];
}

/** O que falta baixar; parcela cancelada não deve nada. */
function saldoDa(parcela: DadosDaParcelaNaAgenda): Dinheiro {
  return parcela.status === 'cancelada' ? Dinheiro.zero() : parcela.valor.subtrair(parcela.valorBaixado);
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
      titulo: parcela.titulo,
      acoesPermitidas: acoesDaParcela(situacao, ator),
    };
  }
}
