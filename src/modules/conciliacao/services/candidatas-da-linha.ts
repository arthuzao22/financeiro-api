import { encargosSugeridos, type ParcelaComEncargos } from '../../../domain/baixas/baixa-sugerida.js';
import { saldoDaParcela } from '../../../domain/baixas/saldo-da-parcela.js';
import type { AlvoDaConciliacao } from '../../../domain/conciliacao/alvo-da-conciliacao.js';
import type { Candidata, PessoaDaCandidata } from '../../../domain/conciliacao/candidata.js';
import { MovimentacaoCandidata } from '../../../domain/conciliacao/movimentacao-candidata.js';
import {
  ParcelaCandidata,
  valoresDaParcela,
  type ValorDaParcela,
} from '../../../domain/conciliacao/parcela-candidata.js';
import { Documento } from '../../../domain/valores/documento.js';
import type { MovimentacaoAConciliar } from '../../movimentacoes/services/livro-a-conciliar.service.js';
import type {
  CondicaoDeParcelas,
  ParcelaAConciliar,
} from '../../titulos/services/parcelas-a-conciliar.service.js';

function pessoaDe({
  nome,
  documento,
}: {
  readonly nome: string;
  readonly documento: string | null;
}): PessoaDaCandidata {
  const valido = documento !== null && Documento.ehValido(documento);
  return { nome, documento: valido ? Documento.criar(documento) : null };
}

export const daMovimentacao = ({ pessoa, ...movimentacao }: MovimentacaoAConciliar): Candidata =>
  new MovimentacaoCandidata({ ...movimentacao, pessoa: pessoa === null ? null : pessoaDe(pessoa) });

function valorDa(parcela: ParcelaComEncargos): Omit<ValorDaParcela, 'tipo'> {
  const saldoDoPrincipal = saldoDaParcela(parcela);
  return {
    saldoDoPrincipal,
    encargosEm: (data) => encargosSugeridos(parcela, { principal: saldoDoPrincipal, data }),
  };
}

/** Se as parcelas desta condição são candidatas do alvo. O dia a busca já conferiu; o valor, só com folga. */
export const temOValor = (condicao: CondicaoDeParcelas, { data, valor }: AlvoDaConciliacao): boolean =>
  valoresDaParcela({ ...valorDa(condicao), tipo: condicao.tipo }, data).some((um) => um.igual(valor));

export function daParcela(parcela: ParcelaAConciliar): Candidata {
  return new ParcelaCandidata({
    id: parcela.id,
    tipo: parcela.titulo.tipo,
    ...valorDa(parcela),
    dataProgramada: parcela.dataProgramada,
    vencimento: parcela.vencimento,
    pessoa: pessoaDe(parcela.pessoa),
  });
}
