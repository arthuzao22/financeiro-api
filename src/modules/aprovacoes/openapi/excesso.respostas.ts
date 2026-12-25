import { z } from 'zod';
import type { ExcessoDto } from '../mappers/excesso.mapper.js';

/** O pedido de excesso de multa e juros, na central e no histórico. */
export const ExcessoSchema = z
  .object({
    parcela: z
      .object({
        id: z.uuid(),
        numero: z.number().int(),
        vencimento: z.iso.date(),
        valor: z.string().describe('String decimal'),
      })
      .describe('A parcela a pagar, como está agora'),
    previsto: z.string().describe('String decimal; multa e juros calculados pela regra do título'),
    limite: z.string().describe('String decimal; multa e juros que se pagam sem este pedido'),
    teto: z.string().describe('String decimal; soma de multa e juros da parcela que se pede para pagar'),
    excesso: z.string().describe('String decimal; teto menos limite'),
    tetoDerrubadoEm: z.iso
      .datetime()
      .nullable()
      .describe(
        'Quando uma alteração ou o cancelamento do título derrubou o teto aprovado, que não volta a valer; ' +
          'null se não caiu',
      ),
  })
  .nullable()
  .describe(
    'Só no pedido de excesso de multa e juros (motivo excesso_na_baixa); null na aprovação do título. previsto, limite, teto e excesso são os da hora do pedido: um pagamento posterior não os muda',
  ) satisfies z.ZodType<ExcessoDto | null>;
