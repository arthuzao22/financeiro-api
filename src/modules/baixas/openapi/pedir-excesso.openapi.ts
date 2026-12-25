import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { PedirExcessoValidator } from '../validators/pedir-excesso.validator.js';
import { PedidoDeExcessoSchema } from './pedido-de-excesso.respostas.js';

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
  'Exige baixas.registrar e também titulos.ver: sem uma delas, 403 sem_permissao. Pede a aprovação da multa',
  'e dos juros de um pagamento que POST /titulos/{id}/baixas recusou com baixa_acima_do_aprovado ou',
  'encargos_exigem_aprovacao: mande os mesmos dados, sem descricao. Não paga nada nem muda o título, e a',
  'versao dele continua a mesma. Aprovado o pedido, refaça a baixa com outra Idempotency-Key. O teto é',
  'calculado aqui: multa e juros das baixas não estornadas da parcela mais os deste pagamento; limite e',
  'excesso são os da recusa da baixa. Até a decisão, a parcela segue aceitando pagamento dentro do limite.',
  'Quem decide: a regra de aprovação que vale para o valor do título mais este teto e, em cada outra',
  'parcela, o maior entre a multa e os juros pagos, o teto aprovado e o teto pedido; se o total passa do',
  'valor máximo de todas, a mais restritiva entre as alcançadas; no título aprovado que não alcançou outra',
  'regra, ou sem o módulo de aprovações, a mesma regra que aprovou o título. Quem pediu não decide. Já',
  'havendo pedido pendente na parcela: com o mesmo teto, a mesma regra e os mesmos níveis, volta o atual,',
  'com os valores da hora em que foi feito (201 com nova false); senão, este o substitui e as aprovações já',
  'dadas nele se perdem (nova true). Só para título a pagar. Recusas: as da baixa, na mesma ordem e com os',
  'mesmos detalhes; logo depois da versao, 422 titulo_nao_e_a_pagar, se o título é a receber; e por último',
  '422 excesso_desnecessario, se a mesma baixa passaria agora, ou 422 teto_fora_do_limite, se a multa e os',
  'juros somados passam de 9999999999999.99. Recusa não grava nada. Avisa quem pode decidir ou, se ninguém',
  'puder, os administradores. Auditoria aprovacao.abrir (e aprovacao.substituir). Limite de escritas de',
  'títulos compartilhado (30 por minuto).',
].join(' ');

/** POST /titulos/:id/baixas/excesso (S6.4e3). */
export const ROTA_PEDIR_EXCESSO: RotaDocumentada = {
  metodo: 'post',
  caminho: '/titulos/:id/baixas/excesso',
  operacao: 'baixas.pedirExcesso',
  tag: 'Baixas',
  resumo: RESUMO,
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'baixas.registrar',
  regras: ['RN-06', 'RN-08', 'RN-09', 'RN-13', 'RN-18'],
  idempotente: true,
  corpo: new PedirExcessoValidator().paraOpenApi(),
  resposta: PedidoDeExcessoSchema,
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
    [CONFLITO]: ['estado_alterado', 'transicao_invalida', 'idempotencia_conflito', 'requisicao_em_andamento'],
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
      'excesso_desnecessario',
      'teto_fora_do_limite',
    ],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};
