import { isDeepStrictEqual } from 'node:util';
import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type {
  CamposDoMapeamentoCsv,
  DadosDoMapeamentoCsv,
} from '../repositories/mapeamentos-csv.repository.js';

export type RetratoDoMapeamentoCsv = Readonly<Record<string, DadoAuditado>>;

const CAMPOS: readonly (keyof CamposDoMapeamentoCsv)[] = ['nome', 'config', 'ativo'];

/** Os campos que mudaram. A config é comparada pelo conteúdo: o jsonb devolve as chaves em outra ordem. */
export function camposMudadosDoMapeamento(
  atual: CamposDoMapeamentoCsv,
  novo: CamposDoMapeamentoCsv,
): (keyof CamposDoMapeamentoCsv)[] {
  return CAMPOS.filter((campo) => !isDeepStrictEqual(atual[campo], novo[campo]));
}

const configAuditada = ({ valor, colunasDaDescricao, ...resto }: MapeamentoCsv): DadoAuditado => ({
  ...resto,
  colunasDaDescricao: [...colunasDaDescricao],
  valor: { ...valor },
});

/** Os campos dados e a `versao`. */
export function retratoDosCamposDoMapeamento(
  { nome, config, ativo, versao }: DadosDoMapeamentoCsv,
  campos: readonly (keyof CamposDoMapeamentoCsv)[],
): RetratoDoMapeamentoCsv {
  const todos = { nome, config: configAuditada(config), ativo };
  return { ...Object.fromEntries(campos.map((campo) => [campo, todos[campo]])), versao };
}

/** O modelo inteiro (criação). */
export function retratoDoMapeamento(dados: DadosDoMapeamentoCsv): RetratoDoMapeamentoCsv {
  return { contaId: dados.contaId, ...retratoDosCamposDoMapeamento(dados, CAMPOS) };
}
