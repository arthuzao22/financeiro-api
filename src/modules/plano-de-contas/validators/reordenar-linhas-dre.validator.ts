import { z } from 'zod';
import { UuidSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { OrdemSchema } from './campos-do-plano.js';

const MAXIMO_DE_LINHAS = 100;

/** Uma linha e a nova posição, com a versão lida. */
export interface NovaPosicao {
  readonly id: string;
  readonly versao: number;
  readonly ordem: number;
}

/** `POST /dre/estrutura/reordenar`: só as linhas que mudam (as outras ficam onde estão). */
export interface EntradaReordenarLinhasDre {
  readonly linhas: readonly NovaPosicao[];
}

function semRepeticao(
  chave: 'id' | 'ordem',
): (linhas: readonly NovaPosicao[], contexto: z.RefinementCtx) => void {
  return (linhas, contexto) => {
    const valores = linhas.map((linha) => linha[chave]);
    if (new Set(valores).size === valores.length) return;
    contexto.addIssue({ code: 'custom', message: `${chave} repetido na lista`, path: [] });
  };
}

export class ReordenarLinhasDreValidator extends ValidadorEntrada<EntradaReordenarLinhasDre> {
  protected readonly schema = z
    .object({
      linhas: z
        .array(z.object({ id: UuidSchema, versao: VersaoSchema, ordem: OrdemSchema }).strict())
        .min(1)
        .max(MAXIMO_DE_LINHAS)
        .superRefine(semRepeticao('id'))
        .superRefine(semRepeticao('ordem'))
        .describe('Ids e ordens sem repetição; a ordem final não pode colidir com outra linha'),
    })
    .strict();
}
