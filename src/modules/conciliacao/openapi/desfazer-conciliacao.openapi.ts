import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { DesfazerConciliacaoValidator } from '../validators/desfazer-conciliacao.validator.js';
import { ConciliacaoSchema } from './conciliacao.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
} = StatusHttp;

const RESUMO = [
  'Desliga a conciliação, sempre inteira: as linhas do extrato voltam a pendentes, e as movimentações continuam',
  'no livro, livres para conciliar de novo ou estornar. Não muda saldo, livro, parcela, título, DRE nem fluxo de',
  'caixa. Para trocar um item só, desfaça e concilie de novo. Vale em conta inativa e não tem prazo; quem',
  'conciliou também pode desfazer. Exige só conciliacao.desfazer. Responde a conciliação desfeita, com os mesmos',
  'ids, sem ordem definida, e acoesPermitidas vazia. A desfeita não volta: conciliar de novo cria outra. O',
  'lançamento criado a partir da linha não é estornado: enquanto ele valer e estiver livre, a linha não aceita',
  'outro lançamento (409 linha_ja_lancada) e a importação dela não se desfaz (422 importacao_com_lancamento).',
  'Ordem das recusas: 400, 401, 403 e 429; 404 (inexistente ou de outra empresa); 403 se o módulo ou a permissão',
  'caiu enquanto o pedido esperava a conta; 409 transicao_invalida (já desfeita); 422 justificativa_obrigatoria',
  '(ausente ou com menos de 10 caracteres). Recusa não grava nada. A resposta fica guardada por 48 h com a',
  'Idempotency-Key, inclusive a recusa 4xx: tentar de novo depois de uma recusa exige chave nova. Auditoria:',
  'conciliacao.desfazer, com a justificativa. Limite de escritas compartilhado com os títulos (30 por minuto).',
].join(' ');

/** POST /conciliacao/:id/desfazer (S7.8b). */
export const ROTA_DESFAZER_CONCILIACAO: RotaDocumentada = {
  metodo: 'post',
  caminho: '/conciliacao/:id/desfazer',
  operacao: 'conciliacao.desfazer',
  tag: 'Conciliação',
  resumo: RESUMO,
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'conciliacao.desfazer',
  regras: ['RN-01', 'RN-06', 'RN-17', 'RN-18', 'RN-19'],
  idempotente: true,
  corpo: new DesfazerConciliacaoValidator().paraOpenApi(),
  resposta: ConciliacaoSchema,
  erros: [
    REQUISICAO_INVALIDA,
    NAO_AUTENTICADO,
    PROIBIDO,
    NAO_ENCONTRADO,
    CONFLITO,
    REGRA_VIOLADA,
    LIMITE_EXCEDIDO,
    INDISPONIVEL,
  ],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
    [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
    [PROIBIDO]: ['csrf_invalido', 'sem_organizacao_ativa', 'modulo_inativo', 'sem_permissao'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: ['transicao_invalida', 'idempotencia_conflito', 'requisicao_em_andamento'],
    [REGRA_VIOLADA]: ['justificativa_obrigatoria'],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};
