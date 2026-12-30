import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AceitarSugestoesValidator } from '../validators/aceitar-sugestoes.validator.js';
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
  CRIADO,
} = StatusHttp;

const RESUMO = [
  'Concilia de uma vez, tudo ou nada, de 1 a 100 pares de linha e movimentação sugeridos por GET',
  '/conciliacao/sugestoes com confiança alta. O servidor recalcula tudo na hora: só passa o que ainda é alta.',
  'Exige as permissões do GET: conciliacao.operar, titulos.ver e cadastros.ver. Só liga: não muda saldo, livro,',
  'parcela, título, DRE nem fluxo de caixa. Cria uma conciliação por par e responde todas, na ordem do corpo.',
  'Ordem das recusas: 400 validacao (nenhum par, mais de 100, linha ou movimentação repetida); 404 (conta',
  'inexistente ou de outra empresa); 422 conta_inativa, com detalhes.contaId; 422 sugestao_mudou, com',
  'detalhes.pares, todos os que não são alta agora, na ordem do corpo e no formato do corpo: a linha foi',
  'conciliada, anulada ou não é da conta, a movimentação foi estornada ou conciliada, apareceu outra igual, os',
  'valores são diferentes ou o id é de parcela. Leia as sugestões de novo e envie outro lote. Leia o GET',
  'com limite de até 100: até 100 pares de uma mesma página sempre cabem num pedido;',
  'juntando páginas de conta com muitos lançamentos iguais, os que',
  'passarem do que dá para comparar de uma vez também vêm em detalhes.pares: envie-os em lote separado. Se algo',
  'mudar enquanto o pedido espera a conta: 422 conta_inexistente, conta_inativa e extrato_linha_anulada, 409',
  'linha_ja_conciliada e movimentacao_ja_conciliada, como em POST /conciliacao, com todos os ids em detalhes, ou',
  '422 sugestao_mudou se a movimentação foi estornada; quem perde o módulo ou uma das permissões recebe 403.',
  'Recusa não grava nada. A resposta fica guardada por 48 h com a Idempotency-Key, inclusive a recusa 4xx: tentar',
  'de novo exige chave nova. Auditoria: conciliacao.conciliar por par, com aceiteEmLote. O lote conta como uma',
  'escrita no limite compartilhado com os títulos (30 por minuto).',
].join(' ');

/** POST /conciliacao/sugestoes/aceitar (S7.7c). */
export const ROTA_ACEITAR_SUGESTOES: RotaDocumentada = {
  metodo: 'post',
  caminho: '/conciliacao/sugestoes/aceitar',
  operacao: 'conciliacao.aceitarSugestoes',
  tag: 'Conciliação',
  resumo: RESUMO,
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'conciliacao.operar',
  regras: ['RN-01', 'RN-06', 'RN-18', 'RN-19', 'RN-20'],
  idempotente: true,
  corpo: new AceitarSugestoesValidator().paraOpenApi(),
  resposta: ConciliacaoSchema.array(),
  sucesso: CRIADO,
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
    [CONFLITO]: [
      'linha_ja_conciliada',
      'movimentacao_ja_conciliada',
      'idempotencia_conflito',
      'requisicao_em_andamento',
    ],
    [REGRA_VIOLADA]: ['conta_inexistente', 'conta_inativa', 'sugestao_mudou', 'extrato_linha_anulada'],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};
