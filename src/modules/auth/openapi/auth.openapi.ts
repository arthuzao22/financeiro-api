import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { LoginValidator } from '../validators/login.validator.js';
import { TrocarOrganizacaoValidator } from '../validators/trocar-organizacao.validator.js';
import { AceitarConviteLogadoValidator } from '../validators/aceitar-convite-logado.validator.js';
import { AceitarConviteValidator } from '../validators/aceitar-convite.validator.js';
import { EsqueciSenhaValidator } from '../validators/esqueci-senha.validator.js';
import { RedefinirSenhaValidator } from '../validators/redefinir-senha.validator.js';
import {
  ConviteAceitoSchema,
  MeComCsrfSchema,
  MeSchema,
  SaiuSchema,
  SenhaAlteradaSchema,
  SolicitadoSchema,
} from './auth.respostas.js';
import { ROTAS_SEGUNDO_FATOR } from './segundo-fator.openapi.js';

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
const TAG = 'Autenticação';

/** 401 de toda rota com sessão: sem cookie, ou sessão revogada, vencida, ociosa ou sem vínculo ativo. */
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
/** O limite global (por cookie de sessão ou IP) vale para todas as rotas. */
const LIMITE = ['limite_excedido'];

/** Rotas com o token do link: 429 do balde por IP; 503 com o Valkey fora (fecha, como o login). */
const LIMITE_DO_LINK = {
  [LIMITE_EXCEDIDO]: LIMITE,
  [INDISPONIVEL]: ['limite_indisponivel'],
} as const;
const SEM_SESSAO_NO_LINK = 'sem sessão para compor a chave; o token do link é de uso único';

/** Senha e convite (S1.4, `docs/02` §5.4). */
const ROTAS_DE_SENHA: readonly RotaDocumentada[] = [
  {
    metodo: 'post',
    caminho: '/auth/esqueci-senha',
    operacao: 'auth.esqueciSenha',
    tag: TAG,
    resumo:
      'Pede o link de redefinição de senha. Responde sempre igual, exista o e-mail ou não; a conta ' +
      'ativa recebe o link por e-mail (válido por 30 min, uso único; um pedido novo anula o anterior)',
    acesso: 'publica',
    semIdempotencia: 'sem sessão; a resposta é sempre a mesma e repetir só manda outro link',
    corpo: new EsqueciSenhaValidator().paraOpenApi(),
    resposta: SolicitadoSchema,
    erros: [REQUISICAO_INVALIDA, LIMITE_EXCEDIDO, INDISPONIVEL],
    codigos: { [REQUISICAO_INVALIDA]: ['validacao'], ...LIMITE_DO_LINK },
  },
  {
    metodo: 'post',
    caminho: '/auth/redefinir-senha',
    operacao: 'auth.redefinirSenha',
    tag: TAG,
    resumo:
      'Define a senha nova com o token do link. Desbloqueia a conta, marca o e-mail como verificado ' +
      'e encerra todas as sessões do usuário; não faz login',
    acesso: 'publica',
    semIdempotencia: SEM_SESSAO_NO_LINK,
    corpo: new RedefinirSenhaValidator().paraOpenApi(),
    resposta: SenhaAlteradaSchema,
    erros: [REQUISICAO_INVALIDA, REGRA_VIOLADA, LIMITE_EXCEDIDO, INDISPONIVEL],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [REGRA_VIOLADA]: ['senha_fraca', 'token_invalido'],
      ...LIMITE_DO_LINK,
    },
  },
  {
    metodo: 'post',
    caminho: '/auth/aceitar-convite',
    operacao: 'auth.aceitarConvite',
    tag: TAG,
    resumo:
      'Conta nova: define a senha com o token do convite e ativa o vínculo com a empresa; não faz ' +
      'login. Quem já tem senha recebe 422 convite_exige_login e usa aceitar-convite-logado',
    acesso: 'publica',
    semIdempotencia: SEM_SESSAO_NO_LINK,
    corpo: new AceitarConviteValidator().paraOpenApi(),
    resposta: ConviteAceitoSchema,
    erros: [REQUISICAO_INVALIDA, REGRA_VIOLADA, LIMITE_EXCEDIDO, INDISPONIVEL],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [REGRA_VIOLADA]: ['senha_fraca', 'token_invalido', 'convite_exige_login'],
      ...LIMITE_DO_LINK,
    },
  },
  {
    metodo: 'post',
    caminho: '/auth/aceitar-convite-logado',
    operacao: 'auth.aceitarConviteLogado',
    tag: TAG,
    resumo:
      'Quem já tem senha aceita o convite logado, sem trocar a senha: o token precisa ser do usuário ' +
      'da sessão (senão 422 token_invalido). Não muda a empresa ativa (use trocar-organizacao)',
    acesso: 'sessao',
    idempotente: true,
    corpo: new AceitarConviteLogadoValidator().paraOpenApi(),
    resposta: ConviteAceitoSchema,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, CONFLITO, REGRA_VIOLADA, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [CONFLITO]: ['requisicao_em_andamento', 'idempotencia_conflito'],
      [REGRA_VIOLADA]: ['token_invalido'],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
];

/** Rotas de /auth da sessão web (`docs/02` §6), de senha e convite (S1.4) e do 2FA (S2.4a). */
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
  ...ROTAS_DE_SENHA,
  ...ROTAS_SEGUNDO_FATOR,
];
