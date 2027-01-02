import type { DatasPuladas } from '../../../domain/recorrencias/datas-puladas.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { ValorDaRecorrencia } from '../repositories/recorrencia-valores.repository.js';
import type { RecorrenciaCompleta } from './leitura-de-recorrencias.js';

export type Retrato = Readonly<Record<string, DadoAuditado>>;

function retratoDosEncargos({ encargos }: RecorrenciaCompleta): Retrato {
  return {
    multa: encargos.multa.paraDecimal(),
    jurosAoMes: encargos.jurosAoMes.paraDecimal(),
    desconto: encargos.desconto.paraDecimal(),
    descontoDias: encargos.descontoDias,
  };
}

function retratoDoRateio({ rateio }: RecorrenciaCompleta): Retrato[] {
  return rateio.map((linha) => ({
    categoriaId: linha.categoriaId,
    natureza: linha.natureza,
    centroDeCustoId: linha.centroDeCustoId,
    percentual: linha.percentual.paraDecimal(),
  }));
}

type Retratista = (dados: RecorrenciaCompleta) => DadoAuditado;

const proximaData: Retratista = (dados) => dados.proximaData?.paraTexto() ?? null;

const ocorrenciasGeradas: Retratista = (dados) => dados.ocorrenciasGeradas;

/** O que a edição muda, um a um: na auditoria entra só o que ficou diferente. */
const EDITAVEIS: Readonly<Record<string, Retratista>> = {
  pessoaId: (dados) => dados.pessoa.id,
  descricao: (dados) => dados.descricao,
  contaPrevistaId: (dados) => dados.contaPrevistaId,
  competencia: (dados) => dados.competencia,
  encargos: retratoDosEncargos,
  frequencia: (dados) => dados.frequencia,
  intervalo: (dados) => (dados.intervalo === null ? null : { ...dados.intervalo }),
  diaDeReferencia: (dados) => dados.diaDeReferencia,
  inicio: (dados) => dados.inicio.paraTexto(),
  fim: (dados) => dados.fim?.paraTexto() ?? null,
  ocorrenciasMax: (dados) => dados.ocorrenciasMax,
  antecedenciaDias: (dados) => dados.antecedenciaDias,
  proximaData,
  rateio: retratoDoRateio,
  valores: (dados) =>
    dados.valores.map(({ valor, vigenteDesde }) => ({
      valor: valor.paraDecimal(),
      vigenteDesde: vigenteDesde.paraTexto(),
    })),
};

/** O que sai por consequência da mudança (D118 e). */
const DA_PROXIMA_DATA: Readonly<Record<string, Retratista>> = {
  bloqueio: (dados) => dados.bloqueio?.codigo ?? null,
  duplicidadeConfirmadaPor: (dados) => dados.duplicidadeConfirmadaPor,
};

const retratar = (campos: Readonly<Record<string, Retratista>>, dados: RecorrenciaCompleta): Retrato =>
  Object.fromEntries(Object.entries(campos).map(([campo, retrato]) => [campo, retrato(dados)]));

/** `recorrencia.criar`: a recorrência inteira, como gravada. */
export function retratoDaCriacao(dados: RecorrenciaCompleta): Retrato {
  return { tipo: dados.tipo, status: dados.status, ...retratar(EDITAVEIS, dados), versao: dados.versao };
}

export interface AntesEDepois {
  readonly antes: Retrato;
  readonly depois: Retrato;
}

type Par = Readonly<Record<'antes' | 'depois', RecorrenciaCompleta>>;

/** Só os campos diferentes, e a versão sempre. */
function diferencas(campos: Readonly<Record<string, Retratista>>, { antes, depois }: Par): AntesEDepois {
  const mudaram = Object.fromEntries(
    Object.entries(campos).filter(
      ([, retrato]) => JSON.stringify(retrato(antes)) !== JSON.stringify(retrato(depois)),
    ),
  );
  return {
    antes: { ...retratar(mudaram, antes), versao: antes.versao },
    depois: { ...retratar(mudaram, depois), versao: depois.versao },
  };
}

