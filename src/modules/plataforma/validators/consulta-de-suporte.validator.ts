import { z } from 'zod';
import { JustificativaSchema, PaginacaoSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

const ConsultaDeSuporteSchema = PaginacaoSchema.extend({
  motivo: JustificativaSchema.describe(
    'Obrigatório (RN-17): por que o suporte precisa ver estes dados; de 10 a 500 caracteres depois de ' +
      'aparado. Fica na auditoria (acesso excepcional)',
  ),
}).strict();

/** Corpo de `POST /plataforma/suporte/:organizacaoId/{equipe|arquivos}`: `{ motivo, limite?, cursor? }`. */
export type EntradaConsultaDeSuporte = z.output<typeof ConsultaDeSuporteSchema>;

/**
 * Formato do corpo da consulta de suporte (o motivo vai no corpo, nunca na URL): o teto do motivo (acima de 500 é 400 `validacao`). Ausente ou
 * curto é regra (422 `justificativa_obrigatoria`), conferida no service.
 */
export class ConsultaDeSuporteValidator extends ValidadorEntrada<EntradaConsultaDeSuporte> {
  protected readonly schema = ConsultaDeSuporteSchema;
}
