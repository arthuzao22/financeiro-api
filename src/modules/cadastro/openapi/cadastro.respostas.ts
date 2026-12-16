import { z } from 'zod';

// Respostas de /cadastro para o contrato.

export const RecebidoSchema = z.object({
  recebido: z
    .literal(true)
    .describe(
      'Sempre true, qualquer que seja o caso (e-mail ou documento já cadastrados, honeypot): o ' +
        'resultado chega por e-mail',
    ),
});

export const CadastroConfirmadoSchema = z.object({ cadastroConfirmado: z.literal(true) });
