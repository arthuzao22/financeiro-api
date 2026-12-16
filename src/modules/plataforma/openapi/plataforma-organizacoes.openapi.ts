import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { CriarOrganizacaoValidator } from '../validators/criar-organizacao.validator.js';
import { JustificativaDaOrganizacaoValidator } from '../validators/justificativa-da-organizacao.validator.js';
import { ListarOrganizacoesValidator } from '../validators/listar-organizacoes.validator.js';
import { VersaoDaOrganizacaoValidator } from '../validators/versao-da-organizacao.validator.js';
import { OrganizacaoDaPlataformaSchema } from './plataforma-empresas.respostas.js';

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
export const TAG_PLATAFORMA_EMPRESAS = 'Plataforma: empresas';
const TAG = TAG_PLATAFORMA_EMPRESAS;

/** 401 de toda rota com sessão. Os 403 do admin e do 2FA o gerador acrescenta. */
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const LIMITE = ['limite_excedido'];
const VALIDACAO_DE_ESCRITA = ['validacao', 'idempotency_key_obrigatoria'];
const IDEMPOTENCIA = ['requisicao_em_andamento', 'idempotencia_conflito'];
/** A empresa nasceria sem plano de contas: o modelo da plataforma está vazio (S3.3). */
const MODELO_VAZIO = 'modelo_plano_de_contas_vazio';
const ERROS_DE_ACAO = [
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  LIMITE_EXCEDIDO,
];

