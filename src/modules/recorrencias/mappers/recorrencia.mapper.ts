import {
  type AcaoDaRecorrenciaNoPainel,
  acoesDaRecorrencia,
  type VisaoDaRecorrencia,
} from '../../../domain/recorrencias/acoes-da-recorrencia.js';
import type { CompetenciaDaRecorrencia } from '../../../domain/recorrencias/competencia-da-recorrencia.js';
import {
  type EncargosDaRecorrencia,
  semEncargos,
} from '../../../domain/recorrencias/encargos-da-recorrencia.js';
import type {
  IntervaloDaRecorrencia,
  NomeDaFrequencia,
} from '../../../domain/recorrencias/montador-de-frequencia.js';
import type { StatusDaRecorrencia } from '../../../domain/recorrencias/recorrencia.maquina.js';
import { dataDoProximoTitulo } from '../../../domain/recorrencias/decisao-da-proxima-data.js';
import { valorAtual } from '../../../domain/recorrencias/valor-vigente.js';
import type { StatusDoTitulo, TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { TituloGerado } from '../repositories/recorrencia-geracoes.repository.js';
import type { RecorrenciaCompleta, RecorrenciaComValores } from '../services/leitura-de-recorrencias.js';

export interface EncargosDaRecorrenciaDto {
  readonly multa: string;
  readonly jurosAoMes: string;
  readonly desconto: string;
  readonly descontoDias: number | null;
}

/** Uma recorrência na lista (`GET /recorrencias`). Dinheiro e percentual em string decimal. */
export interface ResumoDaRecorrenciaDto {
  readonly id: string;
  readonly tipo: TipoDoTitulo;
  readonly status: StatusDaRecorrencia;
  readonly pessoa: { readonly id: string; readonly nome: string };
  readonly descricao: string;
  readonly contaPrevistaId: string | null;
  readonly competencia: CompetenciaDaRecorrencia;
  readonly encargos: EncargosDaRecorrenciaDto | null;
  readonly frequencia: NomeDaFrequencia;
  readonly intervalo: IntervaloDaRecorrencia | null;
  readonly diaDeReferencia: number | null;
  readonly inicio: string;
  readonly fim: string | null;
  readonly ocorrenciasMax: number | null;
  readonly ocorrenciasGeradas: number;
  readonly antecedenciaDias: number;
  readonly proximaData: string | null;
  readonly gerarEm: string | null;
  readonly valorAtual: string | null;
  readonly bloqueio: { readonly codigo: string; readonly desde: string } | null;
  readonly criadaEm: string;
  readonly versao: number;
  readonly acoesPermitidas: readonly AcaoDaRecorrenciaNoPainel[];
}

export interface LinhaDoRateioDaRecorrenciaDto {
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
  readonly percentual: string;
}

export interface ValorDaRecorrenciaDto {
  readonly id: string;
  readonly valor: string;
  readonly vigenteDesde: string;
}

/** A recorrência completa (criar, ver, editar e corrigir o valor). */
export interface RecorrenciaDto extends ResumoDaRecorrenciaDto {
  readonly rateio: readonly LinhaDoRateioDaRecorrenciaDto[];
  readonly valores: readonly ValorDaRecorrenciaDto[];
}

export interface TituloGeradoDto {
  readonly id: string;
  readonly vencimento: string;
  readonly valor: string;
  readonly status: StatusDoTitulo;
}

/** `POST /recorrencias/:id/valores`: os títulos já gerados no período do valor ficam como estão (D117 f). */
export interface ValorAlteradoDto {
  readonly recorrencia: RecorrenciaDto;
  readonly titulosGerados: readonly TituloGeradoDto[];
  readonly haMais: boolean;
}

/** `POST /recorrencias/:id/retomar`: as datas que venceram na pausa e não serão geradas. */
export interface RecorrenciaRetomadaDto {
  readonly recorrencia: RecorrenciaDto;
  readonly datasPuladas: readonly string[];
  readonly haMais: boolean;
}

/** `datas` traz uma além do limite quando há mais. */
export interface DatasPuladas {
  readonly datas: readonly DataDeNegocio[];
  readonly limite: number;
}

/** Idem. */
export interface TitulosGerados {
  readonly gerados: readonly TituloGerado[];
  readonly limite: number;
}

function encargosParaDto(encargos: EncargosDaRecorrencia): EncargosDaRecorrenciaDto | null {
  if (semEncargos(encargos)) return null;
  return {
    multa: encargos.multa.paraDecimal(),
    jurosAoMes: encargos.jurosAoMes.paraDecimal(),
    desconto: encargos.desconto.paraDecimal(),
    descontoDias: encargos.descontoDias,
  };
}

const textoDa = (data: DataDeNegocio | null): string | null => data?.paraTexto() ?? null;

type Agenda = Pick<
  ResumoDaRecorrenciaDto,
  'inicio' | 'fim' | 'antecedenciaDias' | 'proximaData' | 'gerarEm' | 'valorAtual'
>;

function agendaParaDto(dados: RecorrenciaComValores, hoje: DataDeNegocio): Agenda {
  const { proximaData, antecedenciaDias } = dados;
  const aGerar = dados.status === 'ativa' ? proximaData : null;
  return {
    inicio: dados.inicio.paraTexto(),
    fim: textoDa(dados.fim),
    antecedenciaDias,
    proximaData: textoDa(proximaData),
    gerarEm: textoDa(aGerar?.somarDias(-antecedenciaDias) ?? null),
    valorAtual: valorAtual(dados.valores, dataDoProximoTitulo(dados, hoje))?.paraDecimal() ?? null,
  };
}

/** Campo a campo, nunca a linha do banco. Os dados são os mesmos para todo papel; as ações, de quem vê. */
export class RecorrenciaMapper {
  resumoParaDto(dados: RecorrenciaComValores, visao: VisaoDaRecorrencia): ResumoDaRecorrenciaDto {
    const { bloqueio } = dados;
    return {
      id: dados.id,
      tipo: dados.tipo,
      status: dados.status,
      pessoa: dados.pessoa,
      descricao: dados.descricao,
      contaPrevistaId: dados.contaPrevistaId,
      competencia: dados.competencia,
      encargos: encargosParaDto(dados.encargos),
      frequencia: dados.frequencia,
      intervalo: dados.intervalo,
      diaDeReferencia: dados.diaDeReferencia,
      ocorrenciasMax: dados.ocorrenciasMax,
      ocorrenciasGeradas: dados.ocorrenciasGeradas,
      ...agendaParaDto(dados, visao.hoje),
      bloqueio: bloqueio === null ? null : { codigo: bloqueio.codigo, desde: bloqueio.desde.toISOString() },
      criadaEm: dados.criadaEm.toISOString(),
      versao: dados.versao,
      acoesPermitidas: acoesDaRecorrencia(dados, visao),
    };
  }

  paraDto(dados: RecorrenciaCompleta, visao: VisaoDaRecorrencia): RecorrenciaDto {
    return {
      ...this.resumoParaDto(dados, visao),
      rateio: dados.rateio.map((linha) => ({
        categoriaId: linha.categoriaId,
        centroDeCustoId: linha.centroDeCustoId,
        percentual: linha.percentual.paraDecimal(),
      })),
      valores: dados.valores.map(({ id, valor, vigenteDesde }) => ({
        id,
        valor: valor.paraDecimal(),
        vigenteDesde: vigenteDesde.paraTexto(),
      })),
    };
  }

  tituloGeradoParaDto({ id, vencimento, valor, status }: TituloGerado): TituloGeradoDto {
    return { id, vencimento: vencimento.paraTexto(), valor: valor.paraDecimal(), status };
  }

  valorAlteradoParaDto(
    dados: RecorrenciaCompleta,
    { gerados, limite }: TitulosGerados,
    visao: VisaoDaRecorrencia,
  ): ValorAlteradoDto {
    return {
      recorrencia: this.paraDto(dados, visao),
      titulosGerados: gerados.slice(0, limite).map((gerado) => this.tituloGeradoParaDto(gerado)),
      haMais: gerados.length > limite,
    };
  }

  retomadaParaDto(
    dados: RecorrenciaCompleta,
    { datas, limite }: DatasPuladas,
    visao: VisaoDaRecorrencia,
  ): RecorrenciaRetomadaDto {
    return {
      recorrencia: this.paraDto(dados, visao),
      datasPuladas: datas.slice(0, limite).map((data) => data.paraTexto()),
      haMais: datas.length > limite,
    };
  }
}
