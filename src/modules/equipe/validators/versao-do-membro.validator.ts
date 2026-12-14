import { z } from 'zod';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Suspender e reativar: só a versão lida do vínculo (trava otimista, D32 (h)). */
export interface EntradaVersaoDoMembro {
  readonly versao: number;
}

export class VersaoDoMembroValidator extends ValidadorEntrada<EntradaVersaoDoMembro> {
  protected readonly schema = z.object({ versao: VersaoSchema }).strict();
}
