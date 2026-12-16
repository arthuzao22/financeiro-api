import { z } from 'zod';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Desativar e ativar: só a versão lida da pessoa (trava otimista). */
export interface EntradaVersaoDaPessoa {
  readonly versao: number;
}

export class VersaoDaPessoaValidator extends ValidadorEntrada<EntradaVersaoDaPessoa> {
  protected readonly schema = z.object({ versao: VersaoSchema }).strict();
}
