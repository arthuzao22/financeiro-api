import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { ListarAprovacoesValidator } from '../validators/listar-aprovacoes.validator.js';
import { SolicitacaoDeAprovacaoSchema } from './central-de-aprovacoes.respostas.js';
import { SolicitacaoDoHistoricoSchema } from './historico-de-aprovacao.respostas.js';

const { REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO } = StatusHttp;

const COMUM = { metodo: 'get', tag: 'Aprovações', acesso: 'sessao' } as const;
const CODIGOS = {
  [REQUISICAO_INVALIDA]: ['validacao'],
  [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
  [LIMITE_EXCEDIDO]: ['limite_excedido'],
};

const LISTAR_PENDENTES: RotaDocumentada = {
  ...COMUM,
  caminho: '/aprovacoes',
  operacao: 'aprovacoes.listarPendentes',
  modulo: 'aprovacoes',
  permissao: 'titulos.aprovar',
  resumo: [
    'Solicitações que quem está logado pode decidir agora, da mais antiga para a mais nova, por cursor.',
    'Traz a aprovação do título e o pedido de excesso de multa e juros de uma parcela (excesso preenchido).',
    'Ficam de fora as de título que a pessoa criou ou em que fez edição sensível, o excesso que ela pediu, as de',
    'nível em que ela não é aprovadora e as que ela já decidiu. Filtros combinados com E, sempre sobre o título,',
    'também no excesso. O id e a versao são da solicitação: vão em',
    'aprovar e rejeitar. Basta titulos.aprovar: descrição, fornecedor e valor aparecem mesmo sem titulos.ver.',
  ].join(' '),
  regras: ['RN-06', 'RN-08', 'RN-09'],
  consulta: new ListarAprovacoesValidator().paraOpenApi(),
  paginada: true,
  resposta: SolicitacaoDeAprovacaoSchema.array(),
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
  codigos: { ...CODIGOS, [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'] },
};

const HISTORICO: RotaDocumentada = {
  ...COMUM,
  caminho: '/titulos/:id/aprovacoes',
  operacao: 'titulos.historicoDeAprovacao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.ver',
  resumo: [
    'Histórico de aprovação do título (:id é o do título): todas as solicitações, da última para a primeira,',
    'com a regra e os níveis como eram ao abrir e as decisões, inclusive os pedidos de excesso de multa e juros',
    'das parcelas (excesso preenchido). Sem paginação; vazio se nunca precisou de',
    'aprovação. Continua visível com o módulo aprovacoes desligado; nesse caso acoesPermitidas vem vazia.',
  ].join(' '),
  regras: ['RN-08', 'RN-12'],
  resposta: SolicitacaoDoHistoricoSchema.array(),
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
  codigos: { ...CODIGOS, [NAO_ENCONTRADO]: ['nao_encontrado'] },
};

/** Pendentes e histórico (S5.5c; D61, D64 n, D65 d). */
export const ROTAS_CONSULTAS_DE_APROVACAO: readonly RotaDocumentada[] = [LISTAR_PENDENTES, HISTORICO];
