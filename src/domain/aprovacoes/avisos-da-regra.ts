import { nivelBloqueado } from './nivel-bloqueado.js';
import type { Aprovador, Nivel } from './nivel.js';

export const AVISOS_DA_REGRA = ['nivel_sem_aprovadores_suficientes'] as const;

/** O que o admin precisa saber da regra; nunca impede salvar. */
export interface AvisoDaRegra {
  readonly codigo: (typeof AVISOS_DA_REGRA)[number];
  /** Ordem do primeiro nível que não se cumpre. */
  readonly nivel: number;
}

/**
 * D61 (g): com quem pode aprovar hoje (`aptos`: vínculo e usuário ativos, com `titulos.aprovar`), a
 * alçada inteira não se cumpre, mesmo sem ninguém impedido. Como ninguém aprova dois níveis (RN-08),
 * o nível avisado pode ter gente bastante sozinho e faltar pela soma dos anteriores. Aponta só o
 * primeiro: os seguintes dependem dele.
 */
export function avisosDaRegra(
  niveis: readonly Nivel[],
  aptos: readonly Aprovador[],
): readonly AvisoDaRegra[] {
  const bloqueado = nivelBloqueado({
    niveis: niveis.map((nivel) => ({
      nivel,
      elegiveis: aptos.filter((pessoa) => nivel.inclui(pessoa)).map((pessoa) => pessoa.usuarioId),
    })),
    criadorId: null,
    editoresSensiveisIds: [],
    solicitantesIds: [],
    decisoes: [],
  });
  return bloqueado === null ? [] : [{ codigo: 'nivel_sem_aprovadores_suficientes', nivel: bloqueado }];
}
