import { valorPagoDa } from '../../../domain/baixas/baixa.js';
import { encargosSugeridos } from '../../../domain/baixas/baixa-sugerida.js';
import type { Sentido, TipoDeMovimentacao } from '../../../domain/baixas/movimentacao.js';
import { saldoDaParcela } from '../../../domain/baixas/saldo-da-parcela.js';
import type { Candidata, LinhaPendente } from '../../../domain/conciliacao/candidata.js';
import type { CriteriosDeConciliacao } from '../../../domain/conciliacao/criterios-de-conciliacao.js';
import { type MotivosDaSugestao, motivosDa } from '../../../domain/conciliacao/motivos-da-sugestao.js';
import type { Confianca, Sugestao } from '../../../domain/conciliacao/pontuador-de-conciliacao.js';
import type { TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { MovimentacaoAConciliar } from '../../movimentacoes/services/livro-a-conciliar.service.js';
import type { ParcelaAConciliar } from '../../titulos/services/parcelas-a-conciliar.service.js';

interface NomeadoDto {
  readonly id: string;
  readonly nome: string;
}

export interface MovimentacaoSugeridaDto {
  readonly dataEfetiva: string;
  readonly tipo: TipoDeMovimentacao;
  readonly sentido: Sentido;
  readonly valor: string;
  readonly descricao: string;
  readonly estornada: boolean;
  readonly pessoa: NomeadoDto | null;
}

export interface ParcelaSugeridaDto {
  readonly numero: number;
  readonly vencimento: string;
  readonly dataProgramada: string | null;
  readonly saldo: string;
  readonly valorNaData: string;
  readonly titulo: {
    readonly id: string;
    readonly tipo: TipoDoTitulo;
    readonly descricao: string;
    readonly documentoNumero: string | null;
  };
  readonly pessoa: NomeadoDto;
}

export interface SugestaoDto {
  readonly tipo: Candidata['origem'];
  readonly id: string;
  readonly pontos: number;
  readonly confianca: Confianca;
  readonly motivos: MotivosDaSugestao;
  readonly movimentacao: MovimentacaoSugeridaDto | null;
  readonly parcela: ParcelaSugeridaDto | null;
}

export interface LinhaComSugestoesDto {
  readonly linha: {
    readonly id: string;
    readonly data: string;
    readonly valor: string;
    readonly descricao: string;
  };
  readonly candidatasDemais: boolean;
  readonly sugestoes: readonly SugestaoDto[];
}

/** De onde vêm os dados de cada candidata. */
export interface DadosDasCandidatas {
  readonly movimentacoes: readonly MovimentacaoAConciliar[];
  readonly parcelas: readonly ParcelaAConciliar[];
}

/** Só id e nome: documento, Pix e banco não saem daqui (D85 l). */
const nomeado = ({ id, nome }: NomeadoDto): NomeadoDto => ({ id, nome });

const linhaParaDto = ({ id, data, valor, descricao }: LinhaPendente): LinhaComSugestoesDto['linha'] => ({
  id,
  data: data.paraTexto(),
  valor: valor.paraDecimal(),
  descricao,
});

const movimentacaoParaDto = (dados: MovimentacaoAConciliar): MovimentacaoSugeridaDto => ({
  dataEfetiva: dados.dataEfetiva.paraTexto(),
  tipo: dados.tipo,
  sentido: dados.sentido,
  valor: dados.valor.paraDecimal(),
  descricao: dados.descricao,
  estornada: dados.estornada,
  pessoa: dados.pessoa === null ? null : nomeado(dados.pessoa),
});

function parcelaParaDto(dados: ParcelaAConciliar, data: DataDeNegocio): ParcelaSugeridaDto {
  const { id, tipo, descricao, documentoNumero } = dados.titulo;
  const principal = saldoDaParcela(dados);
  const encargos = encargosSugeridos(dados, { principal, data });
  return {
    numero: dados.numero,
    vencimento: dados.vencimento.paraTexto(),
    dataProgramada: dados.dataProgramada?.paraTexto() ?? null,
    saldo: principal.paraDecimal(),
    valorNaData: valorPagoDa({ principal, ...encargos }).paraDecimal(),
    titulo: { id, tipo, descricao, documentoNumero },
    pessoa: nomeado(dados.pessoa),
  };
}

/** Uma linha do extrato com o que pode ser dela, campo a campo. */
export class SugestaoMapper {
  constructor(private readonly criterios: Pick<CriteriosDeConciliacao, 'valor' | 'data'>) {}

  paraDto(
    linha: LinhaPendente,
    sugestoes: readonly Sugestao[],
    dados: DadosDasCandidatas,
  ): LinhaComSugestoesDto {
    return {
      linha: linhaParaDto(linha),
      candidatasDemais: false,
      sugestoes: sugestoes.map((sugestao) => this.sugestaoParaDto(linha, sugestao, dados)),
    };
  }

  /** A linha sem candidata, ou com candidatas demais para comparar. */
  semSugestoes(linha: LinhaPendente, candidatasDemais: boolean): LinhaComSugestoesDto {
    return { linha: linhaParaDto(linha), candidatasDemais, sugestoes: [] };
  }

  private sugestaoParaDto(
    linha: LinhaPendente,
    sugestao: Sugestao,
    { movimentacoes, parcelas }: DadosDasCandidatas,
  ): SugestaoDto {
    const { id, origem } = sugestao.candidata;
    const movimentacao = movimentacoes.find((uma) => uma.id === id);
    const parcela = parcelas.find((uma) => uma.id === id);
    return {
      tipo: origem,
      id,
      pontos: sugestao.pontos,
      confianca: sugestao.confianca,
      motivos: motivosDa(sugestao, linha, this.criterios),
      movimentacao: movimentacao === undefined ? null : movimentacaoParaDto(movimentacao),
      parcela: parcela === undefined ? null : parcelaParaDto(parcela, linha.data),
    };
  }
}
