import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { PendentesNoLivroSchema, PendentesSchema } from './pendentes.respostas.js';

const { NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO } = StatusHttp;

const RESUMO_DO_EXTRATO = [
  'Quantas linhas do extrato esperam conciliação, por conta, e o período já importado de cada uma. Exige',
  'conciliacao.operar. É a consulta do menu: mostre linhasPendentes, que soma só as contas ativas. Leia ao entrar',
  'e depois de importar, conciliar ou desfazer. Zero aqui não é tudo conciliado: a tela de conciliação confere',
  'também GET /conciliacao/pendentes/livro. Nunca some as duas: um pagamento e a linha dele são o mesmo fato.',
  'As linhas vêm de GET /extratos com situacao=pendente. A linha anulada (importação desfeita) não conta. Sem',
  'filtros e sem paginação.',
].join(' ');

const RESUMO_DO_LIVRO = [
  'Quantas movimentações do livro esperam a linha delas no extrato, por conta. Exige conciliacao.operar. É a',
  'consulta da tela de conciliação, mais pesada que GET /conciliacao/pendentes: não a use no menu. Em cada conta,',
  'conta as mesmas que GET /movimentacoes traz com contaId e situacaoConciliacao=pendente; nascidasDoExtrato, as',
  'que ele traz também com origem=conciliacao. Os totais de cima somam só as contas ativas. Uma movimentação espera conciliação quando a data dela está dentro do período já',
  'importado da conta, ou quando nasceu de uma linha do extrato. A situação muda sem ninguém tocar na',
  'movimentação: importar ou desfazer uma importação muda o período. Conta caixa, ajuste de saldo que não',
  'nasceu do extrato, e original e estorno livres não esperam. Nunca some com linhasPendentes: um pagamento e a linha dele são o mesmo fato. Sem',
  'filtros e sem paginação.',
].join(' ');

const COMUM = {
  metodo: 'get',
  tag: 'Conciliação',
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'conciliacao.operar',
  regras: ['RN-01', 'RN-04', 'RN-06', 'RN-19', 'RN-20'],
  erros: [NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
  codigos: {
    [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
    [PROIBIDO]: ['sem_organizacao_ativa', 'modulo_inativo', 'sem_permissao'],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
  },
} as const satisfies Partial<RotaDocumentada>;

/** GET /conciliacao/pendentes (S7.9c). */
export const ROTA_PENDENTES: RotaDocumentada = {
  ...COMUM,
  caminho: '/conciliacao/pendentes',
  operacao: 'conciliacao.pendentes',
  resumo: RESUMO_DO_EXTRATO,
  resposta: PendentesSchema,
};

/** GET /conciliacao/pendentes/livro (S7.9c). */
export const ROTA_PENDENTES_NO_LIVRO: RotaDocumentada = {
  ...COMUM,
  caminho: '/conciliacao/pendentes/livro',
  operacao: 'conciliacao.pendentesNoLivro',
  resumo: RESUMO_DO_LIVRO,
  resposta: PendentesNoLivroSchema,
};
