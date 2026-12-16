import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { ConfirmarCadastroValidator } from '../validators/confirmar-cadastro.validator.js';
import { CriarCadastroValidator } from '../validators/criar-cadastro.validator.js';
import { CadastroConfirmadoSchema, RecebidoSchema } from './cadastro.respostas.js';

const { REQUISICAO_INVALIDA, REGRA_VIOLADA, LIMITE_EXCEDIDO, INDISPONIVEL, ACEITO } = StatusHttp;
const TAG = 'Cadastro';

/** 429 do balde da rota (ou do limite global); 503 com o Valkey fora (fecha, como o login). */
const LIMITES = {
  [LIMITE_EXCEDIDO]: ['limite_excedido'],
  [INDISPONIVEL]: ['limite_indisponivel'],
} as const;

/** Autocadastro público (S2.5, D38). */
export const ROTAS_CADASTRO: readonly RotaDocumentada[] = [
  {
    metodo: 'post',
    caminho: '/cadastro',
    operacao: 'cadastro.criar',
    tag: TAG,
    resumo:
      'Autocadastro: cria a empresa (pendente de aprovação da Zanart) e o primeiro admin, sem senha. ' +
      'Responde sempre 202 { recebido: true }: o link de confirmação (48 h) chega por e-mail; se o ' +
      'e-mail já tem conta ou o documento já está cadastrado, nada é criado e o aviso chega por ' +
      'e-mail. Sem CSRF (público). Rate limit: 5 por IP e 3 por e-mail a cada hora',
    acesso: 'publica',
    semIdempotencia: 'sem sessão para compor a chave; a resposta é sempre a mesma e nada se repete por ela',
    corpo: new CriarCadastroValidator().paraOpenApi(),
    resposta: RecebidoSchema,
    sucesso: ACEITO,
    erros: [REQUISICAO_INVALIDA, LIMITE_EXCEDIDO, INDISPONIVEL],
    codigos: { [REQUISICAO_INVALIDA]: ['validacao'], ...LIMITES },
  },
  {
    metodo: 'post',
    caminho: '/cadastro/confirmar',
    operacao: 'cadastro.confirmar',
    tag: TAG,
    resumo:
      'Confirma o e-mail do autocadastro com o token do link e define a senha (se a conta ainda não ' +
      'tem uma). Não faz login: depois de entrar, /auth/me mostra a empresa em cadastrosEmAnalise ' +
      'até a aprovação. Token vencido, usado ou inválido: 422 token_invalido',
    acesso: 'publica',
    semIdempotencia: 'sem sessão para compor a chave; o token do link é de uso único',
    corpo: new ConfirmarCadastroValidator().paraOpenApi(),
    resposta: CadastroConfirmadoSchema,
    erros: [REQUISICAO_INVALIDA, REGRA_VIOLADA, LIMITE_EXCEDIDO, INDISPONIVEL],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [REGRA_VIOLADA]: ['senha_fraca', 'token_invalido'],
      ...LIMITES,
    },
  },
];
