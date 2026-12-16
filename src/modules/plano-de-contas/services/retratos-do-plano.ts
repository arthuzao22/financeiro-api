import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import {
  CAMPOS_DA_CATEGORIA,
  type CamposDaCategoria,
  type DadosDaCategoria,
} from '../repositories/categorias.repository.js';
import type { CamposDaLinhaDre, DadosDaLinhaDre } from '../repositories/linhas-dre.repository.js';

/** Antes ou depois de uma auditoria do plano de contas. */
export type Retrato = Readonly<Record<string, DadoAuditado>>;

/** Os campos da linha da DRE que o PATCH muda, na ordem da auditoria. */
export const CAMPOS_DA_LINHA_DRE: readonly (keyof CamposDaLinhaDre)[] = ['codigo', 'nome', 'sinal'];

/** D47 (a): natureza e linha da DRE vão sempre em par na auditoria quando uma das duas muda. */
const PAR_NATUREZA_E_LINHA: readonly (keyof CamposDaCategoria)[] = ['natureza', 'linhaDreId'];

/** Os campos da categoria que mudaram (com o par natureza × linha da DRE completo). */
export function camposMudadosDaCategoria(
  atual: CamposDaCategoria,
  nova: CamposDaCategoria,
): (keyof CamposDaCategoria)[] {
  const mudou = (campo: keyof CamposDaCategoria): boolean => atual[campo] !== nova[campo];
  const doPar = PAR_NATUREZA_E_LINHA.some(mudou);
  return CAMPOS_DA_CATEGORIA.filter(
    (campo) => mudou(campo) || (doPar && PAR_NATUREZA_E_LINHA.includes(campo)),
  );
}

export function camposMudadosDaLinha(
  atual: CamposDaLinhaDre,
  nova: CamposDaLinhaDre,
): (keyof CamposDaLinhaDre)[] {
  return CAMPOS_DA_LINHA_DRE.filter((campo) => atual[campo] !== nova[campo]);
}

/** Os campos dados e a `versao`. */
export function retratoDosCampos<T extends { readonly versao: number }, K extends keyof T & string>(
  dados: T & Readonly<Record<K, DadoAuditado>>,
  campos: readonly K[],
): Retrato {
  return { ...Object.fromEntries(campos.map((campo) => [campo, dados[campo]])), versao: dados.versao };
}

/** A categoria inteira (criação). */
export function retratoDaCategoria(dados: DadosDaCategoria): Retrato {
  const { codigo, nome, paiId, natureza, analitica, linhaDreId, funcao, ativo, versao } = dados;
  return { codigo, nome, paiId, natureza, analitica, linhaDreId, funcao, ativo, versao };
}

/** A linha da DRE inteira (criação). */
export function retratoDaLinha(dados: DadosDaLinhaDre): Retrato {
  const { codigo, nome, ordem, tipo, sinal, ativo, versao } = dados;
  return { codigo, nome, ordem, tipo, sinal, ativo, versao };
}
