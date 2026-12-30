import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { ConciliarValidator } from '../validators/conciliar.validator.js';
import { ConciliacaoSchema } from './conciliacao.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
  CRIADO,
} = StatusHttp;

const RESUMO = [
  'Diz quais linhas do extrato são quais movimentações do livro, de 1 a 500 por lado. Só liga: não muda saldo,',
  'livro, parcela, título, DRE nem fluxo de caixa. A soma com sinal das linhas tem de ser igual à das',
  'movimentações, ao centavo (entrada soma, saída subtrai); a diferença, como uma tarifa, vira antes uma',
  'movimentação. Não há limite de dias entre as datas nem é preciso que o par tenha sido sugerido. Vale para',
  'movimentação de qualquer tipo, também a já estornada, o estorno e o ajuste de saldo; na transferência, cada',
  'perna concilia na conta dela. Para uma parcela, registre a baixa e concilie a movimentação dela. Ordem das',
  'recusas: 400 validacao (lista vazia, com mais de 500 ou com id repetido); 422 conta_inexistente (ou de outra',
  'empresa) e conta_inativa, com detalhes.contaId; 422 extrato_linha_inexistente (ou de outra empresa ou conta)',
  'e extrato_linha_anulada (a importação foi desfeita), com detalhes.linhaIds; 422 movimentacao_inexistente (ou',
  'de outra empresa ou conta), com detalhes.movimentacaoIds; 409 linha_ja_conciliada, com detalhes.linhaIds;',
  '409 movimentacao_ja_conciliada, com detalhes.movimentacaoIds; 422 conciliacao_soma_diferente, com',
  'detalhes.totalDoExtrato, totalDoLivro e diferenca (extrato menos livro). Quem perde o módulo ou a permissão',
  'enquanto o pedido espera a conta recebe 403. Recusa não grava nada. Enquanto',
  'conciliada, a movimentação não se estorna e a importação da linha não se desfaz; para voltar atrás, POST',
  '/conciliacao/{id}/desfazer. A resposta fica guardada',
  'por 48 h com a Idempotency-Key, inclusive a recusa 4xx: tentar de novo exige chave nova. Auditoria:',
  'conciliacao.conciliar. Limite de escritas compartilhado com os títulos (30 por minuto).',
].join(' ');

/** POST /conciliacao (S7.7a). */
export const ROTA_CONCILIAR: RotaDocumentada = {
  metodo: 'post',
  caminho: '/conciliacao',
  operacao: 'conciliacao.conciliar',
  tag: 'Conciliação',
  resumo: RESUMO,
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'conciliacao.operar',
  regras: ['RN-01', 'RN-06', 'RN-18', 'RN-19', 'RN-20'],
  idempotente: true,
  corpo: new ConciliarValidator().paraOpenApi(),
  resposta: ConciliacaoSchema,
  sucesso: CRIADO,
  erros: [
    REQUISICAO_INVALIDA,
    NAO_AUTENTICADO,
    PROIBIDO,
    CONFLITO,
    REGRA_VIOLADA,
    LIMITE_EXCEDIDO,
    INDISPONIVEL,
  ],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
    [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
    [PROIBIDO]: ['csrf_invalido', 'sem_organizacao_ativa', 'modulo_inativo', 'sem_permissao'],
    [CONFLITO]: [
      'linha_ja_conciliada',
      'movimentacao_ja_conciliada',
      'idempotencia_conflito',
      'requisicao_em_andamento',
    ],
    [REGRA_VIOLADA]: [
      'conta_inexistente',
      'conta_inativa',
      'extrato_linha_inexistente',
      'extrato_linha_anulada',
      'movimentacao_inexistente',
      'conciliacao_soma_diferente',
    ],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};
