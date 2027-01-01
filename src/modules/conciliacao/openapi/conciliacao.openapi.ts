import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { ListarSugestoesValidator } from '../validators/listar-sugestoes.validator.js';
import { ROTA_ACEITAR_SUGESTOES } from './aceitar-sugestoes.openapi.js';
import { LinhaComSugestoesSchema } from './conciliacao.respostas.js';
import { ROTA_CONCILIAR } from './conciliar.openapi.js';
import { ROTA_CRIAR_PELA_LINHA } from './criar-pela-linha.openapi.js';
import { ROTA_DESFAZER_CONCILIACAO } from './desfazer-conciliacao.openapi.js';
import { ROTA_LISTAR_EXTRATOS } from './extratos.openapi.js';
import { ROTA_PENDENTES, ROTA_PENDENTES_NO_LIVRO } from './pendentes.openapi.js';

const { REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, REGRA_VIOLADA, LIMITE_EXCEDIDO } =
  StatusHttp;

const RESUMO = [
  'As linhas do extrato da conta que esperam conciliação, da data mais nova para a mais antiga (e por id), e',
  'até 5 sugestões para cada uma: movimentações do livro ainda não conciliadas e parcelas que aceitam baixa.',
  'Exige conciliacao.operar e também titulos.ver e cadastros.ver: sem uma delas, 403 sem_permissao na rota',
  'inteira. Só entra o mesmo valor, com o mesmo lado, até 3 dias antes ou depois; a parcela vale pelo saldo ou',
  'pelo valor com encargos no dia da linha, no vencimento ou na data programada. Nada é gravado: sugerir não',
  'concilia. A linha sem sugestão também vem, com a lista vazia. Ajuste de saldo e o estorno dele não são',
  'sugeridos. Com mais de 1.000 candidatas, 1.000 linhas iguais em disputa ou parcelas demais de valor muito',
  'próximo para conferir (3.000), candidatasDemais vem true e a lista, vazia. A página',
  'pode vir com menos linhas que o limite: siga o proximoCursor até ele ser null. As sugestões de uma linha',
  'não mudam com o limite nem com a página. Conta inexistente ou de outra empresa: 404; inativa: 422',
  'conta_inativa (detalhes.contaId), porque não concilia.',
].join(' ');

/** GET /conciliacao/sugestoes (S7.6, D100). */
const SUGESTOES: RotaDocumentada = {
  metodo: 'get',
  caminho: '/conciliacao/sugestoes',
  operacao: 'conciliacao.sugestoes',
  tag: 'Conciliação',
  resumo: RESUMO,
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'conciliacao.operar',
  regras: ['RN-01', 'RN-06', 'RN-19', 'RN-20'],
  consulta: new ListarSugestoesValidator().paraOpenApi(),
  paginada: true,
  resposta: LinhaComSugestoesSchema.array(),
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, REGRA_VIOLADA, LIMITE_EXCEDIDO],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'],
    [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
    [PROIBIDO]: ['sem_organizacao_ativa', 'modulo_inativo', 'sem_permissao'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [REGRA_VIOLADA]: ['conta_inativa'],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
  },
};

export const ROTAS_CONCILIACAO: readonly RotaDocumentada[] = [
  SUGESTOES,
  ROTA_PENDENTES,
  ROTA_PENDENTES_NO_LIVRO,
  ROTA_ACEITAR_SUGESTOES,
  ROTA_CONCILIAR,
  ROTA_DESFAZER_CONCILIACAO,
  ROTA_LISTAR_EXTRATOS,
  ROTA_CRIAR_PELA_LINHA,
];
