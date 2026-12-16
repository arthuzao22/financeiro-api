import { z } from 'zod';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Desativar e ativar: só a versão lida (trava otimista). */
export interface EntradaVersaoDoCentroDeCusto {
  readonly versao: number;
}

export class VersaoDoCentroDeCustoValidator extends ValidadorEntrada<EntradaVersaoDoCentroDeCusto> {
  protected readonly schema = z.object({ versao: VersaoSchema }).strict();
}
