import type { CodigoDeRegra, RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AlterarCategoriaValidator } from '../validators/alterar-categoria.validator.js';
import { AtribuirFuncaoValidator } from '../validators/atribuir-funcao.validator.js';
import { CriarCategoriaValidator } from '../validators/criar-categoria.validator.js';
import { ListarCategoriasValidator } from '../validators/listar-categorias.validator.js';
import { MoverCategoriaValidator } from '../validators/mover-categoria.validator.js';
import { VersaoNoPlanoValidator } from '../validators/versao-no-plano.validator.js';
import {
  CODIGOS_DA_LEITURA,
  codigosDaEscrita,
  ERROS_DA_LEITURA,
  errosDaEscrita,
  GERENCIAR,
  TAG_DO_PLANO,
  VER,
  type ErrosProprios,
} from './erros-do-plano.js';
import { CategoriaSchema } from './plano-de-contas.respostas.js';

/** As regras da categoria (422), na ordem em que recusam (`ConferenciaDaCategoria`). */
const REGRAS_DA_ARVORE = [
  'categoria_pai_inexistente',
  'categoria_pai_analitica',
  'categoria_natureza_diferente_do_pai',
  'categoria_ciclo',
  'categoria_profundidade_excedida',
  'categoria_com_filhas',
  'categoria_pai_inativo',
];
const REGRAS_DA_LINHA = [
  'linha_dre_inexistente',
  'categoria_sem_linha_dre',
  'categoria_linha_dre_proibida',
  'linha_dre_nao_soma',
  'linha_dre_inativa',
];
const REGRAS_DA_FUNCAO = [
  'categoria_funcao_em_sintetica',
  'categoria_funcao_natureza_incompativel',
  'categoria_funcao_exige_ativa',
];

interface Escrita {
  readonly metodo: 'post' | 'patch';
  readonly caminho: string;
  readonly operacao: string;
  readonly resumo: string;
  readonly corpo: RotaDocumentada['corpo'];
  readonly erros: ErrosProprios;
  /** Regras do docs/01 além da RN-18 (auditoria, comum a toda escrita). */
  readonly regras?: readonly CodigoDeRegra[];
}

function escrita(rota: Escrita): RotaDocumentada {
  return {
    metodo: rota.metodo,
    caminho: rota.caminho,
    operacao: rota.operacao,
    tag: TAG_DO_PLANO,
    resumo: rota.resumo,
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: GERENCIAR,
    regras: ['RN-18', ...(rota.regras ?? [])],
    idempotente: true,
    ...(rota.corpo === undefined ? {} : { corpo: rota.corpo }),
    resposta: CategoriaSchema,
    ...(rota.operacao === 'categorias.criar' ? { sucesso: StatusHttp.CRIADO } : {}),
    erros: errosDaEscrita(rota.erros),
    codigos: codigosDaEscrita(rota.erros),
  };
}

const versao = new VersaoNoPlanoValidator().paraOpenApi();
const CONFLITOS_SOBRE_CATEGORIA = ['estado_alterado'];

