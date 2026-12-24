/** Conflitos das rotas da plataforma que podem tirar o módulo `aprovacoes` na hora (D64). */
export const CONFLITOS_DA_RETIRADA: readonly string[] = ['titulos_aguardando_aprovacao', 'modulo_em_uso'];

export const RESUMO_DA_RETIRADA =
  'Empresa com solicitação de aprovação pendente (de título ou de excesso de multa e juros) que perderia ' +
  'o módulo aprovacoes hoje: 409 titulos_aguardando_aprovacao, com detalhes { titulos, excessos, ' +
  'quantidadeDeEmpresas, empresas: [{ organizacaoId, titulos, excessos }] (até 20), haMais }. titulos ' +
  'conta os títulos com alguma pendência; excessos, os pedidos de excesso. Lançamentos em curso por mais ' +
  'de 2 s: 409 modulo_em_uso (tente de novo, com Idempotency-Key nova).';
