import {
  DataDeNegocioSchema,
  DinheiroSchema,
  TAMANHO_MAXIMO_DESCRICAO,
  textoDeCadastro,
} from '../../../shared/validators/schemas-comuns.js';

/** O que a transferência e a avulsa têm em comum. */
export const ValorDoLancamentoSchema = DinheiroSchema.refine(
  (valor) => !valor.ehZero(),
  'O valor precisa ser maior que zero',
);

export const DataDoLancamentoSchema = DataDeNegocioSchema.describe(
  'Quando o dinheiro andou, "AAAA-MM-DD": hoje ou passado no fuso da empresa',
);

export const DescricaoDoLancamentoSchema = textoDeCadastro(TAMANHO_MAXIMO_DESCRICAO);
