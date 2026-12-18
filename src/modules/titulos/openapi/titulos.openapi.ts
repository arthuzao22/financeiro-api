import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { CriarTituloValidator } from '../validators/criar-titulo.validator.js';
import { ListarTitulosValidator } from '../validators/listar-titulos.validator.js';
import { TotaisDosTitulosValidator } from '../validators/totais-dos-titulos.validator.js';
import { ResumoDoTituloSchema, TituloSchema, TotaisDosTitulosSchema } from './titulos.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
  CRIADO,
  NAO_ENCONTRADO,
} = StatusHttp;

const TAG = 'Títulos';
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const SEM_ACESSO = ['sem_organizacao_ativa', 'sem_permissao'];
const LIMITE = ['limite_excedido'];
const ERROS_DA_LEITURA = [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO];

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

const FILTROS = [
  'Filtros combinados com E: tipo; situacao (padrão nao_cancelados; um status ou todos); vencidos',
  '(true: alguma parcela aberta ou parcial vencida antes de hoje no fuso da empresa; false: nenhuma,',
  'inclui liquidados); vencimentoDe/vencimentoAte (alguma parcela não cancelada vence no intervalo,',
  'inclusivo; no título cancelado, qualquer parcela); competenciaDe/competenciaAte ("AAAA-MM", inclusivos);',
  'pessoaId; categoriaId e centroDeCustoId (alguma linha do rateio, id exato, sem as filhas); busca',
  '(literal, sem curingas, na descrição, no número do documento e no nome ou nome fantasia da pessoa).',
  'Os valores são sempre do título inteiro: o período escolhe títulos, não recorta valores (para "quanto',
  'vence em X", use GET /parcelas). valorBaixado é o principal baixado, não o valor pago; são obrigações,',
  'não caixa (RN-01, RN-03). Títulos aguardando aprovação e rejeitados entram (ainda são obrigação).',
].join(' ');

const LISTAR: RotaDocumentada = {
  metodo: 'get',
  caminho: '/titulos',
  operacao: 'titulos.listar',
  tag: TAG,
  resumo: [
    'Títulos a pagar e a receber da empresa ativa, do mais novo ao mais antigo (pelo id), por cursor.',
    FILTROS,
    'Cada título traz valor, baixado, saldo, parcelas (não canceladas) e liquidadas, próximo vencimento',
    '(o menor entre as abertas e parciais, pode ser passado), vencido e acoesPermitidas.',
  ].join(' '),
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.ver',
  regras: ['RN-01', 'RN-06'],
  consulta: new ListarTitulosValidator().paraOpenApi(),
  paginada: true,
  resposta: ResumoDoTituloSchema.array(),
  erros: ERROS_DA_LEITURA,
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: SEM_ACESSO,
    [LIMITE_EXCEDIDO]: LIMITE,
  },
};

const TOTAIS: RotaDocumentada = {
  metodo: 'get',
  caminho: '/titulos/totais',
  operacao: 'titulos.totais',
  tag: TAG,
  resumo: [
    'Totais dos títulos que passam nos mesmos filtros de GET /titulos (sem cursor nem limite), a pagar e a',
    'receber separados: quantidade, valorTotal, valorBaixado, saldo (das parcelas não canceladas) e',
    'saldoVencido (só das parcelas abertas e parciais vencidas antes de hoje, fuso da empresa). Centavos',
    'exatos, sem limite de dígitos; o tipo sem título vem zerado. Cancelados só entram com situacao',
    'cancelado ou todos (somam no valorTotal, saldo zero): sem cancelados, valorTotal = valorBaixado + saldo.',
    FILTROS,
  ].join(' '),
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.ver',
  regras: ['RN-01', 'RN-06'],
  consulta: new TotaisDosTitulosValidator().paraOpenApi(),
  resposta: TotaisDosTitulosSchema,
  erros: ERROS_DA_LEITURA,
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: SEM_ACESSO,
    [LIMITE_EXCEDIDO]: LIMITE,
  },
};

const OBTER: RotaDocumentada = {
  metodo: 'get',
  caminho: '/titulos/:id',
  operacao: 'titulos.obter',
  tag: TAG,
  resumo:
    'Um título da empresa ativa com parcelas (canceladas inclusive, por número), rateio e acoesPermitidas: ' +
    'o mesmo formato da criação. Título de outra empresa → 404 nao_encontrado.',
  acesso: 'sessao',
  modulo: 'contas_a_pagar',
  permissao: 'titulos.ver',
  regras: ['RN-06'],
  resposta: TituloSchema,
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: SEM_ACESSO,
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [LIMITE_EXCEDIDO]: LIMITE,
  },
};

/** Títulos a pagar e a receber da empresa ativa (S4.3 D52; S4.4 D53). */
export const ROTAS_TITULOS: readonly RotaDocumentada[] = [LISTAR, TOTAIS, OBTER, CRIAR];
