import { z } from 'zod';
import type { Modulo } from '../../../domain/permissoes/modulos.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { VersaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { MensalidadeDoPlanoSchema, ModulosDoPlanoSchema, NomeDoPlanoSchema } from './campos-do-plano.js';

/**
 * `PATCH /plataforma/planos/:id`: só o que veio muda; `modulos` substitui o conjunto inteiro.
 * Ao menos um de nome, mensalidade, ativo e modulos (só `versao`/`confirmarImpacto` → 400).
 * `versao` obrigatória (trava otimista). `codigo` não muda (campo desconhecido → 400).
 * `confirmarImpacto: true` é exigido quando a mudança retira módulo de plano com assinatura vigente.
 */
export interface EntradaEditarPlano {
  readonly versao: number;
  readonly nome?: string | undefined;
  readonly mensalidade?: Dinheiro | undefined;
  readonly ativo?: boolean | undefined;
  readonly modulos?: readonly Modulo[] | undefined;
  readonly confirmarImpacto?: boolean | undefined;
}

function algumCampoEditavel(entrada: EntradaEditarPlano, contexto: z.RefinementCtx): void {
  const { nome, mensalidade, ativo, modulos } = entrada;
  if (nome !== undefined || mensalidade !== undefined || ativo !== undefined || modulos !== undefined) return;
  contexto.addIssue({
    code: 'custom',
    message: 'Envie ao menos um de nome, mensalidade, ativo e modulos',
    path: [],
  });
}

export class EditarPlanoValidator extends ValidadorEntrada<EntradaEditarPlano> {
  protected readonly schema = z
    .object({
      versao: VersaoSchema,
      nome: NomeDoPlanoSchema.optional(),
      mensalidade: MensalidadeDoPlanoSchema.optional(),
      ativo: z.boolean().optional().describe('false impede assinaturas novas; as vigentes seguem'),
      modulos: ModulosDoPlanoSchema.optional(),
      confirmarImpacto: z
        .boolean()
        .optional()
        .describe(
          'true para retirar módulo de plano com assinatura vigente (senão 409 plano_com_assinaturas)',
        ),
    })
    .strict()
    .superRefine(algumCampoEditavel);
}
