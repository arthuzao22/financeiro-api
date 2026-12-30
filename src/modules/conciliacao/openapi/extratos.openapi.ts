import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { ListarExtratosValidator } from '../validators/listar-extratos.validator.js';
import { LinhaDoExtratoSchema } from './extratos.respostas.js';

const { REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO } = StatusHttp;

const RESUMO = [
  'As linhas do extrato já importado de uma conta, da data mais nova para a mais antiga (e por id), por cursor.',
  'Exige conciliacao.operar. situacao diz como está cada linha: pendente (espera conciliação), conciliada (está',
  'numa conciliação ativa) ou anulada (a importação foi desfeita). Sem o filtro vêm pendentes e conciliadas; a',
  'anulada, só com situacao=anulada. A conciliada traz o id da conciliação e quantas linhas e movimentações ela',
  'liga: as movimentações vêm de GET /movimentacoes com conciliacaoId. Filtros combinados com E. Não há total:',
  'para saldos, use GET /contas/{id}/extrato, que soma o livro, não o banco. Entre páginas, com situacao, a linha',
  'conciliada ou desconciliada no meio da leitura sai ou entra na lista: recarregue depois de conciliar. Conta',
  'inativa responde normalmente, com as mesmas acoesPermitidas: conciliar e criar movimentação são recusados,',
  'desfazer é aceito. A linha que já criou movimentação e foi desconciliada ainda mostra criar_movimentacao, mas',
  'a rota responde 409 linha_ja_lancada: concilie com a que existe. Conta caixa vem vazia, porque não tem',
  'extrato. Conta inexistente ou de outra empresa: 404.',
].join(' ');

/** GET /extratos (S7.9b). */
export const ROTA_LISTAR_EXTRATOS: RotaDocumentada = {
  metodo: 'get',
  caminho: '/extratos',
  operacao: 'extratos.listar',
  tag: 'Extratos',
  resumo: RESUMO,
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'conciliacao.operar',
  regras: ['RN-01', 'RN-04', 'RN-06', 'RN-19', 'RN-20'],
  consulta: new ListarExtratosValidator().paraOpenApi(),
  paginada: true,
  resposta: LinhaDoExtratoSchema.array(),
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'],
    [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
    [PROIBIDO]: ['sem_organizacao_ativa', 'modulo_inativo', 'sem_permissao'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
  },
};
