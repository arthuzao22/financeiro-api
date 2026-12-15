import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AlterarMembroValidator } from '../validators/alterar-membro.validator.js';
import { ConvidarValidator } from '../validators/convidar.validator.js';
import { ListarEquipeValidator } from '../validators/listar-equipe.validator.js';
import { VersaoDoMembroValidator } from '../validators/versao-do-membro.validator.js';
import { MembroSchema } from './equipe.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  CRIADO,
} = StatusHttp;
const TAG = 'Equipe';
const PERMISSAO = 'equipe.gerenciar';

/** 401 de toda rota com sessão: sem cookie, ou sessão revogada, vencida, ociosa ou sem vínculo ativo. */
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const LIMITE = ['limite_excedido'];
const VALIDACAO_DE_ESCRITA = ['validacao', 'idempotency_key_obrigatoria'];
const IDEMPOTENCIA = ['requisicao_em_andamento', 'idempotencia_conflito'];
const ERROS_SOBRE_MEMBRO = [
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
];

/** Códigos comuns às ações sobre um vínculo (`:id`), mais os específicos de cada uma. */
function codigosSobreMembro(
  conflitos: readonly string[],
  regras: readonly string[],
): Readonly<Partial<Record<number, readonly string[]>>> {
  return {
    [REQUISICAO_INVALIDA]: VALIDACAO_DE_ESCRITA,
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: ['csrf_invalido'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: ['estado_alterado', ...conflitos, ...IDEMPOTENCIA],
    [REGRA_VIOLADA]: ['proprio_vinculo', ...regras],
    [LIMITE_EXCEDIDO]: LIMITE,
  };
}

const versao = new VersaoDoMembroValidator().paraOpenApi();

/** Equipe da empresa ativa (S1.7, D32). Todas exigem `equipe.gerenciar`; o `:id` é o do vínculo. */
export const ROTAS_EQUIPE: readonly RotaDocumentada[] = [
  {
    metodo: 'get',
    caminho: '/equipe',
    operacao: 'equipe.listar',
    tag: TAG,
    resumo:
      'Vínculos da empresa ativa (convidado, ativo e suspenso), mais recentes primeiro, por cursor. ' +
      'Do convidado vêm só o e-mail convidado (usuarioId e nome null até ele aceitar)',
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: PERMISSAO,
    consulta: new ListarEquipeValidator().paraOpenApi(),
    paginada: true,
    resposta: MembroSchema.array(),
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    metodo: 'post',
    caminho: '/equipe/convites',
    operacao: 'equipe.convidar',
    tag: TAG,
    resumo:
      'Convida por e-mail com papel e permissões. Cria a conta (sem senha) se o e-mail não tem; o ' +
      'e-mail do convite sai pelo worker, com link de 48 h. Convite ainda pendente: atualiza papel e ' +
      'permissões e reenvia (o link anterior deixa de valer). Resposta igual com ou sem conta prévia ' +
      '(201 também no reenvio; usuarioId e nome null). Papel admin_empresa e as extras ' +
      'equipe.gerenciar/organizacao.gerenciar só o admin efetivo concede; nenhuma extra acima das ' +
      'permissões do próprio ator. Ritmo: 30 convites por hora e 200 por dia por empresa; reenvio ao ' +
      'mesmo e-mail a cada 10 min e até 5 por dia (429, detalhes.motivo). Auditado em ' +
      'equipe.convidar ou equipe.reenviar_convite',
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: PERMISSAO,
    regras: ['RN-18'],
    idempotente: true,
    corpo: new ConvidarValidator().paraOpenApi(),
    resposta: MembroSchema,
    sucesso: CRIADO,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, CONFLITO, REGRA_VIOLADA, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: VALIDACAO_DE_ESCRITA,
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [CONFLITO]: ['membro_existente', 'estado_alterado', ...IDEMPOTENCIA],
      [REGRA_VIOLADA]: ['concessao_acima_do_proprio'],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    metodo: 'patch',
    caminho: '/equipe/:id',
    operacao: 'equipe.alterar',
    tag: TAG,
    resumo:
      'Altera papel, permissoesExtra e/ou permissoesNegadas de outro membro (a lista enviada ' +
      'substitui a gravada; ordem e repetição não contam), com a versao lida. Sem mudança real: ' +
      'devolve o atual sem gravar. Mesmo teto de concessão do convite. Auditado em equipe.alterar',
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: PERMISSAO,
    regras: ['RN-18'],
    idempotente: true,
    corpo: new AlterarMembroValidator().paraOpenApi(),
    resposta: MembroSchema,
    erros: ERROS_SOBRE_MEMBRO,
    codigos: codigosSobreMembro([], ['ultimo_admin', 'concessao_acima_do_proprio']),
  },
  {
    metodo: 'post',
    caminho: '/equipe/:id/suspender',
    operacao: 'equipe.suspender',
    tag: TAG,
    resumo:
      'Suspende um membro ativo e revoga as sessões abertas dele nesta empresa (as de outras ' +
      'empresas seguem). Convite pendente não é suspenso. Auditado em equipe.suspender',
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: PERMISSAO,
    regras: ['RN-18'],
    idempotente: true,
    corpo: versao,
    resposta: MembroSchema,
    erros: ERROS_SOBRE_MEMBRO,
    codigos: codigosSobreMembro(['transicao_invalida'], ['ultimo_admin']),
  },
  {
    metodo: 'post',
    caminho: '/equipe/:id/reativar',
    operacao: 'equipe.reativar',
    tag: TAG,
    resumo: 'Reativa um membro suspenso. Auditado em equipe.reativar',
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: PERMISSAO,
    regras: ['RN-18'],
    idempotente: true,
    corpo: versao,
    resposta: MembroSchema,
    erros: ERROS_SOBRE_MEMBRO,
    codigos: codigosSobreMembro(['transicao_invalida'], []),
  },
];