const comJustificativa = (justificativa: string | null): Retrato =>
  justificativa === null ? {} : { justificativa };

/** As 100 primeiras por extenso; das outras, a última e o total. */
export const retratoDasPuladas = ({ primeiras, haMais, ultima, total }: DatasPuladas): Retrato => ({
  datasPuladas: primeiras.map((data) => data.paraTexto()),
  haMais,
  ultimaDataPulada: ultima?.paraTexto() ?? null,
  totalDePuladas: total,
});

export interface Edicao extends Par {
  readonly puladas: DatasPuladas;
  readonly justificativa: string | null;
}

/**
 * `recorrencia.editar`: o que mudou, inclusive por consequência (próxima data, bloqueio, valor do início), e as
 * datas vencidas que ficaram para trás, se houver (D121 f).
 */
export function retratoDaEdicao({ puladas, justificativa, ...par }: Edicao): AntesEDepois {
  const { antes, depois } = diferencas({ ...EDITAVEIS, ...DA_PROXIMA_DATA }, par);
  const pulo = puladas.total === 0 ? {} : retratoDasPuladas(puladas);
  return { antes, depois: { ...depois, ...pulo, ...comJustificativa(justificativa) } };
}

const atrasoLiberadoAte: Retratista = (dados) => dados.atrasoLiberadoAte?.paraTexto() ?? null;

export interface DecisaoSobreAData extends Par {
  /** O que a pessoa decidiu, e por quê. */
  readonly decidido: Retrato;
}

/** Pular, confirmar duplicidade, gerar e pular as atrasadas: o que mudou e o que a pessoa decidiu. */
export function retratoDaDecisao({ decidido, ...par }: DecisaoSobreAData): AntesEDepois {
  const { antes, depois } = diferencas(
    { status: (dados) => dados.status, proximaData, ...DA_PROXIMA_DATA, atrasoLiberadoAte },
    par,
  );
  return { antes, depois: { ...depois, ...decidido } };
}

export interface ValorMudado extends Par {
  readonly novo: ValorDaRecorrencia;
  /** O que valia na data dele. */
  readonly valorAntes: Dinheiro;
  readonly justificativa: string | null;
}

/** `recorrencia.alterar_valor` e `recorrencia.corrigir_valor`: o valor na data, antes e depois. */
export function retratoDoValor({ novo, valorAntes, justificativa, ...par }: ValorMudado): AntesEDepois {
  const mudou = diferencas(DA_PROXIMA_DATA, par);
  const vigenteDesde = novo.vigenteDesde.paraTexto();
  return {
    antes: { ...mudou.antes, valor: valorAntes.paraDecimal() },
    depois: {
      ...mudou.depois,
      valorId: novo.id,
      valor: novo.valor.paraDecimal(),
      vigenteDesde,
      ...comJustificativa(justificativa),
    },
  };
}

export interface DataProcessada extends Par {
  readonly data: DataDeNegocio;
}

/** `recorrencia.gerar` (S8.4): a data, o título que saiu e como a recorrência ficou. */
export function retratoDaGeracao({
  data,
  tituloId,
  ...par
}: DataProcessada & { readonly tituloId: string }): AntesEDepois {
  const { antes, depois } = diferencas(
    { status: ({ status }) => status, proximaData, ocorrenciasGeradas, ...DA_PROXIMA_DATA },
    par,
  );
  return { antes, depois: { ...depois, data: data.paraTexto(), tituloId } };
}

/** `recorrencia.bloquear` (S8.4): a data que não saiu, a recusa do título e a confirmação que caiu, se havia. */
export function retratoDoBloqueio({
  data,
  recusa,
  ...par
}: DataProcessada & { readonly recusa: string }): AntesEDepois {
  const { antes, depois } = diferencas(DA_PROXIMA_DATA, par);
  return { antes, depois: { ...depois, data: data.paraTexto(), recusa } };
}
