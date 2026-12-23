import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AlterarCentroDeCustoValidator } from '../validators/alterar-centro-de-custo.validator.js';
import { CriarCentroDeCustoValidator } from '../validators/criar-centro-de-custo.validator.js';
import { ListarCentrosDeCustoValidator } from '../validators/listar-centros-de-custo.validator.js';
import { MoverCentroDeCustoValidator } from '../validators/mover-centro-de-custo.validator.js';
import { VersaoDoCentroDeCustoValidator } from '../validators/versao-do-centro-de-custo.validator.js';
import { CentroCustoSchema } from './centros-de-custo.respostas.js';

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
const TAG = 'Cadastros: centros de custo';
const VER = 'cadastros.ver';
const GERENCIAR = 'cadastros.gerenciar';

/** 401 de toda rota com sessão: sem cookie, ou sessão revogada, vencida, ociosa ou sem vínculo ativo. */
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const LIMITE = ['limite_excedido'];
const IDEMPOTENCIA = ['idempotencia_conflito', 'requisicao_em_andamento'];
const SOBRE_O_CENTRO = ['estado_alterado'];
const CODIGO_EXISTENTE = 'centro_custo_codigo_existente';
const SITUACAO = [...SOBRE_O_CENTRO, 'transicao_invalida'];

/** Os próprios de cada escrita: conflitos (409) e regras (422); 404 só nas rotas com `:id`. */
interface ErrosProprios {
  readonly comId: boolean;
  readonly conflitos: readonly string[];
  readonly regras: readonly string[];
}

function errosDaEscrita(proprios: ErrosProprios): number[] {
  const comId = proprios.comId ? [NAO_ENCONTRADO] : [];
  const regras = proprios.regras.length > 0 ? [REGRA_VIOLADA] : [];
  return [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, ...comId, CONFLITO, ...regras, LIMITE_EXCEDIDO];
}

function codigosDaEscrita(proprios: ErrosProprios): Readonly<Partial<Record<number, readonly string[]>>> {
  return {
    [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: ['csrf_invalido'],
    ...(proprios.comId ? { [NAO_ENCONTRADO]: ['nao_encontrado'] } : {}),
    [CONFLITO]: [...proprios.conflitos, ...IDEMPOTENCIA],
    ...(proprios.regras.length > 0 ? { [REGRA_VIOLADA]: proprios.regras } : {}),
    [LIMITE_EXCEDIDO]: LIMITE,
  };
}

/** Escrita com corpo, idempotente, com `cadastros.gerenciar`, auditada (RN-18). */
function escrita(
  rota: Pick<RotaDocumentada, 'metodo' | 'caminho' | 'operacao' | 'resumo' | 'corpo' | 'sucesso'> &
    Pick<Partial<RotaDocumentada>, 'regras'>,
  proprios: ErrosProprios,
): RotaDocumentada {
  return {
    ...rota,
    tag: TAG,
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: GERENCIAR,
    regras: ['RN-18', ...(rota.regras ?? [])],
    idempotente: true,
    resposta: CentroCustoSchema,
    erros: errosDaEscrita(proprios),
    codigos: codigosDaEscrita(proprios),
  };
}

const versao = new VersaoDoCentroDeCustoValidator().paraOpenApi();

const LISTAR: RotaDocumentada = {
  metodo: 'get',
  caminho: '/centros-custo',
  operacao: 'centrosCusto.listar',
  tag: TAG,
  resumo:
    'Centros de custo da empresa ativa, sem paginação, numa lista plana em pré-ordem (raízes por código, ' +
    'cada centro seguido dos descendentes, irmãos por código), com paiId e nivel (raiz = 1). Sem o ' +
    'filtro, ativos e inativos; ativo=true|false filtra depois do cálculo de nível e ordem (com ' +
    'ativo=false um filho inativo pode aparecer sem o pai ativo)',
  acesso: 'sessao',
  modulo: 'nucleo',
  permissao: VER,
  consulta: new ListarCentrosDeCustoValidator().paraOpenApi(),
  resposta: CentroCustoSchema.array(),
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [LIMITE_EXCEDIDO]: LIMITE,
  },
};

