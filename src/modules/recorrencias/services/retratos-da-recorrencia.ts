import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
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

/** `recorrencia.criar`: a recorrência inteira, como gravada. */
export function retratoDaCriacao(dados: RecorrenciaCompleta): Retrato {
  return {
    tipo: dados.tipo,
    status: dados.status,
    pessoaId: dados.pessoa.id,
    descricao: dados.descricao,
    contaPrevistaId: dados.contaPrevistaId,
    competencia: dados.competencia,
    encargos: retratoDosEncargos(dados),
    frequencia: dados.frequencia,
    intervalo: dados.intervalo === null ? null : { ...dados.intervalo },
    diaDeReferencia: dados.diaDeReferencia,
    inicio: dados.inicio.paraTexto(),
    fim: dados.fim?.paraTexto() ?? null,
    ocorrenciasMax: dados.ocorrenciasMax,
    antecedenciaDias: dados.antecedenciaDias,
    proximaData: dados.proximaData?.paraTexto() ?? null,
    rateio: retratoDoRateio(dados),
    valores: dados.valores.map(({ valor, vigenteDesde }) => ({
      valor: valor.paraDecimal(),
      vigenteDesde: vigenteDesde.paraTexto(),
    })),
    versao: dados.versao,
  };
}
