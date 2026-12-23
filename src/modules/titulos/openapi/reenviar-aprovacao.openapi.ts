import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { ReenviarAprovacaoValidator } from '../validators/reenviar-aprovacao.validator.js';
import { TituloSchema } from './titulos.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
  OK,
} = StatusHttp;

/** Reenviar o título rejeitado (S5.7; RN-12, D61 f, D64 g, D67). Sem `exigirModulo`: a dispensa vale sem ele. */
export const REENVIAR_APROVACAO: RotaDocumentada = {
  metodo: 'post',
  caminho: '/titulos/:id/reenviar-aprovacao',
  operacao: 'titulos.reenviarAprovacao',
  tag: 'Títulos',
  resumo: [
    'Exige titulos.editar e também titulos.ver. Reenvia o título rejeitado. Se ele cai numa regra de hoje, abre',
    'outra solicitação de aprovação, do 1º nível, e o título volta a aguardando_aprovacao. Se a correção o tirou',
    'de toda regra, o título fica aberto, sem aprovação (aprovadoEm nulo). Leia o status da resposta. Não exige',
    'correção nem justificativa; quem criou ou editou o título continua sem poder decidir, e quem o rejeitou',
    'pode. versao é a do título. Recusas, nesta ordem: título não rejeitado → 409 transicao_invalida',
    '(detalhes.de); vínculo suspenso ou sem titulos.editar agora → 403 sem_permissao; versao diferente → 409',
    'estado_alterado (detalhes.versao); cai numa regra, mas o módulo de aprovações não está contratado → 422',
    'aprovacoes_desligadas; nenhuma regra de hoje se aplica, mas o título ainda cabe na regra que o rejeitou (ela',
    'foi mudada ou desativada) → 422 sem_regra_aplicavel. Nos dois 422 o título segue rejeitado: corrija-o,',
    'cancele-o ou peça ao administrador para acertar o módulo ou a regra. Auditado em titulo.reenviar e',
    'aprovacao.abrir, ou em titulo.dispensar_aprovacao e aprovacao.dispensar (RN-18). Limite de escritas de',
    'títulos compartilhado (30 por minuto).',
  ].join(' '),
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.editar',
  regras: ['RN-08', 'RN-09', 'RN-12', 'RN-18'],
  idempotente: true,
  corpo: new ReenviarAprovacaoValidator().paraOpenApi(),
  resposta: TituloSchema,
  sucesso: OK,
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
    [PROIBIDO]: ['csrf_invalido'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: ['estado_alterado', 'transicao_invalida', 'idempotencia_conflito', 'requisicao_em_andamento'],
    [REGRA_VIOLADA]: ['aprovacoes_desligadas', 'sem_regra_aplicavel'],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};
