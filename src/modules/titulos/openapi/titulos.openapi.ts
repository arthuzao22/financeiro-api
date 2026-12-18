import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { CriarTituloValidator } from '../validators/criar-titulo.validator.js';
import { TituloSchema } from './titulos.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
  CRIADO,
} = StatusHttp;

const REGRAS_DA_CRIACAO = [
  'parcelamento_invalido',
  'rateio_nao_fecha',
  'rateio_linha_sem_valor',
  'rateio_linha_repetida',
  'encargos_invalidos',
  'linha_digitavel_invalida',
  'linha_digitavel_divergente',
  'pessoa_inexistente',
  'pessoa_inativa',
  'categoria_inexistente',
  'categoria_inativa',
  'categoria_sintetica',
  'centro_custo_inexistente',
  'centro_custo_inativo',
  'conta_inexistente',
  'conta_inativa',
  'justificativa_obrigatoria',
  'possivel_duplicidade',
];

const RESUMO = [
  'Cria um título a pagar ou a receber (contas_a_pagar e contas_a_receber, os dois sempre ativos), aberto.',
  'Parcelas em partes_iguais (a API divide o total; a última leva o resto) ou manual (numeradas pela ordem',
  'do vencimento); rateio por percentual (soma 100) ou por valor (soma o total), em categorias analíticas',
  'e ativas e centros de custo ativos da empresa. Encargos (multa, juros ao mês, desconto em valor fixo por',
  'parcela) iguais em todas as parcelas; contaPrevistaId copiada para cada parcela.',
  'Linha digitável: uma parcela só (400), DVs conferidos (422 linha_digitavel_invalida), valor e vencimento',
  'lidos iguais aos da parcela (422 linha_digitavel_divergente, detalhes.campos); repetida num título não',
  'cancelado da empresa → 409 linha_digitavel_duplicada (RN-07a).',
  'RN-07b: parcela não cancelada de título não cancelado do mesmo tipo, mesma pessoa, mesmo valor e',
  'vencimento → 422 possivel_duplicidade com detalhes.existentes (até 20: tituloId, parcelaId, numero, valor,',
  'vencimento, statusDoTitulo, criadoEm; descricao e documentoNumero com titulos.ver) e detalhes.haMais.',
  'Para seguir, reenvie com outra Idempotency-Key, confirmarDuplicidade: true (exige',
  'titulos.confirmar_duplicidade, senão 403 sem_permissao) e justificativa de 10 a 500 caracteres.',
  'Auditado em titulo.criar e, com a confirmação, titulo.confirmar_duplicidade.',
  'Limite próprio: 30 escritas de títulos por minuto por usuário na empresa ativa (429 limite_excedido).',
].join(' ');

const CRIAR: RotaDocumentada = {
  metodo: 'post',
  caminho: '/titulos',
  operacao: 'titulos.criar',
  tag: 'Títulos',
  resumo: RESUMO,
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.criar',
  regras: ['RN-06', 'RN-07a', 'RN-07b', 'RN-17', 'RN-18'],
  idempotente: true,
  corpo: new CriarTituloValidator().paraOpenApi(),
  resposta: TituloSchema,
  sucesso: CRIADO,
  erros: [
    REQUISICAO_INVALIDA,
    NAO_AUTENTICADO,
    PROIBIDO,
    CONFLITO,
    REGRA_VIOLADA,
    LIMITE_EXCEDIDO,
    INDISPONIVEL,
  ],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
    [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
    [PROIBIDO]: ['csrf_invalido', 'sem_organizacao_ativa', 'sem_permissao'],
    [CONFLITO]: ['linha_digitavel_duplicada', 'idempotencia_conflito', 'requisicao_em_andamento'],
    [REGRA_VIOLADA]: REGRAS_DA_CRIACAO,
    [LIMITE_EXCEDIDO]: ['limite_excedido'],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};

/** Títulos a pagar e a receber da empresa ativa (S4.3, D52). */
export const ROTAS_TITULOS: readonly RotaDocumentada[] = [CRIAR];
