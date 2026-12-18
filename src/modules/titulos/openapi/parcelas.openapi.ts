import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { ListarParcelasValidator } from '../validators/listar-parcelas.validator.js';
import { ParcelaDaAgendaSchema } from './titulos.respostas.js';

const { REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO } = StatusHttp;

const RESUMO = [
  'Agenda por parcela da empresa ativa (a pagar e a receber), por vencimento e id, por cursor.',
  'situacao: em_aberto (padrão: aberta e parcial), um status ou todas. Filtros: tipo, pessoaId,',
  'vencimentoDe/vencimentoAte (inclusivos) ou janela, no "hoje" do fuso da empresa e sobre a data prevista',
  '(dataProgramada ou o vencimento): vencidas (vencimento antes de hoje), hoje (vence a partir de hoje e',
  'prevista até hoje) e semana (idem até o domingo; semana de segunda a domingo; contém hoje). Vencida',
  'nunca cai em hoje nem em semana. janela com vencimentoDe/vencimentoAte ou com situacao liquidada,',
  'cancelada ou todas → 400 validacao. Parcelas de títulos aguardando aprovação e rejeitados entram.',
  'Cada parcela traz valor, baixado (principal), saldo, vencida, dataPrevista e o essencial do título.',
].join(' ');

/** Agenda de parcelas (S4.4, D53 i). */
export const ROTAS_PARCELAS: readonly RotaDocumentada[] = [
  {
    metodo: 'get',
    caminho: '/parcelas',
    operacao: 'parcelas.listar',
    tag: 'Títulos',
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
      [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
      [PROIBIDO]: ['sem_organizacao_ativa', 'sem_permissao'],
      [LIMITE_EXCEDIDO]: ['limite_excedido'],
    },
  },
];
