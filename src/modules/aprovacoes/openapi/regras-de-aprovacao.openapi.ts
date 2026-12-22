import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AlterarRegraDeAprovacaoValidator } from '../validators/alterar-regra-de-aprovacao.validator.js';
import { CriarRegraDeAprovacaoValidator } from '../validators/criar-regra-de-aprovacao.validator.js';
import { ListarRegrasDeAprovacaoValidator } from '../validators/listar-regras-de-aprovacao.validator.js';
import { RegraDeAprovacaoSchema } from './regras-de-aprovacao.respostas.js';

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

const IDEMPOTENCIA = ['idempotencia_conflito', 'requisicao_em_andamento'];
const REGRAS_DA_ESCRITA = [
  'regra_de_aprovacao_invalida',
  'categoria_inexistente',
  'centro_custo_inexistente',
  'aprovador_inexistente',
];

/** Módulo por plano: o 403 `modulo_inativo` é acrescentado pelo gerador. */
const COMUM = {
  tag: 'Aprovações',
  acesso: 'sessao',
  modulo: 'aprovacoes',
  permissao: 'aprovacoes.configurar',
} as const;

const CODIGOS_DA_LEITURA = {
  [REQUISICAO_INVALIDA]: ['validacao'],
  [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
  [LIMITE_EXCEDIDO]: ['limite_excedido'],
};
const CODIGOS_DA_ESCRITA = {
  ...CODIGOS_DA_LEITURA,
  [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
  [PROIBIDO]: ['csrf_invalido'],
  [INDISPONIVEL]: ['limite_indisponivel'],
};

const CORPO = [
  'A regra se aplica a título a pagar cujo total (soma das parcelas não canceladas) está na faixa, com',
  'limites inclusivos, e com uma linha do rateio que casa categoria e centro ao mesmo tempo; lista vazia ou',
  'limite null = qualquer. Entre as que se aplicam vale uma só: mais níveis, depois maior soma dos mínimos,',
  'maior prioridade e a mais antiga. Cada nível tem pessoas nomeadas (usuarioIds) ou um papel, nunca os',
  'dois; a ordem é a posição na lista e ninguém aprova dois níveis do mesmo título (RN-08).',
  'Defeito da regra → 422 regra_de_aprovacao_invalida com detalhes.motivo (niveis_vazios,',
  'minimo_invalido, pessoas_e_papel_juntos, nenhum_aprovador, minimo_maior_que_pessoas,',
  'valor_minimo_maior_que_maximo). Id que não é da empresa → 422 categoria_inexistente',
  '(detalhes.categoriaIds), centro_custo_inexistente (detalhes.centroDeCustoIds) ou aprovador_inexistente',
  '(detalhes.usuarioIds). Se falta gente para cumprir um nível hoje, a regra é salva e a resposta traz avisos.',
  'Limite próprio: 30 escritas de regras por minuto por usuário na empresa ativa (429 limite_excedido).',
].join(' ');

const LISTAR: RotaDocumentada = {
  ...COMUM,
  metodo: 'get',
  caminho: '/aprovacoes/regras',
  operacao: 'aprovacoes.regras.listar',
  resumo:
    'Regras de aprovação da empresa ativa, com níveis e avisos, da maior para a menor prioridade (no ' +
    'empate, a mais antiga). Sem paginação: até 100 por empresa. Sem o filtro, ativas e inativas',
  regras: ['RN-08', 'RN-09'],
  consulta: new ListarRegrasDeAprovacaoValidator().paraOpenApi(),
  resposta: RegraDeAprovacaoSchema.array(),
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
  codigos: CODIGOS_DA_LEITURA,
};

const OBTER: RotaDocumentada = {
  ...COMUM,
  metodo: 'get',
  caminho: '/aprovacoes/regras/:id',
  operacao: 'aprovacoes.regras.obter',
  resumo: 'Uma regra de aprovação da empresa ativa, com níveis e avisos',
  regras: ['RN-08', 'RN-09'],
  resposta: RegraDeAprovacaoSchema,
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
  codigos: { ...CODIGOS_DA_LEITURA, [NAO_ENCONTRADO]: ['nao_encontrado'] },
};

const CRIAR: RotaDocumentada = {
  ...COMUM,
  metodo: 'post',
  caminho: '/aprovacoes/regras',
  operacao: 'aprovacoes.regras.criar',
  resumo: [
    'Cria uma regra de aprovação.',
    CORPO,
    'Até 100 regras por empresa, contando as inativas (422 regras_de_aprovacao_demais, detalhes.limite e',
    'detalhes.total). Não mexe nos títulos já abertos. Auditado em regra_aprovacao.criar (RN-18).',
  ].join(' '),
  regras: ['RN-06', 'RN-08', 'RN-09', 'RN-18'],
  idempotente: true,
  corpo: new CriarRegraDeAprovacaoValidator().paraOpenApi(),
  resposta: RegraDeAprovacaoSchema,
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
    [CONFLITO]: IDEMPOTENCIA,
    [REGRA_VIOLADA]: [...REGRAS_DA_ESCRITA, 'regras_de_aprovacao_demais'],
  },
};

const ALTERAR: RotaDocumentada = {
  ...COMUM,
  metodo: 'patch',
  caminho: '/aprovacoes/regras/:id',
  operacao: 'aprovacoes.regras.alterar',
  resumo: [
    'Altera a regra com a versao lida (diferente → 409 estado_alterado, detalhes.versao). Ausente mantém;',
    'null na faixa tira o limite; categoriaIds, centroDeCustoIds e niveis trocam a lista inteira. Desativar',
    'e ativar são ativo: false e true; não há exclusão. O tipo de título não muda. A regra final (gravada +',
    'mudanças) é conferida como na criação.',
    CORPO,
    'Vale para os títulos novos e os editados depois: solicitação em curso segue a regra como era ao abrir,',
    'e título já aberto não muda. Sem mudança real: devolve a atual sem gravar nem auditar. Auditado em',
    'regra_aprovacao.alterar (RN-18).',
  ].join(' '),
  regras: ['RN-06', 'RN-08', 'RN-09', 'RN-18'],
  idempotente: true,
  corpo: new AlterarRegraDeAprovacaoValidator().paraOpenApi(),
  resposta: RegraDeAprovacaoSchema,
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
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: ['estado_alterado', ...IDEMPOTENCIA],
    [REGRA_VIOLADA]: REGRAS_DA_ESCRITA,
  },
};

/** Regras de aprovação da empresa ativa (S5.3, D60, D61). */
export const ROTAS_REGRAS_DE_APROVACAO: readonly RotaDocumentada[] = [LISTAR, OBTER, CRIAR, ALTERAR];
