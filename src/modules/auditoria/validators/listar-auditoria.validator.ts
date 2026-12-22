import { z } from 'zod';
import { PaginacaoSchema, textoDeCadastro, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Teto dos textos de filtro (ação e tipo de entidade). */
const TAMANHO_MAXIMO_TEXTO = 100;
/** O cursor é o id (bigint) do último registro da página anterior: até 18 dígitos cabem no int8. */
const FORMATO_DO_CURSOR = /^[1-9]\d{0,17}$/;

const ANO_MINIMO = 1;
const ANO_MAXIMO = 9999;

/** Instante com fuso; o ano em UTC fica de 1 a 9999 (o banco não tem o ano 0). */
const DataHoraSchema = z.iso
  .datetime({ offset: true })
  .transform((valor) => new Date(valor))
  .refine(
    (instante) => instante.getUTCFullYear() >= ANO_MINIMO && instante.getUTCFullYear() <= ANO_MAXIMO,
    'Data fora da faixa (ano de 1 a 9999)',
  );

const ListarAuditoriaSchema = PaginacaoSchema.extend({
  cursor: z
    .string()
    .regex(FORMATO_DO_CURSOR)
    .optional()
    .describe('meta.proximoCursor da página anterior (opaco: só repasse)'),
  organizacaoId: UuidSchema.optional(),
  usuarioId: UuidSchema.optional(),
  acao: textoDeCadastro(TAMANHO_MAXIMO_TEXTO).optional().describe('Exata (ex.: plataforma.plano.criado)'),
  entidadeTipo: textoDeCadastro(TAMANHO_MAXIMO_TEXTO).optional(),
  entidadeId: UuidSchema.optional(),
  acessoExcepcional: z
    .enum(['true', 'false'])
    .optional()
    .transform((valor) => (valor === undefined ? undefined : valor === 'true'))
    .describe('true: só os acessos excepcionais (suporte); false: só os comuns'),
  de: DataHoraSchema.optional().describe('Registros criados a partir deste instante (inclusive)'),
  ate: DataHoraSchema.optional().describe('Registros criados até este instante (inclusive)'),
})
  .strict()
  .superRefine((filtros, contexto) => {
    const { de, ate } = filtros;
    if (de === undefined || ate === undefined || de <= ate) return;
    contexto.addIssue({ code: 'custom', message: 'O início não pode ser depois do fim', path: ['ate'] });
  });

/** `GET /plataforma/auditoria?organizacaoId=&usuarioId=&acao=&entidadeTipo=&entidadeId=&acessoExcepcional=&de=&ate=&cursor=&limite=`. */
export type EntradaListarAuditoria = z.output<typeof ListarAuditoriaSchema>;

export class ListarAuditoriaValidator extends ValidadorEntrada<EntradaListarAuditoria> {
  protected readonly schema = ListarAuditoriaSchema;
}
