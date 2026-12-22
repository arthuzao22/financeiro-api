/** Conflitos das rotas da plataforma que podem tirar o módulo `aprovacoes` na hora (D64). */
export const CONFLITOS_DA_RETIRADA: readonly string[] = ['titulos_aguardando_aprovacao', 'modulo_em_uso'];

export const RESUMO_DA_RETIRADA =
  'Empresa com título aguardando aprovação que perderia o módulo aprovacoes hoje: 409 ' +
  'titulos_aguardando_aprovacao, com detalhes { titulos, quantidadeDeEmpresas, empresas: ' +
  '[{ organizacaoId, titulos }] (até 20), haMais }. Lançamentos em curso por mais de 2 s: 409 ' +
  'modulo_em_uso (tente de novo, com Idempotency-Key nova).';
