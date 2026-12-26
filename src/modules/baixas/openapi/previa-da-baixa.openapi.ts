import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { PreviaDaBaixaValidator } from '../validators/previa-da-baixa.validator.js';
import { PreviaDaBaixaSchema } from './previa-da-baixa.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
} = StatusHttp;

const RESUMO = [
  'Exige baixas.registrar e também titulos.ver: sem uma delas, 403 sem_permissao. Calcula a multa, os',
  'juros e o desconto de uma baixa, a pagar ou a receber, sem gravar nem reservar nada. Para baixar,',
  'reenvie em POST /titulos/{id}/baixas os campos versao, parcelaId, dataEfetiva, valorPago, multa,',
  'juros e desconto como vieram: encargo omitido lá vale 0.00. Se o título mudou depois da prévia, a',
  'baixa responde 409 estado_alterado: peça outra. Recusas, nesta ordem: título inexistente → 404;',
  'aguardando aprovação ou rejeitado → 422 aprovacao_pendente (detalhes.status); liquidado ou cancelado',
  '→ 409 transicao_invalida (detalhes.de); parcela de outro título ou cancelada → 404; 422',
  'parcela_liquidada; 422 data_efetiva_futura (detalhes.hoje); 422 baixa_acima_do_saldo',
  '(detalhes.saldo). Ao pagar, limite.maximo é a maior soma de multa e juros que esta baixa aceita sem',
  'nova aprovação, e limite.acima traz a recusa que a baixa daria com os sugeridos: a prévia responde 200',
  'mesmo assim, e o excesso se pede em POST /titulos/{id}/baixas/excesso. limite null = nada limita: o',
  'título é a receber ou, sem ter passado por aprovação, nenhuma regra de aprovação o alcança, nem',
  'com multa e juros (ou o módulo de aprovações não está contratado). maximo vale para o principal e a data',
  'desta prévia: mudou um deles, peça outra, sem recalcular. Só o teto já aprovado aumenta maximo; pedido',
  'de excesso pendente, não. Não é garantia: regra, teto ou outra baixa podem mudar antes, regra que muda',
  'não altera a versao, e quem decide é a baixa. acima.limite é o acumulado da parcela, com as baixas',
  'anteriores, e não o que ainda cabe. Ao receber, desconto maior que descontoSemJustificativa exige',
  'justificativa na baixa (RN-17). Não confere a conta, a data de corte nem o saldo dela depois da baixa,',
  'nem o comprovante: a baixa pode ser recusada por eles.',
].join(' ');

/** GET /titulos/:id/baixas/previa (S6.5b). */
export const ROTA_PREVIA_DA_BAIXA: RotaDocumentada = {
  metodo: 'get',
  caminho: '/titulos/:id/baixas/previa',
  operacao: 'baixas.previa',
  tag: 'Baixas',
  resumo: RESUMO,
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'baixas.registrar',
  regras: ['RN-01', 'RN-03', 'RN-06', 'RN-09', 'RN-13', 'RN-17'],
  consulta: new PreviaDaBaixaValidator().paraOpenApi(),
  resposta: PreviaDaBaixaSchema,
  erros: [
    REQUISICAO_INVALIDA,
    NAO_AUTENTICADO,
    PROIBIDO,
    NAO_ENCONTRADO,
    CONFLITO,
    REGRA_VIOLADA,
    LIMITE_EXCEDIDO,
  ],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao'],
    [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
    [PROIBIDO]: ['sem_organizacao_ativa', 'sem_permissao'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: ['transicao_invalida'],
    [REGRA_VIOLADA]: [
      'aprovacao_pendente',
      'parcela_liquidada',
      'data_efetiva_futura',
      'baixa_acima_do_saldo',
    ],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
  },
};
