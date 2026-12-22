import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { ReaplicarAprovacaoValidator } from '../validators/reaplicar-aprovacao.validator.js';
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

/** Reaplicar a regra de aprovação (S5.5d; D61 g, D65 a, b). O 403 `modulo_inativo` é do gerador. */
export const REAPLICAR_APROVACAO: RotaDocumentada = {
  metodo: 'post',
  caminho: '/titulos/:id/reaplicar-aprovacao',
  operacao: 'titulos.reaplicarAprovacao',
  tag: 'Títulos',
  resumo: [
    'Exige aprovacoes.configurar e também titulos.ver. Troca a solicitação de aprovação pendente do título por',
    'uma nova, da regra que vale hoje para ele. Recomeça sempre do 1º nível, mesmo que a regra seja a mesma: as',
    'decisões anteriores ficam no histórico e deixam de contar. O título não muda (nem a versao), e quem o criou',
    'ou editou continua sem poder decidir. solicitacaoId e versao são da solicitação pendente, lida em',
    'GET /titulos/{id}/aprovacoes. Recusas, nesta ordem: título não aguardando aprovação → 409 transicao_invalida',
    '(detalhes.de); vínculo suspenso ou sem aprovacoes.configurar agora → 403 sem_permissao; solicitação que não é',
    'a pendente do título ou versao diferente → 409 estado_alterado; nenhuma regra ativa se aplica → 422',
    'sem_regra_aplicavel, e o título segue aguardando: corrija a regra, edite ou cancele o título.',
    'Auditado em titulo.reaplicar_aprovacao (regra anterior e nova), aprovacao.substituir e aprovacao.abrir (RN-18).',
    'Limite de escritas de títulos compartilhado (30 por minuto).',
  ].join(' '),
  acesso: 'sessao',
  modulo: 'aprovacoes',
  permissao: 'aprovacoes.configurar',
  regras: ['RN-09', 'RN-18'],
  idempotente: true,
  corpo: new ReaplicarAprovacaoValidator().paraOpenApi(),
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
    [REGRA_VIOLADA]: ['sem_regra_aplicavel'],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};
