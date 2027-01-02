import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { CriarRecorrenciaValidator } from '../validators/criar-recorrencia.validator.js';
import { ListarRecorrenciasValidator } from '../validators/listar-recorrencias.validator.js';
import { RecorrenciaSchema, ResumoDaRecorrenciaSchema } from './recorrencias.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  INDISPONIVEL,
  CRIADO,
} = StatusHttp;

const BASE = { tag: 'Recorrências', acesso: 'sessao', modulo: 'contas_a_pagar' } as const;
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const SEM_ACESSO = ['sem_organizacao_ativa', 'sem_permissao'];
const LIMITE = ['limite_excedido'];

const CRIAR: RotaDocumentada = {
  ...BASE,
  metodo: 'post',
  caminho: '/recorrencias',
  operacao: 'recorrencias.criar',
  resumo: [
    'Cria a recorrência de um título a pagar ou a receber. Nasce ativa e não gera título agora: cada título é',
    'gerado antecedenciaDias antes do vencimento (gerarEm).',
    'As datas contam sempre do inicio: vencendo no dia 31, o mês curto vence no último dia e o seguinte volta',
    'ao 31. diaDeReferencia serve ao início no último dia do mês (início em 28/02 com referência 31: sempre no',
    'fim do mês). Termina em fim, depois de ocorrenciasMax títulos, ou não termina.',
    'Combinação incoerente → 422 recorrencia_invalida com detalhes.motivo: inicio_no_passado,',
    'inicio_distante, intervalo_obrigatorio, intervalo_so_na_personalizada, intervalo_fora_da_faixa,',
    'dia_de_referencia_so_em_meses, dia_de_referencia_diferente_do_inicio, fim_e_quantidade ou',
    'fim_antes_do_inicio.',
    'Encargos → 422 encargos_invalidos com detalhes.motivo: percentual_fora_da_faixa, desconto_sem_data (falta',
    'descontoDias), data_sem_desconto (descontoDias sem desconto), desconto_maior_que_parcela (o desconto',
    'precisa ser menor que o valor) ou desconto_antes_da_geracao (descontoDias maior que antecedenciaDias: o',
    'desconto acabaria antes de o título existir).',
    'Pessoa, categorias, centros e conta seguem as regras de POST /titulos. Auditado em recorrencia.criar.',
    'Limite de escritas compartilhado com o dos títulos (30 por minuto por usuário na empresa ativa).',
  ].join(' '),
  permissao: 'recorrencias.gerenciar',
  regras: ['RN-06', 'RN-11', 'RN-18'],
  idempotente: true,
  corpo: new CriarRecorrenciaValidator().paraOpenApi(),
  resposta: RecorrenciaSchema,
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
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: ['csrf_invalido', ...SEM_ACESSO],
    [CONFLITO]: ['idempotencia_conflito', 'requisicao_em_andamento'],
    [REGRA_VIOLADA]: [
      'recorrencia_invalida',
      'rateio_nao_fecha',
      'rateio_linha_sem_valor',
      'rateio_linha_repetida',
      'encargos_invalidos',
      'pessoa_inexistente',
      'pessoa_inativa',
      'categoria_inexistente',
      'categoria_inativa',
      'categoria_sintetica',
      'centro_custo_inexistente',
      'centro_custo_inativo',
      'conta_inexistente',
      'conta_inativa',
    ],
    [LIMITE_EXCEDIDO]: LIMITE,
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};

const LISTAR: RotaDocumentada = {
  ...BASE,
  metodo: 'get',
  caminho: '/recorrencias',
  operacao: 'recorrencias.listar',
  resumo:
    'Recorrências da empresa ativa, da mais nova à mais antiga, por cursor, sem rateio nem histórico de ' +
    'valores. Filtros combinados com E: status (ausente: todas), tipo e pessoaId.',
  permissao: 'titulos.ver',
  regras: ['RN-06', 'RN-11'],
  consulta: new ListarRecorrenciasValidator().paraOpenApi(),
  paginada: true,
  resposta: ResumoDaRecorrenciaSchema.array(),
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: SEM_ACESSO,
    [LIMITE_EXCEDIDO]: LIMITE,
  },
};

const OBTER: RotaDocumentada = {
  ...BASE,
  metodo: 'get',
  caminho: '/recorrencias/:id',
  operacao: 'recorrencias.obter',
  resumo: 'A recorrência com o rateio e o histórico de valores. De outra empresa → 404.',
  permissao: 'titulos.ver',
  regras: ['RN-06', 'RN-11'],
  resposta: RecorrenciaSchema,
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: SEM_ACESSO,
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [LIMITE_EXCEDIDO]: LIMITE,
  },
};

export const ROTAS_RECORRENCIAS: readonly RotaDocumentada[] = [CRIAR, LISTAR, OBTER];
