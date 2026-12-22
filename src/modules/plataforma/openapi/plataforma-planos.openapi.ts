import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import {
  CONFLITOS_DA_RETIRADA,
  RESUMO_DA_RETIRADA,
} from '../../aprovacoes/openapi/retirada-do-modulo.openapi.js';
import { CriarPlanoValidator } from '../validators/criar-plano.validator.js';
import { EditarPlanoValidator } from '../validators/editar-plano.validator.js';
import { ListarPlanosValidator } from '../validators/listar-planos.validator.js';
import { PlanoSchema } from './plataforma-planos.respostas.js';

const { REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, CONFLITO, LIMITE_EXCEDIDO, CRIADO } =
  StatusHttp;
const TAG = 'Plataforma: planos e assinaturas';

/** 401 de toda rota com sessão. O 403 `somente_admin_plataforma` o gerador acrescenta. */
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const LIMITE = ['limite_excedido'];
const VALIDACAO_DE_ESCRITA = ['validacao', 'idempotency_key_obrigatoria'];
const IDEMPOTENCIA = ['requisicao_em_andamento', 'idempotencia_conflito'];

/** Planos da plataforma (S2.3, D35). Só o admin da plataforma, sem empresa, permissão nem módulo. */
export const ROTAS_PLATAFORMA_PLANOS: readonly RotaDocumentada[] = [
  {
    metodo: 'get',
    caminho: '/plataforma/planos',
    operacao: 'plataforma.planos.listar',
    tag: TAG,
    resumo:
      'Planos da plataforma por código, com os módulos de cada um; ?ativo=true|false filtra. Sem paginação',
    acesso: 'admin_plataforma',
    consulta: new ListarPlanosValidator().paraOpenApi(),
    resposta: PlanoSchema.array(),
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    metodo: 'get',
    caminho: '/plataforma/planos/:id',
    operacao: 'plataforma.planos.obter',
    tag: TAG,
    resumo: 'Um plano com os módulos dele',
    acesso: 'admin_plataforma',
    resposta: PlanoSchema,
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
    caminho: '/plataforma/planos',
    operacao: 'plataforma.planos.criar',
    tag: TAG,
    resumo:
      'Cria um plano ativo com código, nome, mensalidade de tabela e módulos contratáveis (os sempre ' +
      'ativos não entram). Código repetido: 409 plano_codigo_existente. Auditado em plataforma.plano.criado',
    acesso: 'admin_plataforma',
    idempotente: true,
    corpo: new CriarPlanoValidator().paraOpenApi(),
    resposta: PlanoSchema,
    sucesso: CRIADO,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, CONFLITO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: VALIDACAO_DE_ESCRITA,
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [CONFLITO]: ['plano_codigo_existente', ...IDEMPOTENCIA],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    metodo: 'patch',
    caminho: '/plataforma/planos/:id',
    operacao: 'plataforma.planos.editar',
    tag: TAG,
    resumo:
      'Altera nome, mensalidade, ativo e/ou módulos (a lista substitui o conjunto) com a versao lida. ' +
      'Sem mudança real: devolve o atual sem gravar. Retirar módulo de plano com assinatura vigente ' +
      'exige confirmarImpacto: true (senão 409 plano_com_assinaturas, detalhes.assinaturasVigentes). ' +
      'ativo=false não mexe nas assinaturas vigentes. ' +
      RESUMO_DA_RETIRADA +
      ' confirmarImpacto não contorna. Auditado em plataforma.plano.alterado e, com ' +
      'retirada, plataforma.plano.modulo_retirado',
    acesso: 'admin_plataforma',
    idempotente: true,
    corpo: new EditarPlanoValidator().paraOpenApi(),
    resposta: PlanoSchema,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, CONFLITO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: VALIDACAO_DE_ESCRITA,
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [NAO_ENCONTRADO]: ['nao_encontrado'],
      [CONFLITO]: ['estado_alterado', 'plano_com_assinaturas', ...CONFLITOS_DA_RETIRADA, ...IDEMPOTENCIA],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
];
