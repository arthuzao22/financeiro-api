import { z } from 'zod';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Desativar e ativar: só a versão lida da conta (trava otimista). */
export interface EntradaVersaoDaConta {
  readonly versao: number;
}

export class VersaoDaContaValidator extends ValidadorEntrada<EntradaVersaoDaConta> {
  protected readonly schema = z.object({ versao: VersaoSchema }).strict();
}