const CRIAR = escrita(
  {
    metodo: 'post',
    caminho: '/centros-custo',
    operacao: 'centrosCusto.criar',
    resumo:
      'Cria um centro de custo ativo. Qualquer centro ativo da empresa pode ser pai (null = raiz); ' +
      'recusa a partir de 99 níveis. Código único na empresa entre ativos e inativos (409 ' +
      'centro_custo_codigo_existente). Auditado em centro_custo.criar',
    corpo: new CriarCentroDeCustoValidator().paraOpenApi(),
    sucesso: CRIADO,
  },
  {
    comId: false,
    conflitos: [CODIGO_EXISTENTE],
    regras: [
      'centro_custo_pai_inexistente',
      'centro_custo_profundidade_excedida',
      'centro_custo_pai_inativo',
    ],
  },
);

const ALTERAR = escrita(
  {
    metodo: 'patch',
    caminho: '/centros-custo/:id',
    operacao: 'centrosCusto.alterar',
    resumo:
      'Altera código e nome com a versao lida (ausente mantém). O pai muda só por mover, a situação ' +
      'por ativar e desativar. Sem mudança real: devolve o atual sem gravar. Auditado em ' +
      'centro_custo.alterar (só os campos que mudaram)',
    corpo: new AlterarCentroDeCustoValidator().paraOpenApi(),
  },
  { comId: true, conflitos: [...SOBRE_O_CENTRO, CODIGO_EXISTENTE], regras: [] },
);

const MOVER = escrita(
  {
    metodo: 'post',
    caminho: '/centros-custo/:id/mover',
    operacao: 'centrosCusto.mover',
    resumo:
      'Move o centro (com os descendentes) para outro pai da empresa, ou para a raiz (paiId null). ' +
      'Recusa ciclo (o novo pai é o próprio centro ou um descendente). Centro ativo exige pai ativo. ' +
      'Sem mudança real: devolve o atual sem gravar. Auditado em centro_custo.mover. ' +
      'Se o centro sai do alcance de uma regra de aprovação ativa, os outros administradores são avisados; ' +
      'com título aguardando aprovação ou rejeitado no que saiu (também pela regra como era ao abrir a ' +
      'solicitação), só administrador ou quem tem aprovacoes.configurar pode mover (422 ' +
      'titulo_em_aprovacao_no_destino), e os outros administradores são avisados',
    corpo: new MoverCentroDeCustoValidator().paraOpenApi(),
    regras: ['RN-09'],
  },
  {
    comId: true,
    conflitos: SOBRE_O_CENTRO,
    regras: [
      'centro_custo_pai_inexistente',
      'centro_custo_ciclo',
      'centro_custo_profundidade_excedida',
      'centro_custo_pai_inativo',
      'titulo_em_aprovacao_no_destino',
    ],
  },
);

const DESATIVAR = escrita(
  {
    metodo: 'post',
    caminho: '/centros-custo/:id/desativar',
    operacao: 'centrosCusto.desativar',
    resumo:
      'Desativa um centro ativo (nada é apagado). Recusa com filho ativo (422 ' +
      'centro_custo_com_filho_ativo, com detalhes.filhosAtivos). Auditado em centro_custo.desativar',
    corpo: versao,
  },
  { comId: true, conflitos: SITUACAO, regras: ['centro_custo_com_filho_ativo'] },
);

const ATIVAR = escrita(
  {
    metodo: 'post',
    caminho: '/centros-custo/:id/ativar',
    operacao: 'centrosCusto.ativar',
    resumo: 'Reativa um centro inativo. Exige o pai ativo. Auditado em centro_custo.ativar',
    corpo: versao,
  },
  { comId: true, conflitos: SITUACAO, regras: ['centro_custo_pai_inativo'] },
);

/** Centros de custo da empresa ativa (S3.7, D43 c, D49). Toda escrita é conferida sob a trava da árvore. */
export const ROTAS_CENTROS_DE_CUSTO: readonly RotaDocumentada[] = [
  LISTAR,
  CRIAR,
  ALTERAR,
  MOVER,
  DESATIVAR,
  ATIVAR,
];
