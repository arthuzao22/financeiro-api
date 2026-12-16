import { z } from 'zod';
import { DataSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /plataforma/{organizacoes|grupos}/:id/assinaturas/encerrar` (D39 2). */
export interface EntradaEncerrarAssinatura {
  /** Último dia da vigência ("AAAA-MM-DD"); padrão: hoje no fuso da empresa. */
  readonly ate?: string | undefined;
}

export class EncerrarAssinaturaValidator extends ValidadorEntrada<EntradaEncerrarAssinatura> {
  protected readonly schema = z
    .object({
      ate: DataSchema.optional().describe(
        'Último dia da vigência (AAAA-MM-DD); padrão: hoje no fuso da empresa',
      ),
    })
    .strict();
}
