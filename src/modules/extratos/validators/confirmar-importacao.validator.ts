import { z } from 'zod';
import { MAXIMO_DE_LANCAMENTOS } from '../../../domain/extratos/limites-da-leitura.js';
import { JustificativaSchema, VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** O maior `integer` do Postgres, que é o tipo de `posicao`. */
const MAIOR_POSICAO = 2_147_483_647;

/** `POST /importacoes/:id/confirmar` (S7.4). */
export interface EntradaConfirmarImportacao {
  readonly versao: number;
  readonly aceitarContaDivergente?: boolean | undefined;
  /** Posições, não ids: 10.000 ids passariam do limite do corpo. Ausente não é o mesmo que vazia. */
  readonly duplicadasAceitas?: readonly number[] | undefined;
  readonly justificativa?: string | undefined;
}

export class ConfirmarImportacaoValidator extends ValidadorEntrada<EntradaConfirmarImportacao> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema.describe('A versão lida da importação (409 estado_alterado se mudou)'),
      aceitarContaDivergente: z
        .boolean()
        .optional()
        .describe(
          'true confirma que o arquivo é desta conta; exigido só com contaDoArquivo.situacao diverge',
        ),
      duplicadasAceitas: z
        .array(z.number().int().min(1).max(MAIOR_POSICAO))
        .max(MAXIMO_DE_LANCAMENTOS)
        .refine((posicoes) => new Set(posicoes).size === posicoes.length, 'Posição repetida')
        .optional()
        .describe(
          'posicao das linhas possivel_duplicada que entram; as outras ficam de fora. Obrigatória se ' +
            'houver alguma na prévia; lista vazia: nenhuma entra',
        ),
      justificativa: JustificativaSchema.describe(
        'De 10 a 500 caracteres (RN-17), obrigatória com alguma duplicada aceita; sem nenhuma, é ignorada',
      ),
    })
    .strict();
}
