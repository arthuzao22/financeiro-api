import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { CodigoDoSegundoFatorValidator } from '../validators/codigo-do-segundo-fator.validator.js';
import { VerificarSegundoFatorValidator } from '../validators/verificar-segundo-fator.validator.js';
import {
  CadastroConfirmadoSchema,
  CadastroIniciadoSchema,
  CodigosRegeneradosSchema,
  SessaoConfirmadaSchema,
  SituacaoDoSegundoFatorSchema,
} from './auth.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
} = StatusHttp;
const TAG = 'Autenticação';
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const LIMITE = ['limite_excedido'];
const SEGREDO_NA_RESPOSTA =
  'a resposta traz segredo ou códigos em claro uma única vez; guardá-la para replay os exporia';
const CODIGO_NO_CORPO =
  'o corpo traz o código (guardá-lo na chave de idempotência o exporia); o anti-replay já existe: ' +
  'cada passo TOTP vale uma vez e o código de recuperação é consumido';

/** Erros das rotas que conferem código: rate limit por usuário (Valkey fora: 503, fechado). */
const ERROS_COM_CODIGO = [
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
];

const BASE = { tag: TAG, acesso: 'sessao' } as const;

/** 2FA (TOTP) do próprio usuário (S2.4a, P-19, D35 b, D36). Obrigatório para o admin da plataforma. */
export const ROTAS_SEGUNDO_FATOR: readonly RotaDocumentada[] = [
  {
    ...BASE,
    metodo: 'get',
    caminho: '/auth/segundo-fator',
    operacao: 'auth.segundoFator.obter',
    resumo: 'Situação do 2FA do usuário e se a sessão atual já o confirmou (nunca o segredo)',
    resposta: SituacaoDoSegundoFatorSchema,
    erros: [NAO_AUTENTICADO, LIMITE_EXCEDIDO],
    codigos: { [NAO_AUTENTICADO]: SEM_SESSAO, [LIMITE_EXCEDIDO]: LIMITE },
  },
  {
    ...BASE,
    metodo: 'post',
    caminho: '/auth/segundo-fator/cadastro',
    operacao: 'auth.segundoFator.iniciarCadastro',
    resumo:
      'Gera um segredo TOTP novo (pendente) e devolve o segredo e a otpauthUri uma única vez. Um ' +
      'cadastro pendente anterior é substituído; com o 2FA já ativo, 409',
    semIdempotencia: SEGREDO_NA_RESPOSTA,
    resposta: CadastroIniciadoSchema,
    erros: [NAO_AUTENTICADO, PROIBIDO, CONFLITO, LIMITE_EXCEDIDO],
    codigos: {
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [CONFLITO]: ['segundo_fator_ja_ativo'],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    ...BASE,
    metodo: 'post',
    caminho: '/auth/segundo-fator/cadastro/confirmar',
    operacao: 'auth.segundoFator.confirmarCadastro',
    resumo:
      'Primeiro código do app: ativa o 2FA, confirma a sessão atual e devolve os 10 códigos de ' +
      'recuperação uma única vez. 5 tentativas a cada 15 min por usuário',
    semIdempotencia: SEGREDO_NA_RESPOSTA,
    corpo: new CodigoDoSegundoFatorValidator().paraOpenApi(),
    resposta: CadastroConfirmadoSchema,
    erros: ERROS_COM_CODIGO,
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [CONFLITO]: ['segundo_fator_sem_cadastro_pendente'],
      [REGRA_VIOLADA]: ['codigo_invalido'],
      [LIMITE_EXCEDIDO]: LIMITE,
      [INDISPONIVEL]: ['limite_indisponivel'],
    },
  },
  {
    ...BASE,
    metodo: 'post',
    caminho: '/auth/segundo-fator/verificar',
    operacao: 'auth.segundoFator.verificar',
    resumo:
      'Confirma a sessão atual com o código do app (cada código vale uma vez) ou com um código de ' +
      'recuperação (consumido). Sessão já confirmada: só 200. 5 tentativas a cada 15 min por usuário',
    semIdempotencia: CODIGO_NO_CORPO,
    corpo: new VerificarSegundoFatorValidator().paraOpenApi(),
    resposta: SessaoConfirmadaSchema,
    erros: ERROS_COM_CODIGO,
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [CONFLITO]: ['segundo_fator_nao_cadastrado'],
      [REGRA_VIOLADA]: ['codigo_invalido'],
      [LIMITE_EXCEDIDO]: LIMITE,
      [INDISPONIVEL]: ['limite_indisponivel'],
    },
  },
  {
    ...BASE,
    metodo: 'post',
    caminho: '/auth/segundo-fator/codigos-de-recuperacao',
    operacao: 'auth.segundoFator.regenerarCodigos',
    resumo:
      'Com um código válido do app, troca a lista de códigos de recuperação (a anterior deixa de ' +
      'valer) e devolve os 10 novos uma única vez. 5 tentativas a cada 15 min por usuário',
    semIdempotencia: SEGREDO_NA_RESPOSTA,
    corpo: new CodigoDoSegundoFatorValidator().paraOpenApi(),
    resposta: CodigosRegeneradosSchema,
    erros: ERROS_COM_CODIGO,
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [CONFLITO]: ['segundo_fator_nao_cadastrado'],
      [REGRA_VIOLADA]: ['codigo_invalido'],
      [LIMITE_EXCEDIDO]: LIMITE,
      [INDISPONIVEL]: ['limite_indisponivel'],
    },
  },
];
