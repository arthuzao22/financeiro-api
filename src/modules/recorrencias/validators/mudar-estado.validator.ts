import { z } from 'zod';
import { JustificativaSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /recorrencias/:id/pausar`, `/retomar` e `/cancelar` (D119 b a d). */
export interface EntradaMudarEstado {
  readonly versao: number;
  readonly justificativa?: string | undefined;
}

export class MudarEstadoValidator extends ValidadorEntrada<EntradaMudarEstado> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida da recorrência (409 estado_alterado se mudou)'),
      justificativa: JustificativaSchema.describe(
        'Vai para a auditoria. Obrigatória (10 a 500) só ao retomar a receber pulando datas (RN-17)',
      ),
    })
    .strict();
}
