import type { LinhaPorPercentual } from '../titulos/rateio.js';
import type { TipoDoTitulo } from '../titulos/titulo.maquina.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { CompetenciaDaRecorrencia } from './competencia-da-recorrencia.js';
import {
  encargosAGravar,
  type EncargosDaRecorrencia,
  type EncargosPedidos,
} from './encargos-da-recorrencia.js';
import type { CamposDaRecorrencia } from './gerador-de-datas.js';
import type { ValorComVigencia } from './valor-vigente.js';

/** Tudo o que a edição pode mudar (D118 a): o tipo nunca muda, e o valor tem rota própria. */
export interface CamposEditaveis extends CamposDaRecorrencia {
  readonly pessoaId: string;
  readonly descricao: string;
  readonly contaPrevistaId: string | null;
  readonly competencia: CompetenciaDaRecorrencia;
  readonly rateio: readonly LinhaPorPercentual[];
  readonly encargos: EncargosDaRecorrencia;
  readonly antecedenciaDias: number;
}
export type CampoEditavel = keyof CamposEditaveis;

/** A recorrência como gravada. */
export interface RecorrenciaEmEdicao extends Omit<CamposEditaveis, 'pessoaId'> {
  readonly tipo: TipoDoTitulo;
  readonly pessoa: { readonly id: string };
  /** Nula só na cancelada e na encerrada, que não se editam. */
  readonly proximaData: DataDeNegocio | null;
  readonly ocorrenciasGeradas: number;
  /** Por vigência. */
  readonly valores: readonly ValorComVigencia[];
}

/** Ausente não muda; nulo tira. */
export type PedidoDeEdicaoDaRecorrencia = {
  readonly [C in Exclude<CampoEditavel, 'encargos'>]?: CamposEditaveis[C] | undefined;
} & { readonly encargos?: EncargosPedidos | null | undefined };

/** Nulo é pedido: tira o campo. */
function ouAtual<T>(pedido: T | undefined, atual: T): T {
  if (pedido === undefined) return atual;
  return pedido;
}

export function camposAtuais({ pessoa, ...atual }: RecorrenciaEmEdicao): CamposEditaveis {
  return { ...atual, pessoaId: pessoa.id };
}

/** Como a recorrência fica: os campos pedidos por cima dos atuais. */
export function camposFinais(atual: CamposEditaveis, pedido: PedidoDeEdicaoDaRecorrencia): CamposEditaveis {
  return {
    pessoaId: ouAtual(pedido.pessoaId, atual.pessoaId),
    descricao: ouAtual(pedido.descricao, atual.descricao),
    contaPrevistaId: ouAtual(pedido.contaPrevistaId, atual.contaPrevistaId),
    competencia: ouAtual(pedido.competencia, atual.competencia),
    rateio: ouAtual(pedido.rateio, atual.rateio),
    encargos: pedido.encargos === undefined ? atual.encargos : encargosAGravar(pedido.encargos),
    frequencia: ouAtual(pedido.frequencia, atual.frequencia),
    intervalo: ouAtual(pedido.intervalo, atual.intervalo),
    diaDeReferencia: ouAtual(pedido.diaDeReferencia, atual.diaDeReferencia),
    inicio: ouAtual(pedido.inicio, atual.inicio),
    fim: ouAtual(pedido.fim, atual.fim),
    ocorrenciasMax: ouAtual(pedido.ocorrenciasMax, atual.ocorrenciasMax),
    antecedenciaDias: ouAtual(pedido.antecedenciaDias, atual.antecedenciaDias),
  };
}

type Comparavel = string | number | null | readonly (string | number | null)[];

/**
 * O conteúdo de cada campo, para comparar valores e não objetos. A ordem das linhas do rateio conta, como no
 * título: a última leva o resto da divisão em centavos.
 */
const CONTEUDO: Readonly<Record<CampoEditavel, (campos: CamposEditaveis) => Comparavel>> = {
  pessoaId: ({ pessoaId }) => pessoaId,
  descricao: ({ descricao }) => descricao,
  contaPrevistaId: ({ contaPrevistaId }) => contaPrevistaId,
  competencia: ({ competencia }) => competencia,
  rateio: ({ rateio }) =>
    rateio.flatMap((linha) => [linha.categoriaId, linha.centroDeCustoId, linha.percentual.paraDecimal()]),
  encargos: ({ encargos: e }) => [
    e.multa.paraDecimal(),
    e.jurosAoMes.paraDecimal(),
    e.desconto.paraDecimal(),
    e.descontoDias,
  ],
  frequencia: ({ frequencia }) => frequencia,
  intervalo: ({ intervalo }) => (intervalo === null ? null : [intervalo.unidade, intervalo.quantidade]),
  diaDeReferencia: ({ diaDeReferencia }) => diaDeReferencia,
  inicio: ({ inicio }) => inicio.paraTexto(),
  fim: ({ fim }) => fim?.paraTexto() ?? null,
  ocorrenciasMax: ({ ocorrenciasMax }) => ocorrenciasMax,
  antecedenciaDias: ({ antecedenciaDias }) => antecedenciaDias,
};

const CAMPOS: readonly CampoEditavel[] = [
  'pessoaId',
  'descricao',
  'contaPrevistaId',
  'competencia',
  'rateio',
  'encargos',
  'frequencia',
  'intervalo',
  'diaDeReferencia',
  'inicio',
  'fim',
  'ocorrenciasMax',
  'antecedenciaDias',
];

export function camposAlterados(antes: CamposEditaveis, depois: CamposEditaveis): CampoEditavel[] {
  const texto = (campo: CampoEditavel, campos: CamposEditaveis): string =>
    JSON.stringify(CONTEUDO[campo](campos));
  return CAMPOS.filter((campo) => texto(campo, antes) !== texto(campo, depois));
}
