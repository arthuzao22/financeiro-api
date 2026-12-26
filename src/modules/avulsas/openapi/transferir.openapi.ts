import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { TransferirValidator } from '../validators/transferir.validator.js';
import { TransferenciaSchema } from './avulsas.respostas.js';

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
  'Passa dinheiro de uma conta para outra da mesma empresa: lança no livro uma saída na origem e uma',
  'entrada no destino, de mesmo valor e data, e os dois saldos andam na hora. Não é receita nem despesa:',
  'não tem categoria, não entra na DRE e soma zero no caixa da empresa. As contas podem ficar negativas. A',
  'tarifa que o banco cobrou é outro lançamento: POST /movimentacoes com tipo tarifa. Se o dinheiro caiu em',
  'outro dia, use a data da saída. Não passa por aprovação. Para desfazer, POST',
  '/movimentacoes/{id}/estornar com o id de qualquer uma das duas: volta sempre a transferência inteira.',
  'Não há bloqueio de duplicidade. Ordem das recusas: 400, 401, 403 modulo_inativo (módulo bancario) e',
  'sem_permissao, 429; se a chave já gravou uma transferência, 403 se o acesso caiu, 409',
  'idempotencia_conflito (outros dados) ou',
  'movimentacao_estornada (detalhes.movimentacaoId, a da saída); 422 data_efetiva_futura (detalhes.hoje);',
  '422 transferencia_mesma_conta; na origem e depois no destino, 422 conta_inexistente (ou de outra',
  'empresa), conta_inativa ou movimentacao_antes_do_corte (detalhes.dataSaldoInicial), as três com',
  'detalhes.contaId; 403 modulo_inativo ou sem_permissao se o módulo, a permissão, o vínculo ou a empresa',
  'caiu no meio do pedido; 422 saldo_fora_do_limite. Recusa não grava nada. A resposta fica guardada por 48',
  'h com a Idempotency-Key, inclusive a recusa 4xx: tentar de novo depois de uma recusa exige chave nova.',
  'Repetir a chave é só para quem não recebeu a resposta: depois das 48 h, o mesmo pedido responde 201 com',
  'a transferência já gravada. Auditoria: um movimentacao.transferir, na perna de saída. Na primeira que a',
  'conta de destino recebe, mesmo que depois estornada, os outros administradores recebem a notificação',
  'conta_primeira_transferencia. Limite de escritas compartilhado com os títulos (30 por minuto).',
].join(' ');

/** POST /transferencias (S6.8c, D84 b). */
export const ROTA_TRANSFERIR: RotaDocumentada = {
  metodo: 'post',
  caminho: '/transferencias',
  operacao: 'transferencias.criar',
  tag: 'Movimentações',
  resumo: RESUMO,
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'bancario.movimentar',
  regras: ['RN-01', 'RN-03', 'RN-04', 'RN-06', 'RN-13', 'RN-18'],
  idempotente: true,
  corpo: new TransferirValidator().paraOpenApi(),
  resposta: TransferenciaSchema,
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
    [CONFLITO]: ['idempotencia_conflito', 'movimentacao_estornada', 'requisicao_em_andamento'],
    [REGRA_VIOLADA]: [
      'data_efetiva_futura',
      'transferencia_mesma_conta',
      'conta_inexistente',
      'conta_inativa',
      'movimentacao_antes_do_corte',
      'saldo_fora_do_limite',
    ],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};
