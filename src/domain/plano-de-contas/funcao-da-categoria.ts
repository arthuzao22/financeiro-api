import type { CodigoDeNatureza } from './natureza.js';

/**
 * Funções fixas de categoria usadas pelos lançamentos automáticos (D44): juros, multa, desconto,
 * taxa do provedor e intragrupo. Espelham o CHECK `*_funcao_ck` da migration 04b.
 */
export const FUNCOES_DE_CATEGORIA = [
  'juros_recebidos',
  'multa_recebida',
  'desconto_obtido',
  'juros_pagos',
  'multa_paga',
  'desconto_concedido',
  'taxa_provedor',
  'emprestimo_intragrupo_concedido',
  'emprestimo_intragrupo_tomado',
  'juros_intragrupo_recebidos',
  'juros_intragrupo_pagos',
] as const;

export type FuncaoDaCategoria = (typeof FUNCOES_DE_CATEGORIA)[number];

/** Natureza exigida pela função: encargos e taxas são resultado financeiro; o mútuo, patrimonial. */
const NATUREZA_DA_FUNCAO: Readonly<Record<FuncaoDaCategoria, CodigoDeNatureza>> = {
  juros_recebidos: 'financeira',
  multa_recebida: 'financeira',
  desconto_obtido: 'financeira',
  juros_pagos: 'financeira',
  multa_paga: 'financeira',
  desconto_concedido: 'financeira',
  taxa_provedor: 'financeira',
  emprestimo_intragrupo_concedido: 'patrimonial',
  emprestimo_intragrupo_tomado: 'patrimonial',
  juros_intragrupo_recebidos: 'financeira',
  juros_intragrupo_pagos: 'financeira',
};

/** A natureza que a categoria com esta função precisa ter. */
export function naturezaExigidaPela(funcao: FuncaoDaCategoria): CodigoDeNatureza {
  return NATUREZA_DA_FUNCAO[funcao];
}
