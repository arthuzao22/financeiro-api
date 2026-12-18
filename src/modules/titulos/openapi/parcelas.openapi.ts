import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AgendarParcelaValidator } from '../validators/agendar-parcela.validator.js';
import { ListarParcelasValidator } from '../validators/listar-parcelas.validator.js';
import { ParcelaDaAgendaSchema } from './titulos.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
  OK,
} = StatusHttp;

const TAG = 'Títulos';
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];

const RESUMO = [
  'Agenda por parcela da empresa ativa (a pagar e a receber), por vencimento e id, por cursor.',
  'situacao: em_aberto (padrão: aberta e parcial), um status ou todas. Filtros: tipo, pessoaId,',
  'vencimentoDe/vencimentoAte (inclusivos) ou janela, no "hoje" do fuso da empresa e sobre a data prevista',
  '(dataProgramada ou o vencimento): vencidas (vencimento antes de hoje), hoje (vencimento ou dataProgramada',
  'a partir de hoje e prevista até hoje) e semana (idem até o domingo; semana de segunda a domingo; contém',
  'hoje). A vencida agendada para hoje ou para a semana aparece em vencidas e também em hoje/semana.',
  'janela com vencimentoDe/vencimentoAte ou com situacao liquidada, cancelada ou todas → 400 validacao.',
  'Parcelas de títulos aguardando aprovação e rejeitados entram. Cada parcela traz valor, baixado',
  '(principal), saldo, vencida, dataPrevista, o essencial do título e acoesPermitidas.',
].join(' ');

const RESUMO_DO_AGENDAMENTO = [
  'Exige titulos.editar e também titulos.ver (devolve a parcela com dados do título): sem uma delas, 403 sem_permissao.',
  'Agenda, reagenda ou desagenda a parcela: dataProgramada (quando pagar ou receber) e contaPrevistaId',
  '(onde). Ausente mantém; null limpa; ao menos um dos dois (400). versao é a da parcela (409',
  'estado_alterado com detalhes.versao). Só parcela aberta ou parcial de título aguardando aprovação,',
  'aberto ou rejeitado (422 parcela_nao_agendavel com detalhes.statusDaParcela e statusDoTitulo); baixa',
  'parcial não impede. dataProgramada nova antes de hoje no fuso da empresa → 422 data_programada_invalida',
  '(detalhes.hoje); hoje e depois do vencimento são aceitos (encargos não são calculados aqui). Conta nova',
  'precisa ser da empresa e ativa (422 conta_inexistente/conta_inativa, detalhes.contaPrevistaId). Sem',
  'mudança: 200 sem gravar. Sobe a versão da parcela e a do título. Não mexe em saldo, livro, totais nem',
  'DRE. Auditoria parcela.agendar. Devolve a parcela como na agenda.',
].join(' ');

const LISTAR: RotaDocumentada = {
  metodo: 'get',
  caminho: '/parcelas',
  operacao: 'parcelas.listar',
  tag: TAG,
  resumo: RESUMO,
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.ver',
  regras: ['RN-01', 'RN-06'],
  consulta: new ListarParcelasValidator().paraOpenApi(),
  paginada: true,
  resposta: ParcelaDaAgendaSchema.array(),
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: ['sem_organizacao_ativa', 'sem_permissao'],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
  },
};

const AGENDAR: RotaDocumentada = {
  metodo: 'patch',
  caminho: '/parcelas/:id/agendamento',
  operacao: 'parcelas.agendar',
  tag: TAG,
  resumo: RESUMO_DO_AGENDAMENTO,
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.editar',
  regras: ['RN-01', 'RN-03', 'RN-18'],
  idempotente: true,
  corpo: new AgendarParcelaValidator().paraOpenApi(),
  resposta: ParcelaDaAgendaSchema,
  sucesso: OK,
  erros: [
    REQUISICAO_INVALIDA,
    NAO_AUTENTICADO,
    PROIBIDO,
    NAO_ENCONTRADO,
    CONFLITO,
    REGRA_VIOLADA,
    LIMITE_EXCEDIDO,
    INDISPONIVEL,
  ],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: ['csrf_invalido', 'sem_organizacao_ativa', 'sem_permissao'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: ['estado_alterado', 'idempotencia_conflito', 'requisicao_em_andamento'],
    [REGRA_VIOLADA]: [
      'parcela_nao_agendavel',
      'data_programada_invalida',
      'conta_inexistente',
      'conta_inativa',
    ],
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};

/** Agenda de parcelas (S4.4, D53 i, D55 h) e agendamento (S4.6, D55). */
export const ROTAS_PARCELAS: readonly RotaDocumentada[] = [LISTAR, AGENDAR];
