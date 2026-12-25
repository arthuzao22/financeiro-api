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
  '(detalhes.saldo). Não confere a conta, a data de corte nem o saldo dela depois da baixa, o',
  'comprovante nem, ao pagar, o limite de multa e juros, que ainda não aparece aqui: a baixa pode ser',
  'recusada por eles.',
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
  regras: ['RN-01', 'RN-03', 'RN-06', 'RN-09', 'RN-13'],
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
