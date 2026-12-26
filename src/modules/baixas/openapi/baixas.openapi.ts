import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { RegistrarBaixaValidator } from '../validators/registrar-baixa.validator.js';
import { ROTA_BAIXA_MULTIPLA } from './baixa-multipla.openapi.js';
import { BaixaRegistradaSchema } from './baixas.respostas.js';
import { ROTA_ESTORNAR } from './estornar.openapi.js';
import { ROTA_PEDIR_EXCESSO } from './pedir-excesso.openapi.js';
import { ROTA_PREVIA_DA_BAIXA } from './previa-da-baixa.openapi.js';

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
  'Exige baixas.registrar e também titulos.ver (devolve o título): sem uma delas, 403 sem_permissao. Paga ou',
  'recebe uma parcela, inteira ou em parte: lança a saída (título a pagar) ou a entrada (a receber) na',
  'conta, abate a parcela e, na última, liquida o título. principal = valorPago − multa − juros + desconto;',
  'só ele abate a parcela. multa, juros e desconto ausentes valem 0.00; diferentes dos calculados pela regra',
  'da parcela são aceitos e ficam na auditoria. A conta pode ficar negativa. Ao receber, multa e juros não',
  'têm limite nem pedido de excesso; encargo omitido vale 0.00 (o calculado não é aplicado sozinho) e o que',
  'passa do saldo da parcela é recusado (baixa_acima_do_saldo). dataEfetiva pode ser anterior à aprovação do',
  'título. Recusas, nesta ordem: título inexistente → 404; Idempotency-Key já usada numa baixa com outros',
  'dados → 409 idempotencia_conflito; com os mesmos, 201 com a baixa já gravada e o título de agora ou, se',
  'ela já foi estornada, 409 baixa_estornada (detalhes.movimentacaoId): para pagar de novo, use chave nova',
  '(por até 48 h, a mesma chave ainda devolve a resposta guardada, mesmo depois do estorno); versao do',
  'título diferente → 409 estado_alterado (detalhes.versao); aguardando aprovação ou rejeitado → 422',
  'aprovacao_pendente (detalhes.status); liquidado ou cancelado → 409 transicao_invalida (detalhes.de);',
  'parcela de outro título ou cancelada → 404; 422 parcela_liquidada; 422 data_efetiva_futura',
  '(detalhes.hoje, no fuso da empresa); 422 baixa_sem_principal; 422 desconto_acima_do_principal; 422',
  'baixa_acima_do_saldo (detalhes.saldo); 422 conta_inexistente ou conta_inativa (detalhes.contaId); 422',
  'movimentacao_antes_do_corte (detalhes.contaId e dataSaldoInicial); com comprovanteArquivoId, 422',
  'arquivo_inexistente ou arquivo_nao_confirmado (detalhes.arquivoId), 422 arquivo_de_outra_categoria',
  '(detalhes.arquivoId e esperada) e 409 anexo_ja_vinculado (detalhes.anexoId) se o arquivo já é anexo ativo',
  'deste título; 403 sem_permissao se a permissão, o vínculo ou a empresa caiu no meio do pedido; 422',
  'baixa_acima_do_aprovado (detalhes.limite, informado e excesso: multa e juros somados nas baixas da',
  'parcela), só no título que passou por aprovação: passam o previsto na regra da parcela mais 2% do',
  'principal pago ou R$ 50,00, o que for menor; 422 encargos_exigem_aprovacao (detalhes.limite, informado e',
  'excesso: multa e juros somados nas baixas da parcela; totalComEncargos: o valor do título mais multa e',
  'juros de todas as parcelas), só no título que não passou por aprovação, com o módulo de aprovações',
  'contratado e multa ou juros nesta baixa: o total não pode alcançar o valor mínimo da próxima regra de',
  'aprovação e, se uma regra já vale para o valor do título, multa e juros seguem o mesmo limite do título',
  'aprovado; nos dois limites de multa e juros vale o teto aprovado da parcela',
  '(titulo.parcelas[].excesso.tetoAprovado), se for maior: limite é o maior dos dois, nunca a soma, e as',
  'outras parcelas que estão dentro do teto delas não ocupam a faixa de aprovação, mas entram em',
  'totalComEncargos; nas duas recusas, POST /titulos/{id}/baixas/excesso pede a aprovação; 422',
  'saldo_fora_do_limite. Liquidar a parcela cancela o pedido de excesso pendente dela, sem aviso; a baixa',
  'parcial o mantém. Recusa não grava nada. 409 baixa_ja_registrada: outra requisição com a mesma chave',
  'gravou no meio desta. Auditoria baixa.pagar ou baixa.receber. Nome, documento ou dados bancários da',
  'pessoa alterados depois da aprovação não recusam a baixa: voltam em cadastroAlterado e ficam na',
  'auditoria. Antes de baixar, GET /titulos/{id}/baixas/previa traz a multa, os juros e o desconto',
  'sugeridos, o limite de multa e juros ao pagar e também cadastroAlterado, que ao receber é sempre',
  'false. comprovanteArquivoId é opcional e entra na mesma transação, como anexo comprovante ligado à baixa',
  '(titulo.anexos[].movimentacaoId; auditoria titulo.anexar): arquivo inválido recusa a baixa inteira. Só',
  'pede as permissões desta rota, e o pedido de excesso não o recebe. Depois da baixa, use POST',
  '/titulos/{id}/anexos com movimentacaoId. Na chave já usada, um comprovante que nunca foi ligado à baixa →',
  '409 idempotencia_conflito; pedido sem ele não é comparado, e a repetição nunca anexa. A resposta fica',
  'guardada com a Idempotency-Key: refazer depois de uma recusa exige chave nova. Repetir a mesma chave é só',
  'para quem não recebeu a resposta; com requisicao_em_andamento persistente, releia o título antes de usar',
  'outra chave, porque a baixa pode já ter sido gravada. Na repetição, versao não é comparada. Limite de',
  'escritas de títulos compartilhado (30 por minuto).',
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
  regras: ['RN-01', 'RN-03', 'RN-04', 'RN-05', 'RN-06', 'RN-09', 'RN-13', 'RN-18'],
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
      'anexo_ja_vinculado',
      'baixa_ja_registrada',
      'baixa_estornada',
      'idempotencia_conflito',
      'requisicao_em_andamento',
    ],
    [REGRA_VIOLADA]: [
      'aprovacao_pendente',
      'parcela_liquidada',
      'data_efetiva_futura',
      'baixa_sem_principal',
      'desconto_acima_do_principal',
      'baixa_acima_do_saldo',
      'conta_inexistente',
      'conta_inativa',
      'movimentacao_antes_do_corte',
      'arquivo_inexistente',
      'arquivo_nao_confirmado',
      'arquivo_de_outra_categoria',
      'baixa_acima_do_aprovado',
      'encargos_exigem_aprovacao',
      'saldo_fora_do_limite',
    ],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};

/**
 * Baixas a pagar (S6.4b) e a receber (S6.5), a prévia (S6.5b), o pedido de excesso de encargos (S6.4e3), a
 * baixa de várias parcelas (S6.6c) e o estorno (S6.7c).
 */
export const ROTAS_BAIXAS: readonly RotaDocumentada[] = [
  REGISTRAR,
  ROTA_PREVIA_DA_BAIXA,
  ROTA_PEDIR_EXCESSO,
  ROTA_BAIXA_MULTIPLA,
  ROTA_ESTORNAR,
];