function codigosDeAcao(conflitos: readonly string[]): Readonly<Partial<Record<number, readonly string[]>>> {
  return {
    [REQUISICAO_INVALIDA]: VALIDACAO_DE_ESCRITA,
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: ['csrf_invalido'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: [...conflitos, ...IDEMPOTENCIA],
    [LIMITE_EXCEDIDO]: LIMITE,
  };
}

const versao = new VersaoDaOrganizacaoValidator().paraOpenApi();
const comJustificativa = new JustificativaDaOrganizacaoValidator().paraOpenApi();

/** Transição da máquina da empresa (`:id`): aprovar e reativar. */
function transicao(acao: 'aprovar' | 'reativar', resumo: string): RotaDocumentada {
  return {
    metodo: 'post',
    caminho: `/plataforma/organizacoes/:id/${acao}`,
    operacao: `plataforma.organizacoes.${acao}`,
    tag: TAG,
    resumo,
    acesso: 'admin_plataforma',
    regras: ['RN-18'],
    idempotente: true,
    corpo: versao,
    resposta: OrganizacaoDaPlataformaSchema,
    erros: ERROS_DE_ACAO,
    codigos: codigosDeAcao(['estado_alterado', 'transicao_invalida']),
  };
}

/** Transição com justificativa (RN-17): rejeitar e suspender. */
function transicaoJustificada(acao: 'rejeitar' | 'suspender', resumo: string): RotaDocumentada {
  return {
    ...transicao('aprovar', resumo),
    caminho: `/plataforma/organizacoes/:id/${acao}`,
    operacao: `plataforma.organizacoes.${acao}`,
    regras: ['RN-17', 'RN-18'],
    corpo: comJustificativa,
    erros: [...ERROS_DE_ACAO, REGRA_VIOLADA],
    codigos: {
      ...codigosDeAcao(['estado_alterado', 'transicao_invalida']),
      [REGRA_VIOLADA]: ['justificativa_obrigatoria'],
    },
  };
}

/** Empresas da plataforma (S2.4b, D36 j). Só o admin da plataforma, sem empresa, permissão nem módulo. */
export const ROTAS_PLATAFORMA_ORGANIZACOES: readonly RotaDocumentada[] = [
  {
    metodo: 'get',
    caminho: '/plataforma/organizacoes',
    operacao: 'plataforma.organizacoes.listar',
    tag: TAG,
    resumo:
      'Todas as empresas, mais recentes primeiro, por cursor. ?status filtra pelo estado; ?busca ' +
      'procura na razão social, no nome fantasia (sem caixa) e no documento (com ou sem máscara)',
    acesso: 'admin_plataforma',
    consulta: new ListarOrganizacoesValidator().paraOpenApi(),
    paginada: true,
    resposta: OrganizacaoDaPlataformaSchema.array(),
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    metodo: 'get',
    caminho: '/plataforma/organizacoes/:id',
    operacao: 'plataforma.organizacoes.obter',
    tag: TAG,
    resumo: 'Uma empresa, com origem, aprovação, documento em claro e as ações permitidas',
    acesso: 'admin_plataforma',
    resposta: OrganizacaoDaPlataformaSchema,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [NAO_ENCONTRADO]: ['nao_encontrado'],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    metodo: 'post',
    caminho: '/plataforma/organizacoes',
    operacao: 'plataforma.organizacoes.criar',
    tag: TAG,
    resumo:
      'Cria a empresa já ativa (origem plataforma, aprovada pelo admin) e convida o primeiro admin ' +
      '(adminEmail): vínculo convidado com papel admin_empresa, conta criada sem senha se o e-mail ' +
      'não tem, e-mail do convite pelo worker (link de 48 h). Documento repetido: 409 ' +
      'organizacao_documento_existente. Copia o modelo do plano de contas e da DRE para a empresa na ' +
      'mesma transação (modelo vazio: 422 modelo_plano_de_contas_vazio, nada é criado). Auditado em ' +
      'plataforma.organizacao.criada e plano_de_contas.copiado',
    acesso: 'admin_plataforma',
    regras: ['RN-18'],
    idempotente: true,
    corpo: new CriarOrganizacaoValidator().paraOpenApi(),
    resposta: OrganizacaoDaPlataformaSchema,
    sucesso: CRIADO,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, CONFLITO, REGRA_VIOLADA, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: VALIDACAO_DE_ESCRITA,
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [CONFLITO]: ['organizacao_documento_existente', ...IDEMPOTENCIA],
      [REGRA_VIOLADA]: [MODELO_VAZIO],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    ...transicao(
      'aprovar',
      'Aprova a empresa pendente (pendente → ativa) com a versao lida, gravando quem aprovou e quando. ' +
        'Autocadastro com cadastroConfirmado false (e-mail do admin ainda não verificado): 422 ' +
        'cadastro_nao_confirmado. Copia o modelo do plano de contas e da DRE para a empresa na mesma ' +
        'transação, se ela ainda não tem (modelo vazio: 422 modelo_plano_de_contas_vazio, nada muda). ' +
        'Auditado em plataforma.organizacao.aprovada e plano_de_contas.copiado',
    ),
    erros: [...ERROS_DE_ACAO, REGRA_VIOLADA],
    codigos: {
      ...codigosDeAcao(['estado_alterado', 'transicao_invalida']),
      [REGRA_VIOLADA]: ['cadastro_nao_confirmado', MODELO_VAZIO],
    },
  },
  transicaoJustificada(
    'rejeitar',
    'Rejeita a empresa pendente (pendente → rejeitada, terminal) com a versao lida e a justificativa. ' +
      'Auditado em plataforma.organizacao.rejeitada',
  ),
  transicaoJustificada(
    'suspender',
    'Suspende a empresa ativa (ativa → suspensa) com a versao lida e a justificativa, e revoga todas ' +
      'as sessões abertas nela. Auditado em plataforma.organizacao.suspensa (depois.sessoesRevogadas)',
  ),
  transicao(
    'reativar',
    'Reativa a empresa suspensa (suspensa → ativa) com a versao lida. Não recria sessão. Auditado em ' +
      'plataforma.organizacao.reativada',
  ),
  {
    metodo: 'post',
    caminho: '/plataforma/organizacoes/:id/convite',
    operacao: 'plataforma.organizacoes.reenviarConvite',
    tag: TAG,
    resumo:
      'Reenvia o convite do primeiro admin ainda convidado (o link anterior deixa de valer). Sem ' +
      'corpo. Empresa fora de ativa: 409 organizacao_nao_ativa; sem admin convidado: 409 ' +
      'sem_convite_pendente. Auditado em plataforma.organizacao.convite_reenviado',
    acesso: 'admin_plataforma',
    regras: ['RN-18'],
    idempotente: true,
    resposta: OrganizacaoDaPlataformaSchema,
    erros: ERROS_DE_ACAO,
    codigos: codigosDeAcao(['organizacao_nao_ativa', 'sem_convite_pendente']),
  },
];
