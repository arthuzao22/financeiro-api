import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import {
  CAMPOS_DO_CENTRO_DE_CUSTO,
  type CamposDoCentroDeCusto,
  type DadosDoCentroDeCusto,
} from '../repositories/centros-de-custo.repository.js';

/** Antes ou depois de uma auditoria de centro de custo. */
export type RetratoDoCentro = Readonly<Record<string, DadoAuditado>>;

/** Os campos do centro que mudaram, na ordem do cadastro. */
export function camposMudadosDoCentro(
  atual: CamposDoCentroDeCusto,
  novo: CamposDoCentroDeCusto,
): (keyof CamposDoCentroDeCusto)[] {
  return CAMPOS_DO_CENTRO_DE_CUSTO.filter((campo) => atual[campo] !== novo[campo]);
}

/** Os campos dados e a `versao`. */
export function retratoDosCamposDoCentro(
  dados: DadosDoCentroDeCusto,
  campos: readonly (keyof CamposDoCentroDeCusto)[],
): RetratoDoCentro {
  return { ...Object.fromEntries(campos.map((campo) => [campo, dados[campo]])), versao: dados.versao };
}

/** O centro inteiro (criação). */
export function retratoDoCentro(dados: DadosDoCentroDeCusto): RetratoDoCentro {
  const { codigo, nome, paiId, ativo, versao } = dados;
  return { codigo, nome, paiId, ativo, versao };
}
