import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { ListarNotificacoesValidator } from '../validators/listar-notificacoes.validator.js';
import { MarcarTodasValidator } from '../validators/marcar-todas.validator.js';
import { ContagemSchema, MarcadasSchema, NotificacaoSchema } from './notificacoes.respostas.js';

const { REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, CONFLITO, LIMITE_EXCEDIDO } =
  StatusHttp;

/** 401 de toda rota com sessão: sem cookie, ou sessão revogada, vencida, ociosa ou sem vínculo ativo. */
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const LIMITE = ['limite_excedido'];
const IDEMPOTENCIA = ['requisicao_em_andamento', 'idempotencia_conflito'];
/** Só o admin da plataforma ativo: 2FA não cadastrado ou sessão não confirmada (D36, P-19). */
const DOIS_FATORES = ['segundo_fator_nao_cadastrado', 'segundo_fator_exigido'];

/** Rotas do próprio usuário: sessão, sem empresa ativa obrigatória, sem permissão de catálogo. */
const BASE = { tag: 'Notificações', acesso: 'sessao', modulo: 'nucleo' } as const;

const RECORTE =
  'As do usuário da sessão: as sem empresa e as da empresa ativa (sem empresa ativa, só as sem ' +
  'empresa); as de outra empresa do mesmo usuário ficam de fora. O admin da plataforma precisa do ' +
  '2FA confirmado na sessão (403)';

/** Notificações do próprio usuário (S2.8). A gravação é só do worker (evento `notificacao.criar`). */
export const ROTAS_NOTIFICACOES: readonly RotaDocumentada[] = [
  {
    ...BASE,
    metodo: 'get',
    caminho: '/notificacoes',
    operacao: 'notificacoes.listar',
    resumo: `${RECORTE}. Mais recentes primeiro, por cursor; somenteNaoLidas=true filtra as não lidas`,
    consulta: new ListarNotificacoesValidator().paraOpenApi(),
    paginada: true,
    resposta: NotificacaoSchema.array(),
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: DOIS_FATORES,
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    ...BASE,
    metodo: 'get',
    caminho: '/notificacoes/contagem',
    operacao: 'notificacoes.contar',
    resumo: `Quantas não lidas (o selo do sino). ${RECORTE}`,
    resposta: ContagemSchema,
    erros: [NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
    codigos: { [NAO_AUTENTICADO]: SEM_SESSAO, [PROIBIDO]: DOIS_FATORES, [LIMITE_EXCEDIDO]: LIMITE },
  },
  {
    ...BASE,
    metodo: 'post',
    caminho: '/notificacoes/:id/lida',
    operacao: 'notificacoes.marcarLida',
    resumo:
      'Marca uma notificação como lida e a devolve. Já lida: devolve a mesma, com o lidaEm de antes. ' +
      'De outro usuário ou de outra empresa (inclusive outra empresa do próprio usuário): 404',
    idempotente: true,
    resposta: NotificacaoSchema,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, CONFLITO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido', ...DOIS_FATORES],
      [NAO_ENCONTRADO]: ['nao_encontrado'],
      [CONFLITO]: IDEMPOTENCIA,
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    ...BASE,
    metodo: 'post',
    caminho: '/notificacoes/lidas',
    operacao: 'notificacoes.marcarTodas',
    resumo: `Marca como lidas todas as não lidas, até o instante ate, se vier; as já lidas não mudam. ${RECORTE}`,
    idempotente: true,
    corpo: new MarcarTodasValidator().paraOpenApi(),
    resposta: MarcadasSchema,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, CONFLITO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido', ...DOIS_FATORES],
      [CONFLITO]: IDEMPOTENCIA,
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
];
