import {
  CodigoDeCadastroSchema,
  NomeDeCadastroSchema,
} from '../../../shared/validators/campos-de-cadastro.js';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';

/** Código único na empresa entre ativos e inativos (D49 c). */
export const CodigoDoCentroSchema = CodigoDeCadastroSchema.describe(
  'Único na empresa, entre ativos e inativos',
);

/** Nome de 1 a 100, sem unicidade (D49 c). */
export const NomeDoCentroSchema = NomeDeCadastroSchema;

/** O pai na hierarquia (D49 b): qualquer centro da empresa (ativo se o centro for ativo); null na raiz. */
export const PaiDoCentroSchema = UuidSchema.nullable().describe(
  'Centro de custo pai, da empresa; ativo se o centro for ativo; null na raiz',
);
