import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AlterarValorValidator } from '../validators/alterar-valor.validator.js';
import { CorrigirValorValidator } from '../validators/corrigir-valor.validator.js';
import { CriarRecorrenciaValidator } from '../validators/criar-recorrencia.validator.js';
import { EditarRecorrenciaValidator } from '../validators/editar-recorrencia.validator.js';
import { ListarRecorrenciasValidator } from '../validators/listar-recorrencias.validator.js';
import {
  RecorrenciaSchema,
  ResumoDaRecorrenciaSchema,
  ValorAlteradoSchema,
} from './recorrencias.respostas.js';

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

const DAS_REFERENCIAS = [
  'pessoa_inexistente',
  'pessoa_inativa',
  'categoria_inexistente',
  'categoria_inativa',
  'categoria_sintetica',
  'centro_custo_inexistente',
  'centro_custo_inativo',
  'conta_inexistente',
  'conta_inativa',
];

const CRIAR: RotaDocumentada = {
  ...BASE,
  metodo: 'post',
  caminho: '/recorrencias',
  operacao: 'recorrencias.criar',
  resumo: [
    'Cria a recorrência de um título a pagar ou a receber. Nasce ativa. Cada título é gerado antecedenciaDias',
    'antes do vencimento (gerarEm); se o prazo já chegou, sai em seguida, em segundo plano: a resposta não espera.',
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
      ...DAS_REFERENCIAS,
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

/** O que toda leitura de uma recorrência tem em comum. */
export const DA_LEITURA = {
  ...BASE,
  metodo: 'get',
  permissao: 'titulos.ver',
  regras: ['RN-06', 'RN-11'],
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: SEM_ACESSO,
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [LIMITE_EXCEDIDO]: LIMITE,
  },
} as const;

const OBTER: RotaDocumentada = {
  ...DA_LEITURA,
  caminho: '/recorrencias/:id',
  operacao: 'recorrencias.obter',
  resumo: 'A recorrência com o rateio e o histórico de valores. De outra empresa → 404.',
  resposta: RecorrenciaSchema,
};

/** O que toda mudança numa recorrência existente tem em comum. */
export const DA_MUDANCA = {
  ...BASE,
  permissao: 'recorrencias.gerenciar',
  idempotente: true,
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
} as const;

export const codigosDaMudanca = (regras: readonly string[]): NonNullable<RotaDocumentada['codigos']> => ({
  [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
  [NAO_AUTENTICADO]: SEM_SESSAO,
  [PROIBIDO]: ['csrf_invalido', ...SEM_ACESSO],
  [NAO_ENCONTRADO]: ['nao_encontrado'],
  [CONFLITO]: ['estado_alterado', 'idempotencia_conflito', 'requisicao_em_andamento'],
  [REGRA_VIOLADA]: ['recorrencia_nao_editavel', ...regras],
  [LIMITE_EXCEDIDO]: LIMITE,
  [INDISPONIVEL]: ['limite_indisponivel'],
});

const COMUM_DA_MUDANCA = [
  'Exige recorrencias.gerenciar e também titulos.ver. Só ativa ou pausada (422 recorrencia_nao_editavel com',
  'detalhes.status), com a versao lida (409 estado_alterado com detalhes.versao).',
];

const EDITAR: RotaDocumentada = {
  ...DA_MUDANCA,
  metodo: 'patch',
  caminho: '/recorrencias/:id',
  operacao: 'recorrencias.editar',
  resumo: [
    'Edita a recorrência: campo ausente não muda e null tira. tipo nunca muda, e o valor tem rota própria (400).',
    ...COMUM_DA_MUDANCA,
    'Depois do 1º título gerado, inicio, frequencia, intervalo e diaDeReferencia não mudam: 422',
    'recorrencia_com_titulos com detalhes.campos. inicio novo leva proximaData para ele; mudar só frequencia,',
    'intervalo ou diaDeReferencia a leva para a primeira data válida a partir da que estava marcada. Inicio',
    'mais cedo que o primeiro valor: o primeiro valor passa a valer desde ele, numa linha nova de valores.',
    'As combinações são as da criação (422 recorrencia_invalida e encargos_invalidos, com detalhes.motivo), mais',
    'termino_sem_proxima_data: o término novo não deixa nenhuma data (para parar, cancele). Rateio e desconto',
    'são conferidos em todo valor ainda a usar: o da próxima data e os seguintes.',
    'Só referência nova é conferida: a já vinculada e desativada não trava a edição. O rateio enviado substitui o',
    'inteiro, e a ordem das linhas conta (a última leva o resto em centavos).',
    'São sensíveis pessoa, rateio, encargos, início, frequência, intervalo, dia de referência e término: quem os',
    'muda não aprova os títulos gerados depois (RN-08), e bloqueio e confirmação de duplicidade saem.',
    'contaPrevistaId nova tira só o bloqueio. Os títulos já gerados não mudam.',
    'A receber, criar ou aumentar o desconto ou dar mais prazo a ele (descontoDias menor) exige justificativa de',
    '10 a 500 caracteres (422 justificativa_obrigatoria com detalhes.motivos: desconto_criado_ou_aumentado).',
    'Também voltar o início para quando o valor era menor (valor_reduzido) e levar proximaData para depois de',
    'datas já vencidas, que não serão geradas (datas_puladas). A pagar, as puladas só vão para a auditoria.',
    'Sem mudança real, devolve a atual sem gravar. Auditado em recorrencia.editar, só com o que mudou.',
  ].join(' '),
  regras: ['RN-06', 'RN-08', 'RN-11', 'RN-17', 'RN-18'],
  corpo: new EditarRecorrenciaValidator().paraOpenApi(),
  resposta: RecorrenciaSchema,
  codigos: codigosDaMudanca([
    'recorrencia_com_titulos',
    'recorrencia_invalida',
    'recorrencia_limite_de_valores',
    'rateio_nao_fecha',
    'rateio_linha_sem_valor',
    'rateio_linha_repetida',
    'encargos_invalidos',
    'justificativa_obrigatoria',
    ...DAS_REFERENCIAS,
  ]),
};

const ALTERAR_VALOR: RotaDocumentada = {
  ...DA_MUDANCA,
  metodo: 'post',
  caminho: '/recorrencias/:id/valores',
  operacao: 'recorrencias.alterarValor',
  resumo: [
    'Muda o valor a partir de uma data: vale para os vencimentos de vigenteDesde até a vigência seguinte.',
    ...COMUM_DA_MUDANCA,
    'Título já gerado não muda: titulosGerados traz os não cancelados que já saíram no período, para corrigir um',
    'a um se for o caso. vigenteDesde vai do início ao fim da recorrência: 422 recorrencia_invalida com',
    'detalhes.motivo vigencia_antes_do_inicio ou vigencia_depois_do_fim. Um valor por data (422',
    'recorrencia_vigencia_repetida) e até 120 por recorrência (422 recorrencia_limite_de_valores).',
    'O valor precisa dar 1 centavo por linha do rateio (422 rateio_linha_sem_valor) e ser maior que o desconto',
    '(422 encargos_invalidos). A receber, valor menor que o que valia na data exige justificativa de 10 a 500',
    'caracteres (422 justificativa_obrigatoria com detalhes.motivos: valor_reduzido).',
    'Quem muda o valor não aprova os títulos gerados depois (RN-08); bloqueio e confirmação de duplicidade',
    'saem. Auditado em recorrencia.alterar_valor.',
  ].join(' '),
  regras: ['RN-06', 'RN-08', 'RN-11', 'RN-17', 'RN-18'],
  corpo: new AlterarValorValidator().paraOpenApi(),
  resposta: ValorAlteradoSchema,
  sucesso: CRIADO,
  codigos: codigosDaMudanca([
    'recorrencia_invalida',
    'recorrencia_vigencia_repetida',
    'recorrencia_limite_de_valores',
    'rateio_linha_sem_valor',
    'encargos_invalidos',
    'justificativa_obrigatoria',
  ]),
};

const CORRIGIR_VALOR: RotaDocumentada = {
  ...DA_MUDANCA,
  metodo: 'patch',
  caminho: '/recorrencias/:id/valores/:valorId',
  operacao: 'recorrencias.corrigirValor',
  resumo: [
    'Corrige um valor que nenhum título usou; a vigência não muda. Se algum título, mesmo cancelado, já saiu a',
    'partir da vigência → 422 recorrencia_valor_ja_usado: inclua outro em POST /recorrencias/{id}/valores.',
    ...COMUM_DA_MUDANCA,
    'Valor que não é desta recorrência → 404. Rateio, desconto, justificativa (valor menor que o corrigido) e',
    'efeitos como em POST /recorrencias/{id}/valores. O mesmo valor devolve a atual sem gravar. Auditado em',
    'recorrencia.corrigir_valor.',
  ].join(' '),
  regras: ['RN-06', 'RN-08', 'RN-11', 'RN-17', 'RN-18'],
  corpo: new CorrigirValorValidator().paraOpenApi(),
  resposta: RecorrenciaSchema,
  codigos: codigosDaMudanca([
    'recorrencia_valor_ja_usado',
    'rateio_linha_sem_valor',
    'encargos_invalidos',
    'justificativa_obrigatoria',
  ]),
};

export const ROTAS_RECORRENCIAS: readonly RotaDocumentada[] = [
  CRIAR,
  LISTAR,
  OBTER,
  EDITAR,
  ALTERAR_VALOR,
  CORRIGIR_VALOR,
];
