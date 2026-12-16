import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AlterarLinhaDreValidator } from '../validators/alterar-linha-dre.validator.js';
import { CriarLinhaDreValidator } from '../validators/criar-linha-dre.validator.js';
import { ListarLinhasDreValidator } from '../validators/listar-linhas-dre.validator.js';
import { ReordenarLinhasDreValidator } from '../validators/reordenar-linhas-dre.validator.js';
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
import { LinhaDreSchema } from './plano-de-contas.respostas.js';

/** Comum às escritas da estrutura da DRE. */
function escrita(
  erros: ErrosProprios,
): Pick<
  RotaDocumentada,
  'tag' | 'acesso' | 'modulo' | 'permissao' | 'regras' | 'idempotente' | 'erros' | 'codigos'
> {
  return {
    tag: TAG_DO_PLANO,
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: GERENCIAR,
    regras: ['RN-18'],
    idempotente: true,
    erros: errosDaEscrita(erros),
    codigos: codigosDaEscrita(erros),
  };
}

const versao = new VersaoNoPlanoValidator().paraOpenApi();
const TRANSICAO = ['estado_alterado', 'transicao_invalida'];

/** Estrutura da DRE da empresa ativa (S3.5, D43). */
export const ROTAS_ESTRUTURA_DRE: readonly RotaDocumentada[] = [
  {
    metodo: 'get',
    caminho: '/dre/estrutura',
    operacao: 'dre.estrutura.listar',
    tag: TAG_DO_PLANO,
    resumo: 'Linhas da DRE da empresa ativa, por ordem, sem paginação. Sem o filtro, ativas e inativas',
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: VER,
    consulta: new ListarLinhasDreValidator().paraOpenApi(),
    resposta: LinhaDreSchema.array(),
    erros: ERROS_DA_LEITURA,
    codigos: CODIGOS_DA_LEITURA,
  },
  {
    metodo: 'post',
    caminho: '/dre/estrutura',
    operacao: 'dre.estrutura.criar',
    resumo:
      'Cria uma linha ativa. soma recebe categorias e exige sinal; subtotal não tem sinal (400). Código e ' +
      'ordem únicos na empresa entre ativas e inativas (409). O tipo não muda depois. Auditado em ' +
      'linha_dre.criar',
    corpo: new CriarLinhaDreValidator().paraOpenApi(),
    resposta: LinhaDreSchema,
    sucesso: StatusHttp.CRIADO,
    ...escrita({
      comId: false,
      conflitos: ['linha_dre_codigo_existente', 'linha_dre_ordem_existente'],
      regras: [],
    }),
  },
  {
    metodo: 'post',
    caminho: '/dre/estrutura/reordenar',
    operacao: 'dre.estrutura.reordenar',
    resumo:
      'Novas posições de 1 a 100 linhas, cada uma com a versao lida, num único UPDATE (trocar duas de ' +
      'lugar cabe num pedido). As linhas fora da lista ficam onde estão; a ordem final não pode repetir ' +
      '(409 linha_dre_ordem_existente). Versão velha: 409 estado_alterado com detalhes { id, versao }; id ' +
      'que não é da empresa: 422 linha_dre_inexistente com detalhes.id. Devolve todas as linhas por ordem. ' +
      'Auditado em linha_dre.reordenar (um registro por linha que mudou)',
    corpo: new ReordenarLinhasDreValidator().paraOpenApi(),
    resposta: LinhaDreSchema.array(),
    ...escrita({
      comId: false,
      conflitos: ['estado_alterado', 'linha_dre_ordem_existente'],
      regras: ['linha_dre_inexistente'],
    }),
  },
  {
    metodo: 'patch',
    caminho: '/dre/estrutura/:id',
    operacao: 'dre.estrutura.alterar',
    resumo:
      'Altera código, nome e sinal com a versao lida (ausente mantém). O tipo e a ordem não entram (400; ' +
      'a ordem muda por reordenar). Sinal incoerente com o tipo gravado: 422. Sem mudança real: devolve a ' +
      'atual sem gravar. Auditado em linha_dre.alterar (só os campos que mudaram)',
    corpo: new AlterarLinhaDreValidator().paraOpenApi(),
    resposta: LinhaDreSchema,
    ...escrita({
      comId: true,
      conflitos: ['estado_alterado', 'linha_dre_codigo_existente'],
      regras: ['linha_dre_sinal_incompativel'],
    }),
  },
  {
    metodo: 'post',
    caminho: '/dre/estrutura/:id/desativar',
    operacao: 'dre.estrutura.desativar',
    resumo:
      'Desativa uma linha ativa (nada é apagado). Recusa se alguma categoria ativa aponta a linha (422 ' +
      'linha_dre_com_categoria_ativa, detalhes.categoriasAtivas). Auditado em linha_dre.desativar',
    corpo: versao,
    resposta: LinhaDreSchema,
    ...escrita({ comId: true, conflitos: TRANSICAO, regras: ['linha_dre_com_categoria_ativa'] }),
  },
  {
    metodo: 'post',
    caminho: '/dre/estrutura/:id/ativar',
    operacao: 'dre.estrutura.ativar',
    resumo: 'Reativa uma linha inativa. Auditado em linha_dre.ativar',
    corpo: versao,
    resposta: LinhaDreSchema,
    ...escrita({ comId: true, conflitos: TRANSICAO, regras: [] }),
  },
];
