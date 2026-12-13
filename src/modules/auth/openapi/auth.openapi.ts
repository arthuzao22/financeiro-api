import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { LoginValidator } from '../validators/login.validator.js';
import { TrocarOrganizacaoValidator } from '../validators/trocar-organizacao.validator.js';
import { MeComCsrfSchema, MeSchema, SaiuSchema } from './auth.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
} = StatusHttp;
const TAG = 'Autenticação';

/** 401 de toda rota com sessão: sem cookie, ou sessão revogada, vencida, ociosa ou sem vínculo ativo. */
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
/** O limite global (por cookie de sessão ou IP) vale para todas as rotas. */
const LIMITE = ['limite_excedido'];

/** Rotas de /auth da sessão web (`docs/02` §6). Senha e convite entram na S1.4. */
export const ROTAS_AUTH: readonly RotaDocumentada[] = [
  {
    metodo: 'post',
    caminho: '/auth/login',
    operacao: 'auth.login',
    tag: TAG,
    resumo:
      'Login do painel: grava os cookies de sessão (HttpOnly) e CSRF e revoga a sessão anterior do ' +
      'navegador. Credencial errada, e-mail inexistente, conta inativa ou bloqueada: o mesmo 401',
    acesso: 'publica',
    semIdempotencia: 'sem sessão antes do login; a resposta traz o csrfToken (segredo)',
    corpo: new LoginValidator().paraOpenApi(),
    resposta: MeComCsrfSchema,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, LIMITE_EXCEDIDO, INDISPONIVEL],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [NAO_AUTENTICADO]: ['credenciais_invalidas'],
      [LIMITE_EXCEDIDO]: LIMITE,
      [INDISPONIVEL]: ['limite_indisponivel'],
    },
  },
  {
    metodo: 'get',
    caminho: '/auth/me',
    operacao: 'auth.me',
    tag: TAG,
    resumo: 'Usuário, empresa ativa com papel, permissões e módulos, vínculos de empresa e de grupo',
    acesso: 'sessao',
    resposta: MeComCsrfSchema,
    erros: [NAO_AUTENTICADO, LIMITE_EXCEDIDO],
    codigos: { [NAO_AUTENTICADO]: SEM_SESSAO, [LIMITE_EXCEDIDO]: LIMITE },
  },
  {
    metodo: 'post',
    caminho: '/auth/logout',
    operacao: 'auth.logout',
    tag: TAG,
    resumo:
      'Revoga a sessão atual e apaga os cookies de sessão e CSRF. Repetir com a mesma Idempotency-Key ' +
      'depois do logout responde 401 sessao_invalida (a sessão já acabou; a autenticação vem antes da ' +
      'idempotência)',
    acesso: 'sessao',
    idempotente: true,
    resposta: SaiuSchema,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, CONFLITO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['idempotency_key_obrigatoria'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [CONFLITO]: ['requisicao_em_andamento', 'idempotencia_conflito'],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    metodo: 'post',
    caminho: '/auth/trocar-organizacao',
    operacao: 'auth.trocarOrganizacao',
    tag: TAG,
    resumo:
      'Muda a empresa ativa da sessão para outra com vínculo ativo (e empresa ativa); senão 404. ' +
      'O token CSRF não muda',
    acesso: 'sessao',
    semIdempotencia: 'naturalmente idempotente; a própria troca muda a empresa que compõe a chave',
    corpo: new TrocarOrganizacaoValidator().paraOpenApi(),
    resposta: MeSchema,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [NAO_ENCONTRADO]: ['nao_encontrado'],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
];
