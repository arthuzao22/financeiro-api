import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { EstornarValidator } from '../validators/estornar.validator.js';
import { EstornoSchema } from './estorno.respostas.js';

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
  'Exige baixas.estornar e também titulos.ver: sem uma delas, 403 sem_permissao. Quem baixou pode estornar.',
  'Desfaz uma baixa, uma transferência, uma tarifa, um rendimento ou um ajuste de saldo: o id é o da',
  'movimentação (na baixa, baixas[].id em GET /titulos/{id}). O que não é baixa exige também o módulo',
  'bancario e bancario.movimentar. A original não muda; entra no livro uma movimentação inversa, de mesma',
  'conta e valor, na dataEfetiva. A transferência é desfeita nas duas contas, pelo id de qualquer perna: a',
  'pedida volta em estorno e a outra em estornoDaOutraPerna, com o mesmo parId. É sempre a movimentação',
  'inteira: se ela pagou várias parcelas, de um ou mais títulos, todas são desfeitas juntas, nunca uma só.',
  'Antes de estornar, avise quando titulo.baixas[].pagouOutrosTitulos for true e mostre',
  'valorDaMovimentacao. dataEfetiva é obrigatória, da data da original até hoje no fuso da empresa: a da',
  'original em erro de digitação, a da devolução quando o banco devolveu o pagamento. O saldo da conta anda',
  'na hora, e a conta pode ficar negativa. O que a baixa reabre: volta a ser devido o principal; multa,',
  'juros e desconto da baixa deixam de contar. A parcela volta para aberta ou, se sobrou outra baixa,',
  'parcial; o título liquidado volta para aberto, e a versao de todo título pago sobe uma vez: releia antes',
  'de baixar de novo. A aprovação e o teto aprovado de multa e juros são mantidos: pagar de novo não pede',
  'nova aprovação. O agendamento e os comprovantes ficam. O pedido de excesso pendente continua; o que a',
  'liquidação cancelou não volta. Ordem das recusas: 400, 401, 403 e 429; 422 justificativa_obrigatoria',
  '(ausente ou com menos de 10 caracteres; acima de 500, 400 validacao); 404 nao_encontrado (inexistente ou',
  'de outra empresa); no que não é baixa, 403 modulo_inativo (detalhes.modulo) e 403 sem_permissao',
  '(detalhes.permissao); se a chave já gravou um estorno, 403 se o acesso caiu ou 409 idempotencia_conflito',
  '(outra movimentação, mesmo que a outra perna da transferência, ou outra data); 422 data_efetiva_futura',
  '(detalhes.hoje); 422 estorno_nao_estornavel (é ela mesma um estorno: para refazer, lance de novo); 409',
  'estorno_existente (detalhes.estornoId; sem detalhes se outro estorno gravou no meio deste); 422',
  'estorno_antes_da_movimentacao (detalhes.dataEfetiva, a da original); 422 conta_inativa',
  '(detalhes.contaId; na transferência com as duas inativas, a da movimentação pedida: reative a conta e',
  'estorne com chave',
  'nova); 403 modulo_inativo ou sem_permissao se o módulo, a permissão, o vínculo ou a empresa caiu no meio',
  'do pedido; 422 saldo_fora_do_limite. Recusa não grava nada. A resposta fica guardada por 48 h com a',
  'Idempotency-Key, inclusive a recusa 4xx: refazer depois de uma recusa exige chave nova. Repetir a chave',
  'é só para quem não recebeu a resposta: depois das 48 h, a mesma movimentação com a mesma data responde',
  '201 com o estorno já gravado e os títulos de agora, mesmo pagos de novo (a justificativa não é',
  'comparada). Auditoria, com a justificativa: na baixa, um baixa.estornar por parcela, na movimentação',
  'original; no resto, um movimentacao.estornar (na transferência, na perna de saída). Não envia',
  'notificação. Limite de escritas de títulos compartilhado (30 por minuto).',
].join(' ');

/**
 * POST /movimentacoes/:id/estornar (S6.7, D83; S6.8b, D84). O módulo do que não é baixa, só o service exige.
 */
export const ROTA_ESTORNAR: RotaDocumentada = {
  metodo: 'post',
  caminho: '/movimentacoes/:id/estornar',
  operacao: 'movimentacoes.estornar',
  tag: 'Baixas',
  resumo: RESUMO,
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'baixas.estornar',
  regras: ['RN-01', 'RN-03', 'RN-04', 'RN-05', 'RN-13', 'RN-17', 'RN-18'],
  idempotente: true,
  corpo: new EstornarValidator().paraOpenApi(),
  resposta: EstornoSchema,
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
    [PROIBIDO]: ['csrf_invalido', 'sem_organizacao_ativa', 'sem_permissao', 'modulo_inativo'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: ['estorno_existente', 'idempotencia_conflito', 'requisicao_em_andamento'],
    [REGRA_VIOLADA]: [
      'justificativa_obrigatoria',
      'data_efetiva_futura',
      'estorno_nao_estornavel',
      'estorno_antes_da_movimentacao',
      'conta_inativa',
      'saldo_fora_do_limite',
    ],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};
