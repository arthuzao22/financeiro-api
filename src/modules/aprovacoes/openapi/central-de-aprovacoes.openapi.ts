import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AprovarEmLoteValidator } from '../validators/aprovar-em-lote.validator.js';
import { AprovarSolicitacaoValidator } from '../validators/aprovar-solicitacao.validator.js';
import { RejeitarSolicitacaoValidator } from '../validators/rejeitar-solicitacao.validator.js';
import { SolicitacaoDeAprovacaoSchema } from './central-de-aprovacoes.respostas.js';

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

const SEGREGACAO = [
  'aprovador_e_criador',
  'aprovador_e_editor',
  'aprovador_e_solicitante',
  'aprovador_fora_do_nivel',
  'aprovador_ja_decidiu',
];

const DECISAO = [
  'O :id e a versao são da solicitação, não do título. A empresa vem da sessão.',
  'Recusas, nesta ordem: versao diferente → 409 estado_alterado (detalhes.versao); solicitação já encerrada →',
  '409 transicao_invalida; vínculo suspenso ou sem titulos.aprovar agora → 403 sem_permissao; quem criou o',
  'título → 403 aprovador_e_criador; quem fez edição sensível desde a última aprovação (ou desde a criação) →',
  '403 aprovador_e_editor; no excesso, quem o pediu desde a última decisão da parcela → 403',
  'aprovador_e_solicitante; quem não é aprovador do nível atual → 403 aprovador_fora_do_nivel; quem já decidiu',
  'nesta solicitação, em qualquer nível → 403 aprovador_ja_decidiu. Vale a regra como era ao abrir. Decisão é',
  'definitiva. Duas pessoas ao mesmo tempo: uma grava e a outra recebe 409, relê e decide.',
  'Limite próprio: 30 decisões por minuto por usuário na empresa ativa (429 limite_excedido).',
  'Com a assinatura vencida, a empresa decide o que ficou pendente; depois da última pendência o módulo desliga',
  'e repetir a mesma Idempotency-Key responde 403 modulo_inativo, embora a decisão esteja gravada: confira o histórico de aprovação do título.',
].join(' ');

/** Módulo por plano: o 403 `modulo_inativo` é acrescentado pelo gerador. */
const COMUM = {
  metodo: 'post',
  tag: 'Aprovações',
  acesso: 'sessao',
  modulo: 'aprovacoes',
  permissao: 'titulos.aprovar',
  idempotente: true,
  resposta: SolicitacaoDeAprovacaoSchema,
} as const;

const CODIGOS = {
  [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
  [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
  [PROIBIDO]: ['csrf_invalido', ...SEGREGACAO],
  [NAO_ENCONTRADO]: ['nao_encontrado'],
  [CONFLITO]: ['estado_alterado', 'transicao_invalida', 'idempotencia_conflito', 'requisicao_em_andamento'],
  [LIMITE_EXCEDIDO]: ['limite_excedido'],
  [INDISPONIVEL]: ['limite_indisponivel'],
};
const ERROS = [
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
];

const APROVAR: RotaDocumentada = {
  ...COMUM,
  caminho: '/aprovacoes/:id/aprovar',
  operacao: 'aprovacoes.aprovar',
  resumo: [
    'Aprova no nível atual. Faltando gente no nível, só registra; com o mínimo, avança; no último nível a',
    'solicitação fica aprovada e o título, aberto, com aprovadoEm do servidor. No pedido de excesso de multa e',
    'juros (excesso preenchido), só a solicitação muda: o título continua aberto, na mesma versao.',
    DECISAO,
    'Auditado em aprovacao.registrar_aprovacao, aprovacao.avancar_nivel ou aprovacao.aprovar e, na aprovação do título, titulo.aprovar (RN-18).',
  ].join(' '),
  regras: ['RN-08', 'RN-09', 'RN-18'],
  corpo: new AprovarSolicitacaoValidator().paraOpenApi(),
  erros: ERROS,
  codigos: CODIGOS,
};

const REJEITAR: RotaDocumentada = {
  ...COMUM,
  caminho: '/aprovacoes/:id/rejeitar',
  operacao: 'aprovacoes.rejeitar',
  resumo: [
    'Rejeita no nível atual: uma rejeição encerra a solicitação, e o título fica rejeitado. No',
    'pedido de excesso de multa e juros (excesso preenchido), só a solicitação muda: o título continua aberto.',
    DECISAO,
    'Por último, justificativa ausente ou com menos de 10 caracteres → 422 justificativa_obrigatoria; mais de 500 → 400.',
    'Auditado em aprovacao.rejeitar e, na rejeição do título, titulo.rejeitar, com a justificativa (RN-18).',
  ].join(' '),
  regras: ['RN-08', 'RN-12', 'RN-17', 'RN-18'],
  corpo: new RejeitarSolicitacaoValidator().paraOpenApi(),
  erros: [...ERROS, REGRA_VIOLADA],
  codigos: { ...CODIGOS, [REGRA_VIOLADA]: ['justificativa_obrigatoria'] },
};

const APROVAR_EM_LOTE: RotaDocumentada = {
  ...COMUM,
  caminho: '/aprovacoes/lote',
  operacao: 'aprovacoes.aprovarEmLote',
  resumo: [
    'Aprova de 1 a 50 solicitações de uma vez, tudo ou nada; cada uma como em POST /aprovacoes/{id}/aprovar.',
    'Aceita juntos aprovações de título e pedidos de excesso de multa e juros. Só aprova: rejeitar pede',
    'justificativa por solicitação. id e versao são da solicitação; id repetido → 400.',
    'Se alguma não pode ser aprovada → 422 lote_recusado e nada é gravado: detalhes.recusados traz todas as',
    'recusadas, na ordem do corpo, como { id, codigo, versao? }. O codigo é nao_encontrado, estado_alterado (com',
    `a versao atual), transicao_invalida, ${SEGREGACAO.join(', ')}.`,
    'O formato é o mesmo com um item só. Vínculo suspenso ou sem titulos.aprovar agora → 403 sem_permissao para o',
    'lote todo. A soma dos valores não muda a alçada: vale a regra de cada solicitação. Responde as solicitações na',
    'ordem do corpo. O lote conta como uma decisão no limite de 30 por minuto (429 limite_excedido). Depois da',
    'última pendência de uma assinatura vencida, repetir a mesma Idempotency-Key responde 403 modulo_inativo.',
    'Auditado por solicitação, como na aprovação individual (RN-18).',
  ].join(' '),
  regras: ['RN-08', 'RN-09', 'RN-18'],
  corpo: new AprovarEmLoteValidator().paraOpenApi(),
  resposta: SolicitacaoDeAprovacaoSchema.array(),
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
    [REQUISICAO_INVALIDA]: CODIGOS[REQUISICAO_INVALIDA],
    [NAO_AUTENTICADO]: CODIGOS[NAO_AUTENTICADO],
    [PROIBIDO]: ['csrf_invalido'],
    [CONFLITO]: ['idempotencia_conflito', 'requisicao_em_andamento'],
    [REGRA_VIOLADA]: ['lote_recusado'],
    [LIMITE_EXCEDIDO]: CODIGOS[LIMITE_EXCEDIDO],
    [INDISPONIVEL]: CODIGOS[INDISPONIVEL],
  },
};

/** Decidir as solicitações da empresa ativa (S5.5b, S5.5d; D61 d, e; D64 n; D65 c). */
export const ROTAS_CENTRAL_DE_APROVACOES: readonly RotaDocumentada[] = [APROVAR, REJEITAR, APROVAR_EM_LOTE];