/** Plano de contas da empresa ativa (S3.5, D43, D47). Toda escrita é conferida sob a trava da árvore. */
export const ROTAS_CATEGORIAS: readonly RotaDocumentada[] = [
  {
    metodo: 'get',
    caminho: '/categorias',
    operacao: 'categorias.listar',
    tag: TAG_DO_PLANO,
    resumo:
      'Plano de contas da empresa ativa, sem paginação, numa lista plana em pré-ordem (raízes por código, ' +
      'cada categoria seguida das descendentes, irmãs por código), com paiId e nivel (raiz = 1). Sem o ' +
      'filtro, ativas e inativas; ativo=true|false filtra depois do cálculo de nível e ordem (com ' +
      'ativo=false uma filha inativa pode aparecer sem o pai ativo)',
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: VER,
    consulta: new ListarCategoriasValidator().paraOpenApi(),
    resposta: CategoriaSchema.array(),
    erros: ERROS_DA_LEITURA,
    codigos: CODIGOS_DA_LEITURA,
  },
  escrita({
    metodo: 'post',
    caminho: '/categorias',
    operacao: 'categorias.criar',
    resumo:
      'Cria uma categoria ativa e sem função. Pai sintético, ativo e da mesma natureza (null = raiz); ' +
      'analítica não patrimonial exige linha soma ativa da DRE; sintética e patrimonial não têm linha. A ' +
      'natureza não precisa combinar com a linha (D47 a: livre e auditada). Código único na empresa entre ' +
      'ativas e inativas (409 categoria_codigo_existente). Auditado em categoria.criar',
    corpo: new CriarCategoriaValidator().paraOpenApi(),
    erros: {
      comId: false,
      conflitos: ['categoria_codigo_existente'],
      regras: [...REGRAS_DA_ARVORE, ...REGRAS_DA_LINHA],
    },
  }),
  escrita({
    metodo: 'patch',
    caminho: '/categorias/:id',
    operacao: 'categorias.alterar',
    resumo:
      'Altera código, nome, natureza, analítica e linha da DRE com a versao lida (ausente mantém). Natureza ' +
      'e analítica só mudam em categoria sem filhas (422 categoria_com_filhas); virar sintética ou ' +
      'patrimonial exige linhaDreId null. Sem mudança real: devolve a atual sem gravar. Auditado em ' +
      'categoria.alterar (só os campos que mudaram; natureza e linhaDreId sempre em par). D56: natureza ' +
      'e analítica também não mudam enquanto a categoria estiver no rateio de título não cancelado ' +
      'ou de recorrência ativa ou pausada (422 categoria_em_uso); nome, código e linha da DRE seguem livres',
    corpo: new AlterarCategoriaValidator().paraOpenApi(),
    regras: ['RN-02'],
    erros: {
      comId: true,
      conflitos: [...CONFLITOS_SOBRE_CATEGORIA, 'categoria_codigo_existente'],
      regras: ['categoria_em_uso', ...REGRAS_DA_ARVORE, ...REGRAS_DA_LINHA, ...REGRAS_DA_FUNCAO],
    },
  }),
  escrita({
    metodo: 'post',
    caminho: '/categorias/:id/mover',
    operacao: 'categorias.mover',
    resumo:
      'Move a categoria (com as descendentes) para outro pai sintético da mesma natureza, ou para a raiz ' +
      '(paiId null). Recusa ciclo (o novo pai dentro da própria subárvore). Auditado em categoria.mover. ' +
      'Se a categoria sai do alcance de uma regra de aprovação ativa, os outros administradores são avisados; ' +
      'com título aguardando aprovação ou rejeitado no que saiu (também pela regra como era ao abrir a ' +
      'solicitação), só administrador ou quem tem aprovacoes.configurar pode mover (422 ' +
      'titulo_em_aprovacao_no_destino), e os outros administradores são avisados',
    corpo: new MoverCategoriaValidator().paraOpenApi(),
    regras: ['RN-09'],
    erros: {
      comId: true,
      conflitos: CONFLITOS_SOBRE_CATEGORIA,
      regras: [...REGRAS_DA_ARVORE, 'titulo_em_aprovacao_no_destino'],
    },
  }),
  escrita({
    metodo: 'post',
    caminho: '/categorias/:id/desativar',
    operacao: 'categorias.desativar',
    resumo:
      'Desativa uma categoria ativa (nada é apagado). Recusa com filha ativa e com função (D47 b: a ' +
      'função fica numa categoria ativa). Auditado em categoria.desativar',
    corpo: versao,
    erros: {
      comId: true,
      conflitos: [...CONFLITOS_SOBRE_CATEGORIA, 'transicao_invalida'],
      regras: ['categoria_com_filha_ativa', 'categoria_funcao_exige_ativa'],
    },
  }),
  escrita({
    metodo: 'post',
    caminho: '/categorias/:id/ativar',
    operacao: 'categorias.ativar',
    resumo:
      'Reativa uma categoria inativa. Exige o pai ativo e a linha da DRE ativa. Auditado em categoria.ativar',
    corpo: versao,
    erros: {
      comId: true,
      conflitos: [...CONFLITOS_SOBRE_CATEGORIA, 'transicao_invalida'],
      regras: ['categoria_pai_inativo', 'linha_dre_inativa'],
    },
  }),
  escrita({
    metodo: 'post',
    caminho: '/categorias/:id/atribuir-funcao',
    operacao: 'categorias.atribuirFuncao',
    resumo:
      'Leva uma das 11 funções fixas para esta categoria (analítica, ativa, da natureza que a função ' +
      'exige), tirando-a da categoria que a tinha, na mesma transação (D47 b). Esta categoria já com a ' +
      'mesma função: devolve sem gravar; com outra: 422 categoria_com_outra_funcao. Auditado em ' +
      'categoria.atribuir_funcao (nesta) e categoria.retirar_funcao (na anterior)',
    corpo: new AtribuirFuncaoValidator().paraOpenApi(),
    erros: {
      comId: true,
      conflitos: CONFLITOS_SOBRE_CATEGORIA,
      regras: [...REGRAS_DA_FUNCAO, 'categoria_com_outra_funcao'],
    },
  }),
];
