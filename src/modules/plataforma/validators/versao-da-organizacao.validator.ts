import { z } from 'zod';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Aprovar e reativar: só a versão lida da empresa (trava otimista). */
export interface EntradaVersaoDaOrganizacao {
  readonly versao: number;
  readonly justificativa?: string | undefined;
}

export class VersaoDaOrganizacaoValidator extends ValidadorEntrada<EntradaVersaoDaOrganizacao> {
  protected readonly schema = z.object({ versao: VersaoSchema }).strict();
}
