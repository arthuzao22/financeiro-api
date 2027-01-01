import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AlterarMapeamentoCsvValidator } from '../validators/alterar-mapeamento-csv.validator.js';
import { CriarMapeamentoCsvValidator } from '../validators/criar-mapeamento-csv.validator.js';
import { ListarMapeamentosCsvValidator } from '../validators/listar-mapeamentos-csv.validator.js';
import { MapeamentoCsvSchema, ModeloGenericoSchema } from './mapeamentos-csv.respostas.js';

const {
  CRIADO,
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
} = StatusHttp;

const SEM_ACESSO = ['sem_organizacao_ativa', 'modulo_inativo', 'sem_permissao'];
const NAO_ACHADO = { [NAO_ENCONTRADO]: ['nao_encontrado'] };

const COMUM = {
  tag: 'Extratos',
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'extratos.importar',
} as const;

const CODIGOS_DA_LEITURA = {
  [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
  [PROIBIDO]: SEM_ACESSO,
  [LIMITE_EXCEDIDO]: ['limite_excedido'],
};
const CODIGOS_DA_ESCRITA = {
  ...CODIGOS_DA_LEITURA,
  [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
  [PROIBIDO]: ['csrf_invalido', ...SEM_ACESSO],
  [INDISPONIVEL]: ['limite_indisponivel'],
};
const LIMITE_DE_ESCRITAS = 'Limite de escritas compartilhado com os títulos (30 por minuto)';
const DA_IDEMPOTENCIA = ['idempotencia_conflito', 'requisicao_em_andamento'];
const NOME_EXISTENTE = 'mapeamento_csv_nome_existente';
const COLUNA_EM_CONFLITO = 'mapeamento_csv_coluna_em_conflito';

const LISTAR: RotaDocumentada = {
  ...COMUM,
  metodo: 'get',
  caminho: '/mapeamentos-csv',
  operacao: 'mapeamentosCsv.listar',
  resumo:
    'Modelos que dizem como ler o extrato CSV de um banco, por nome e sem paginação. Com contaId, os que ' +
    'servem para a conta: os dela e os gerais (contaId null). Para importar, ofereça só os ativos',
  consulta: new ListarMapeamentosCsvValidator().paraOpenApi(),
  resposta: MapeamentoCsvSchema.array(),
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
  codigos: { ...CODIGOS_DA_LEITURA, [REQUISICAO_INVALIDA]: ['validacao'] },
};

const GENERICO: RotaDocumentada = {
  ...COMUM,
  metodo: 'get',
  caminho: '/mapeamentos-csv/generico',
  operacao: 'mapeamentosCsv.generico',
  resumo:
    'Ponto de partida para preencher um modelo novo; não é o formato de nenhum banco. Nada fica gravado na ' +
    'empresa: a pessoa ajusta aos nomes das colunas do arquivo dela e salva com POST /mapeamentos-csv',
  resposta: ModeloGenericoSchema,
  erros: [NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
  codigos: CODIGOS_DA_LEITURA,
};

const OBTER: RotaDocumentada = {
  ...COMUM,
  metodo: 'get',
  caminho: '/mapeamentos-csv/:id',
  operacao: 'mapeamentosCsv.obter',
  resumo: 'Um modelo da empresa ativa, ativo ou inativo',
  resposta: MapeamentoCsvSchema,
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
  codigos: { ...CODIGOS_DA_LEITURA, ...NAO_ACHADO, [REQUISICAO_INVALIDA]: ['validacao'] },
};

const CRIAR: RotaDocumentada = {
  ...COMUM,
  metodo: 'post',
  caminho: '/mapeamentos-csv',
  operacao: 'mapeamentosCsv.criar',
  resumo: [
    'Salva um modelo ativo, de uma conta ou geral. Ordem das recusas: 422 mapeamento_csv_coluna_em_conflito,',
    'com detalhes.coluna (data, valor, letra, débito, crédito e descrição não dividem coluna; o documento só',
    'pode repetir uma da descrição); 422 conta_inexistente (ou de outra empresa), conta_inativa ou',
    'conta_nao_aceita_extrato (caixa), com detalhes.contaId; 422 mapeamentos_csv_demais, com detalhes.limite',
    '(200 por empresa, com os inativos: mude um que não usa mais); 409 mapeamento_csv_nome_existente (entre os',
    'ativos da mesma conta, ou entre os gerais, sem diferenciar maiúsculas). Separador e decimal podem ser os',
    'dois vírgula, desde que o banco escreva o valor entre aspas. Auditoria: mapeamento_csv.criar.',
    `${LIMITE_DE_ESCRITAS}.`,
  ].join(' '),
  regras: ['RN-18'],
  idempotente: true,
  corpo: new CriarMapeamentoCsvValidator().paraOpenApi(),
  resposta: MapeamentoCsvSchema,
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
    ...CODIGOS_DA_ESCRITA,
    [CONFLITO]: [NOME_EXISTENTE, ...DA_IDEMPOTENCIA],
    [REGRA_VIOLADA]: [
      COLUNA_EM_CONFLITO,
      'conta_inexistente',
      'conta_inativa',
      'conta_nao_aceita_extrato',
      'mapeamentos_csv_demais',
    ],
  },
};

const ALTERAR: RotaDocumentada = {
  ...COMUM,
  metodo: 'patch',
  caminho: '/mapeamentos-csv/:id',
  operacao: 'mapeamentosCsv.alterar',
  resumo: [
    'Muda nome, config (inteira) ou ativo; ausente mantém, e a conta não muda. Não há exclusão: desative com',
    'ativo false. As importações já criadas não mudam, nem a que está processando: cada uma guarda a cópia da',
    'config. Sem mudança real, devolve o atual sem gravar. Ordem das recusas: 404; 409 estado_alterado, com',
    'detalhes.versao; 422 mapeamento_csv_coluna_em_conflito, com detalhes.coluna; 409',
    'mapeamento_csv_nome_existente (também ao reativar). Auditoria: mapeamento_csv.alterar, só com o que mudou.',
    `${LIMITE_DE_ESCRITAS}.`,
  ].join(' '),
  regras: ['RN-18'],
  idempotente: true,
  corpo: new AlterarMapeamentoCsvValidator().paraOpenApi(),
  resposta: MapeamentoCsvSchema,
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
    ...CODIGOS_DA_ESCRITA,
    ...NAO_ACHADO,
    [CONFLITO]: ['estado_alterado', NOME_EXISTENTE, ...DA_IDEMPOTENCIA],
    [REGRA_VIOLADA]: [COLUNA_EM_CONFLITO],
  },
};

/** Modelos de leitura do CSV (S7.5). */
export const ROTAS_MAPEAMENTOS_CSV: readonly RotaDocumentada[] = [LISTAR, GENERICO, OBTER, CRIAR, ALTERAR];
