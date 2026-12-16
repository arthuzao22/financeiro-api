import { REGRAS_DE_PROBLEMA } from '../../../domain/plano-de-contas/entrada-do-modelo.js';
import { LIMITE_DE_PROBLEMAS } from '../../../domain/plano-de-contas/modelo-do-plano-de-contas.js';
import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { TrocarModeloValidator } from '../validators/trocar-modelo.validator.js';
import { ModeloSchema } from './modelo-da-plataforma.respostas.js';

const { REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, CONFLITO, REGRA_VIOLADA, LIMITE_EXCEDIDO } =
  StatusHttp;
const TAG = 'Plataforma: modelo do plano de contas';
const CAMINHO = '/plataforma/modelo-plano-de-contas';

/** 401 de toda rota com sessão. O 403 `somente_admin_plataforma`/`segundo_fator_*` o gerador acrescenta. */
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const LIMITE = ['limite_excedido'];

/** Modelo Zanart do plano de contas e da DRE (S3.2, D44). Só o admin da plataforma. */
export const ROTAS_MODELO_DA_PLATAFORMA: readonly RotaDocumentada[] = [
  {
    metodo: 'get',
    caminho: CAMINHO,
    operacao: 'plataforma.modeloPlanoDeContas.obter',
    tag: TAG,
    resumo:
      'O modelo que toda empresa nova recebe: linhas da DRE (por ordem) e categorias (por código), ' +
      'ligadas pelo código, com a versao (SHA-256 do conteúdo) para o PUT',
    acesso: 'admin_plataforma',
    resposta: ModeloSchema,
    erros: [NAO_AUTENTICADO, LIMITE_EXCEDIDO],
    codigos: { [NAO_AUTENTICADO]: SEM_SESSAO, [LIMITE_EXCEDIDO]: LIMITE },
  },
  {
    metodo: 'put',
    caminho: CAMINHO,
    operacao: 'plataforma.modeloPlanoDeContas.trocar',
    tag: TAG,
    resumo:
      'Troca o modelo inteiro (apaga e regrava) com a versao lida no GET (senão 409 estado_alterado, ' +
      'detalhes.versao). Mesmo conteúdo: devolve o atual sem gravar. Regras entre itens: 422 ' +
      `modelo_invalido com detalhes.problemas [{ regra, codigo }] (até ${String(LIMITE_DE_PROBLEMAS)}), ` +
      `regra em ${REGRAS_DE_PROBLEMA.join(', ')}; codigo é o do item, o nome da função em ` +
      'funcao_ausente e null em linha_soma_ausente. Não mexe nas empresas existentes. Auditado em ' +
      'plataforma.modelo_plano_de_contas.trocado (antes e depois com o conteúdo inteiro)',
    acesso: 'admin_plataforma',
    idempotente: true,
    corpo: new TrocarModeloValidator().paraOpenApi(),
    resposta: ModeloSchema,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, CONFLITO, REGRA_VIOLADA, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [CONFLITO]: ['estado_alterado', 'requisicao_em_andamento', 'idempotencia_conflito'],
      [REGRA_VIOLADA]: ['modelo_invalido'],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
];
