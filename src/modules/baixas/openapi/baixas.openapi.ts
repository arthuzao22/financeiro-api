import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { RegistrarBaixaValidator } from '../validators/registrar-baixa.validator.js';
import { BaixaRegistradaSchema } from './baixas.respostas.js';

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
  'Exige baixas.registrar e também titulos.ver (devolve o título): sem uma delas, 403 sem_permissao. Paga uma',
  'parcela de título a pagar, inteira ou em parte: lança a saída na conta, abate a parcela e, na última, liquida o',
  'título. principal = valorPago − multa − juros + desconto; só ele abate a parcela. multa, juros e desconto',
  'ausentes valem 0.00; diferentes dos calculados pela regra da parcela são aceitos e ficam na auditoria. A conta',
  'pode ficar negativa. dataEfetiva pode ser anterior à aprovação do título. Recusas, nesta ordem: título inexistente',
  '→ 404; Idempotency-Key que já pagou com outros dados → 409 idempotencia_conflito (com os mesmos, 201 com a baixa',
  'já gravada e o título de agora); versao do título diferente → 409 estado_alterado (detalhes.versao); título a',
  'receber → 422 titulo_nao_e_a_pagar; aguardando aprovação ou rejeitado → 422 aprovacao_pendente',
  '(detalhes.status); liquidado ou cancelado → 409 transicao_invalida (detalhes.de); parcela de outro título ou',
  'cancelada → 404; 422 parcela_liquidada; 422 data_efetiva_futura (detalhes.hoje, no fuso da empresa); 422',
  'baixa_sem_principal; 422 desconto_acima_do_principal; 422 baixa_acima_do_saldo (detalhes.saldo); 422',
  'conta_inexistente ou conta_inativa (detalhes.contaId); 422 movimentacao_antes_do_corte',
  '(detalhes.dataSaldoInicial); 403 sem_permissao se a permissão, o vínculo ou a empresa caiu no meio do pedido; 422',
  'baixa_acima_do_aprovado (detalhes.limite, informado e excesso: multa e juros somados nas baixas da parcela), só no',
  'título que passou por aprovação: passam o previsto na regra da parcela mais 2% do principal pago ou R$ 50,00, o',
  'que for menor; 422 encargos_exigem_aprovacao (detalhes.limite, informado e excesso: multa e juros somados nas',
  'baixas da parcela; totalComEncargos: o valor do título mais multa e juros de todas as parcelas), só no título que não passou por aprovação, com o módulo de',
  'aprovações contratado e multa ou juros nesta baixa: o total não pode alcançar o valor mínimo da próxima regra de',
  'aprovação e, se uma regra já vale para o valor do título, multa e juros seguem o mesmo limite do título aprovado;',
  '422 saldo_fora_do_limite. Recusa não grava nada. 409',
  'baixa_ja_registrada: outra requisição com a mesma chave gravou no meio desta. Auditoria baixa.pagar.',
  'A resposta fica guardada com a Idempotency-Key: refazer depois de uma recusa exige chave nova. Repetir a mesma',
  'chave é só para quem não recebeu a resposta; com requisicao_em_andamento persistente, releia o título antes de',
  'usar outra chave, porque a baixa pode já ter sido gravada. Na repetição, versao não é comparada.',
  'Limite de escritas de títulos compartilhado (30 por minuto).',
].join(' ');

const REGISTRAR: RotaDocumentada = {
  metodo: 'post',
  caminho: '/titulos/:id/baixas',
  operacao: 'baixas.registrar',
  tag: 'Baixas',
  resumo: RESUMO,
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'baixas.registrar',
  regras: ['RN-01', 'RN-03', 'RN-04', 'RN-06', 'RN-09', 'RN-13', 'RN-18'],
  idempotente: true,
  corpo: new RegistrarBaixaValidator().paraOpenApi(),
  resposta: BaixaRegistradaSchema,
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
    [PROIBIDO]: ['csrf_invalido', 'sem_organizacao_ativa', 'sem_permissao'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: [
      'estado_alterado',
      'transicao_invalida',
      'baixa_ja_registrada',
      'idempotencia_conflito',
      'requisicao_em_andamento',
    ],
    [REGRA_VIOLADA]: [
      'titulo_nao_e_a_pagar',
      'aprovacao_pendente',
      'parcela_liquidada',
      'data_efetiva_futura',
      'baixa_sem_principal',
      'desconto_acima_do_principal',
      'baixa_acima_do_saldo',
      'conta_inexistente',
      'conta_inativa',
      'movimentacao_antes_do_corte',
      'baixa_acima_do_aprovado',
      'encargos_exigem_aprovacao',
      'saldo_fora_do_limite',
    ],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};

/** Baixas de títulos (S6.4b). */
export const ROTAS_BAIXAS: readonly RotaDocumentada[] = [REGISTRAR];
