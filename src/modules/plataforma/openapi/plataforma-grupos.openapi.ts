import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import {
  CONFLITOS_DA_RETIRADA,
  RESUMO_DA_RETIRADA,
} from '../../aprovacoes/openapi/retirada-do-modulo.openapi.js';
import { CriarGrupoValidator } from '../validators/criar-grupo.validator.js';
import { IncluirEmpresaValidator } from '../validators/incluir-empresa.validator.js';
import { ListarGruposValidator } from '../validators/listar-grupos.validator.js';
import { NomearGestorValidator } from '../validators/nomear-gestor.validator.js';
import { GrupoDetalhadoSchema, GrupoSchema } from './plataforma-empresas.respostas.js';
import { TAG_PLATAFORMA_EMPRESAS as TAG } from './plataforma-organizacoes.openapi.js';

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

const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const LIMITE = ['limite_excedido'];
const VALIDACAO_DE_ESCRITA = ['validacao', 'idempotency_key_obrigatoria'];
const IDEMPOTENCIA = ['requisicao_em_andamento', 'idempotencia_conflito'];
const ERROS_DE_ESCRITA = [
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  LIMITE_EXCEDIDO,
];

function codigosDeEscrita(
  conflitos: readonly string[],
): Readonly<Partial<Record<number, readonly string[]>>> {
  return {
    [REQUISICAO_INVALIDA]: VALIDACAO_DE_ESCRITA,
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: ['csrf_invalido'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: [...conflitos, ...IDEMPOTENCIA],
    [LIMITE_EXCEDIDO]: LIMITE,
  };
}

/** Escrita sobre um grupo (`:id`), com o grupo detalhado na resposta. */
function escrita(
  rota: Pick<RotaDocumentada, 'metodo' | 'caminho' | 'operacao' | 'resumo' | 'corpo'>,
  conflitos: readonly string[],
): RotaDocumentada {
  return {
    ...rota,
    tag: TAG,
    acesso: 'admin_plataforma',
    regras: ['RN-16', 'RN-18'],
    idempotente: true,
    resposta: GrupoDetalhadoSchema,
    erros: ERROS_DE_ESCRITA,
    codigos: codigosDeEscrita(conflitos),
  };
}

/** Grupos econômicos da plataforma (S2.4b, D17, D36 k). A assinatura não muda aqui (P-16, S2.6). */
export const ROTAS_PLATAFORMA_GRUPOS: readonly RotaDocumentada[] = [
  {
    metodo: 'get',
    caminho: '/plataforma/grupos',
    operacao: 'plataforma.grupos.listar',
    tag: TAG,
    resumo: 'Todos os grupos econômicos, mais recentes primeiro, por cursor',
    acesso: 'admin_plataforma',
    consulta: new ListarGruposValidator().paraOpenApi(),
    paginada: true,
    resposta: GrupoSchema.array(),
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    metodo: 'get',
    caminho: '/plataforma/grupos/:id',
    operacao: 'plataforma.grupos.obter',
    tag: TAG,
    resumo: 'Um grupo com as empresas (a titular marcada) e os gestores (ativos e destituídos)',
    acesso: 'admin_plataforma',
    resposta: GrupoDetalhadoSchema,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [NAO_ENCONTRADO]: ['nao_encontrado'],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    ...escrita(
      {
        metodo: 'post',
        caminho: '/plataforma/grupos',
        operacao: 'plataforma.grupos.criar',
        resumo:
          'Cria o grupo ativo com a empresa titular dentro (ativa e sem grupo). Titular inexistente: ' +
          '404; fora de ativa: 409 organizacao_nao_ativa; já num grupo: 409 empresa_em_outro_grupo. ' +
          'Auditado em plataforma.grupo.criado',
        corpo: new CriarGrupoValidator().paraOpenApi(),
      },
      ['organizacao_nao_ativa', 'empresa_em_outro_grupo'],
    ),
    sucesso: CRIADO,
  },
  escrita(
    {
      metodo: 'post',
      caminho: '/plataforma/grupos/:id/empresas',
      operacao: 'plataforma.grupos.incluirEmpresa',
      resumo:
        'Inclui no grupo uma empresa ativa e sem grupo. Grupo ou empresa inexistente: 404; grupo ' +
        'inativo: 409 grupo_inativo; empresa fora de ativa: 409 organizacao_nao_ativa; já num grupo ' +
        '(inclusive este): 409 empresa_em_outro_grupo. Grupo com assinatura vigente ou agendada (P-16): ' +
        'a assinatura própria da empresa fecha em max(fim do mês de hoje no fuso dela, início da do ' +
        'grupo − 1), auditado em plataforma.assinatura.encerrada; própria que só começa depois disso: ' +
        '409 assinatura_propria_agendada. ' +
        RESUMO_DA_RETIRADA +
        ' Auditado em plataforma.grupo.empresa_incluida',
      corpo: new IncluirEmpresaValidator().paraOpenApi(),
    },
    [
      'grupo_inativo',
      'organizacao_nao_ativa',
      'empresa_em_outro_grupo',
      'assinatura_propria_agendada',
      ...CONFLITOS_DA_RETIRADA,
    ],
  ),
  escrita(
    {
      metodo: 'delete',
      caminho: '/plataforma/grupos/:id/empresas/:organizacaoId',
      operacao: 'plataforma.grupos.retirarEmpresa',
      resumo:
        'Retira a empresa do grupo (sem corpo). Empresa fora deste grupo: 404; a titular não sai: ' +
        '409 titular_do_grupo. ' +
        RESUMO_DA_RETIRADA +
        ' Auditado em plataforma.grupo.empresa_retirada',
    },
    ['titular_do_grupo', ...CONFLITOS_DA_RETIRADA],
  ),
  {
    ...escrita(
      {
        metodo: 'post',
        caminho: '/plataforma/grupos/:id/gestores',
        operacao: 'plataforma.grupos.nomearGestor',
        resumo:
          'Nomeia gestor do grupo uma conta existente e ativa, pelo e-mail (gestor destituído volta a ' +
          'ativo). Conta inexistente: 422 usuario_inexistente; inativa: 422 usuario_inativo; já ' +
          'gestor ativo: 409 gestor_existente; grupo inativo: 409 grupo_inativo. Auditado em ' +
          'plataforma.grupo.gestor_nomeado',
        corpo: new NomearGestorValidator().paraOpenApi(),
      },
      ['grupo_inativo', 'gestor_existente', 'estado_alterado'],
    ),
    erros: [...ERROS_DE_ESCRITA, REGRA_VIOLADA],
    codigos: {
      ...codigosDeEscrita(['grupo_inativo', 'gestor_existente', 'estado_alterado']),
      [REGRA_VIOLADA]: ['usuario_inexistente', 'usuario_inativo'],
    },
  },
  escrita(
    {
      metodo: 'delete',
      caminho: '/plataforma/grupos/:id/gestores/:usuarioId',
      operacao: 'plataforma.grupos.destituirGestor',
      resumo:
        'Destitui o gestor (sem corpo): o vínculo fica suspenso (nada é apagado) e o acesso ' +
        'consolidado acaba na requisição seguinte. Nunca foi gestor: 404; já destituído: 409 ' +
        'transicao_invalida. Auditado em plataforma.grupo.gestor_destituido',
    },
    ['transicao_invalida', 'estado_alterado'],
  ),
];
