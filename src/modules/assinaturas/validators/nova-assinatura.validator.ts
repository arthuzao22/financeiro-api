import { z } from 'zod';
import type { Modulo } from '../../../domain/permissoes/modulos.js';
import { ModulosDoPlano } from '../../../domain/planos/modulos-do-plano.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import {
  DataSchema,
  DinheiroSchema,
  textoDeCadastro,
  UuidSchema,
} from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { ModulosDoPlanoSchema } from '../../plataforma/validators/campos-do-plano.js';

/** Dia de vencimento da fatura (CHECK `assinaturas_plataforma_dia_vencimento_ck`). */
export const DIA_DE_VENCIMENTO_MINIMO = 1;
export const DIA_DE_VENCIMENTO_MAXIMO = 28;
/** Teto técnico das observações internas da plataforma. */
const TAMANHO_MAXIMO_OBSERVACOES = 1000;

/** `POST /plataforma/{organizacoes|grupos}/:id/assinaturas` (D39 1). */
export interface EntradaNovaAssinatura {
  readonly planoId: string;
  /** "AAAA-MM-DD"; padrão: hoje no fuso da empresa (no grupo, o da titular). */
  readonly vigenteDe?: string | undefined;
  /** Padrão: a mensalidade do plano. */
  readonly mensalidade?: Dinheiro | undefined;
  /** Padrão: 10. */
  readonly diaVencimento?: number | undefined;
  /** Contratáveis, sem repetição, na ordem do catálogo. */
  readonly modulosExtra: readonly Modulo[];
  readonly observacoes: string | null;
}

export class NovaAssinaturaValidator extends ValidadorEntrada<EntradaNovaAssinatura> {
  protected readonly schema = z
    .object({
      planoId: UuidSchema,
      vigenteDe: DataSchema.optional().describe('Início (AAAA-MM-DD); padrão: hoje no fuso da empresa'),
      mensalidade: DinheiroSchema.optional().describe('String decimal; padrão: a mensalidade do plano'),
      diaVencimento: z
        .number()
        .int()
        .min(DIA_DE_VENCIMENTO_MINIMO)
        .max(DIA_DE_VENCIMENTO_MAXIMO)
        .optional()
        .describe('Dia de vencimento da fatura (1 a 28); padrão: 10'),
      modulosExtra: ModulosDoPlanoSchema.default([])
        .transform((modulos) => ModulosDoPlano.de(modulos).listar())
        .describe('Módulos contratáveis além dos do plano; repetição é descartada'),
      observacoes: textoDeCadastro(TAMANHO_MAXIMO_OBSERVACOES)
        .nullable()
        .default(null)
        .describe('Anotação interna da plataforma (nunca sai para a empresa)'),
    })
    .strict();
}
