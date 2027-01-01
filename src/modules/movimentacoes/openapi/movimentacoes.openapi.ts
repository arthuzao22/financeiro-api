import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { ExtratoDaContaValidator } from '../validators/extrato-da-conta.validator.js';
import { ListarMovimentacoesValidator } from '../validators/listar-movimentacoes.validator.js';
import { ExtratoSchema, MovimentacaoSchema, SaldosSchema } from './movimentacoes.respostas.js';

const { REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, REGRA_VIOLADA, LIMITE_EXCEDIDO } =
  StatusHttp;

const RESUMO_DA_LISTA = [
  'O livro da empresa ativa: tudo que entrou e saiu das contas, uma linha por movimentação, da dataEfetiva',
  'mais nova para a mais antiga (e por id), por cursor. Exige titulos.ver e também cadastros.ver: sem uma',
  'delas, 403 sem_permissao na rota inteira. Filtros opcionais, combinados com E: contaId, inicio e fim',
  '(inclusivos), tipo, sentido, origem, conciliacaoId (as desta conciliação ativa), situacaoConciliacao e',
  'busca na descrição. situacaoConciliacao diz se a linha espera o extrato do banco, e muda sem ninguém tocar',
  'nela: importar ou desfazer uma importação muda o período do extrato da conta. Com esse filtro, a linha que',
  'muda de situação no meio da leitura sai ou entra na lista: recarregue. A baixa de várias parcelas é uma',
  'linha só, com o total e todos os titulos; a transferência são duas, uma por conta. A estornada e o estorno',
  'aparecem os dois, cada um na sua data: nada some do livro. O estorno traz pessoa, titulos e categoria da original. Linhas',
  'de um dia do extrato: contaId e o mesmo dia em inicio e fim. Entre páginas nada se repete nem é pulado;',
  'o que for lançado em data já lida só aparece ao recarregar. Não há total por filtro: somar originais e',
  'estornos num recorte qualquer enganaria (com tipo=tarifa, a tarifa desfeita contaria e o estorno dela',
  'não). Para totais, use GET /contas/{id}/extrato e GET /contas/saldos.',
].join(' ');

const RESUMO_DO_EXTRATO = [
  'O extrato de uma conta por dia: saldo anterior, entradas, saídas e saldo no fim de cada dia, somados do',
  'livro. Exige titulos.ver e também cadastros.ver: sem uma delas, 403 sem_permissao. Dá os dias; as linhas',
  'de um dia vêm de GET /movimentacoes com contaId e o mesmo dia em inicio e fim. inicio e fim são',
  'obrigatórios, até 366 dias contando os dois (acima, 400 validacao); fim no futuro vale. Dia sem',
  'movimento não vem: vale o saldo do dia anterior ou, antes do primeiro, o saldoAnterior. inicio antes da',
  'data de corte da conta é ajustado: a resposta traz o inicio usado (mostre esse). fim antes do corte: 422',
  'extrato_antes_do_corte com detalhes.dataSaldoInicial. A estornada conta no dia dela e o estorno no dele,',
  'então os dois entram em entradas e saidas. Lançamento em data passada entra na dataEfetiva e muda o',
  'saldo daquele dia e de todos os seguintes: o extrato de um período antigo pode mudar (a lancadaEm da',
  'linha explica). Não há fechamento de período. Conta inativa tem extrato normal. Sem cursor: a resposta',
  'vem inteira.',
].join(' ');

const RESUMO_DOS_SALDOS = [
  'O saldo de agora de cada conta da empresa ativa, por nome, e o total. Todas as contas vêm, com ativo: o',
  'total soma também as inativas, que podem não estar zeradas, e as aplicações. Para mostrar só as ativas,',
  'avise que o total inclui as outras. Saldo em outra data: GET /contas/{id}/extrato. Sem o módulo',
  'bancario, o saldoAtual de cada conta continua em GET /contas. Sem paginação e sem filtro.',
].join(' ');

const COMUNS = {
  [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
  [PROIBIDO]: ['sem_organizacao_ativa', 'modulo_inativo', 'sem_permissao'],
  [LIMITE_EXCEDIDO]: ['limite_excedido'],
};

/** GET /movimentacoes (S6.9b, D85). */
const LISTAR: RotaDocumentada = {
  metodo: 'get',
  caminho: '/movimentacoes',
  operacao: 'movimentacoes.listar',
  tag: 'Movimentações',
  resumo: RESUMO_DA_LISTA,
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'titulos.ver',
  regras: ['RN-01', 'RN-04', 'RN-06'],
  consulta: new ListarMovimentacoesValidator().paraOpenApi(),
  paginada: true,
  resposta: MovimentacaoSchema.array(),
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
  codigos: { ...COMUNS, [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'] },
};

/** GET /contas/:id/extrato (S6.9c, D85 d a h). */
const EXTRATO: RotaDocumentada = {
  metodo: 'get',
  caminho: '/contas/:id/extrato',
  operacao: 'contas.extrato',
  tag: 'Contas',
  resumo: RESUMO_DO_EXTRATO,
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'titulos.ver',
  regras: ['RN-01', 'RN-04', 'RN-06'],
  consulta: new ExtratoDaContaValidator().paraOpenApi(),
  resposta: ExtratoSchema,
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, REGRA_VIOLADA, LIMITE_EXCEDIDO],
  codigos: {
    ...COMUNS,
    [REQUISICAO_INVALIDA]: ['validacao'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [REGRA_VIOLADA]: ['extrato_antes_do_corte'],
  },
};

/** GET /contas/saldos (S6.9d, D85 i, j). */
const SALDOS: RotaDocumentada = {
  metodo: 'get',
  caminho: '/contas/saldos',
  operacao: 'contas.saldos',
  tag: 'Contas',
  resumo: RESUMO_DOS_SALDOS,
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'cadastros.ver',
  regras: ['RN-06'],
  resposta: SaldosSchema,
  erros: [NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
  codigos: COMUNS,
};

/** As consultas do livro (S6.9). */
export const ROTAS_DO_LIVRO: readonly RotaDocumentada[] = [LISTAR, EXTRATO, SALDOS];
