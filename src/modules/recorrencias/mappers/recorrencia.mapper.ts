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
import { valorAtual } from '../../../domain/recorrencias/valor-vigente.js';
import type { StatusDoTitulo, TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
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
  readonly valorAtual: string;
  readonly bloqueio: { readonly codigo: string; readonly desde: string } | null;
  readonly criadaEm: string;
  readonly versao: number;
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

function encargosParaDto(encargos: EncargosDaRecorrencia): EncargosDaRecorrenciaDto | null {
  if (semEncargos(encargos)) return null;
  return {
    multa: encargos.multa.paraDecimal(),
    jurosAoMes: encargos.jurosAoMes.paraDecimal(),
    desconto: encargos.desconto.paraDecimal(),
    descontoDias: encargos.descontoDias,
  };
}

type Agenda = Pick<
  ResumoDaRecorrenciaDto,
  'inicio' | 'fim' | 'antecedenciaDias' | 'proximaData' | 'gerarEm' | 'valorAtual'
>;

function agendaParaDto(dados: RecorrenciaComValores): Agenda {
  const { proximaData, antecedenciaDias } = dados;
  const aGerar = dados.status === 'ativa' ? proximaData : null;
  return {
    inicio: dados.inicio.paraTexto(),
    fim: dados.fim?.paraTexto() ?? null,
    antecedenciaDias,
    proximaData: proximaData?.paraTexto() ?? null,
    gerarEm: aGerar?.somarDias(-antecedenciaDias).paraTexto() ?? null,
    valorAtual: valorAtual(dados.valores, proximaData).paraDecimal(),
  };
}

/** Campo a campo, nunca a linha do banco. O mesmo para todo papel com `titulos.ver`. */
export class RecorrenciaMapper {
  resumoParaDto(dados: RecorrenciaComValores): ResumoDaRecorrenciaDto {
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
      ...agendaParaDto(dados),
      bloqueio: bloqueio === null ? null : { codigo: bloqueio.codigo, desde: bloqueio.desde.toISOString() },
      criadaEm: dados.criadaEm.toISOString(),
      versao: dados.versao,
    };
  }

  paraDto(dados: RecorrenciaCompleta): RecorrenciaDto {
    return {
      ...this.resumoParaDto(dados),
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

  /** `gerados` traz um além do limite quando há mais. */
  valorAlteradoParaDto(
    dados: RecorrenciaCompleta,
    gerados: readonly TituloGerado[],
    limite: number,
  ): ValorAlteradoDto {
    return {
      recorrencia: this.paraDto(dados),
      titulosGerados: gerados.slice(0, limite).map(({ id, vencimento, valor, status }) => ({
        id,
        vencimento: vencimento.paraTexto(),
        valor: valor.paraDecimal(),
        status,
      })),
      haMais: gerados.length > limite,
    };
  }
}
