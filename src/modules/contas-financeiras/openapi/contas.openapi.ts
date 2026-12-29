import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AlterarContaValidator } from '../validators/alterar-conta.validator.js';
import { CriarContaValidator } from '../validators/criar-conta.validator.js';
import { ListarContasValidator } from '../validators/listar-contas.validator.js';
import { VersaoDaContaValidator } from '../validators/versao-da-conta.validator.js';
import { ContaFinanceiraSchema } from './contas.respostas.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
  CRIADO,
} = StatusHttp;
const TAG = 'Contas';
const VER = 'cadastros.ver';
const GERENCIAR = 'cadastros.gerenciar';

/** 401 de toda rota com sessão: sem cookie, ou sessão revogada, vencida, ociosa ou sem vínculo ativo. */
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const LIMITE = ['limite_excedido'];
const IDEMPOTENCIA = ['idempotencia_conflito', 'requisicao_em_andamento'];
const NOME_E_TRIO = ['conta_nome_existente', 'conta_bancaria_existente'];

/** Os próprios de cada escrita: conflitos (409) e regras (422); 404 só nas rotas com `:id`. */
interface ErrosProprios {
  readonly comId: boolean;
  readonly conflitos: readonly string[];
  readonly regras: readonly string[];
}

function errosDaEscrita(proprios: ErrosProprios): number[] {
  const comId = proprios.comId ? [NAO_ENCONTRADO] : [];
  const regras = proprios.regras.length > 0 ? [REGRA_VIOLADA] : [];
  return [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, ...comId, CONFLITO, ...regras, LIMITE_EXCEDIDO];
}

function codigosDaEscrita(proprios: ErrosProprios): Readonly<Partial<Record<number, readonly string[]>>> {
  return {
    [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: ['csrf_invalido'],
    ...(proprios.comId ? { [NAO_ENCONTRADO]: ['nao_encontrado'] } : {}),
    [CONFLITO]: [...proprios.conflitos, ...IDEMPOTENCIA],
    ...(proprios.regras.length > 0 ? { [REGRA_VIOLADA]: proprios.regras } : {}),
    [LIMITE_EXCEDIDO]: LIMITE,
  };
}

/** Escrita com corpo, idempotente, com `cadastros.gerenciar`. */
function escrita(
  rota: Pick<RotaDocumentada, 'metodo' | 'caminho' | 'operacao' | 'resumo' | 'corpo' | 'regras' | 'sucesso'>,
  proprios: ErrosProprios,
): RotaDocumentada {
  return {
    ...rota,
    tag: TAG,
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: GERENCIAR,
    idempotente: true,
    resposta: ContaFinanceiraSchema,
    erros: errosDaEscrita(proprios),
    codigos: codigosDaEscrita(proprios),
  };
}

const versao = new VersaoDaContaValidator().paraOpenApi();

const LISTAR: RotaDocumentada = {
  metodo: 'get',
  caminho: '/contas',
  operacao: 'contas.listar',
  tag: TAG,
  resumo:
    'Contas financeiras da empresa ativa (banco, caixa, gateway, aplicação), por nome, sem paginação. ' +
    'Filtros por situação e tipo. Traz saldo inicial, data de corte e saldo atual',
  acesso: 'sessao',
  modulo: 'nucleo',
  permissao: VER,
  consulta: new ListarContasValidator().paraOpenApi(),
  resposta: ContaFinanceiraSchema.array(),
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [LIMITE_EXCEDIDO]: LIMITE,
  },
};

const OBTER: RotaDocumentada = {
  metodo: 'get',
  caminho: '/contas/:id',
  operacao: 'contas.obter',
  tag: TAG,
  resumo: 'Uma conta financeira da empresa ativa',
  acesso: 'sessao',
  modulo: 'nucleo',
  permissao: VER,
  resposta: ContaFinanceiraSchema,
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
  codigos: {
    [REQUISICAO_INVALIDA]: ['validacao'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [LIMITE_EXCEDIDO]: LIMITE,
  },
};

const CRIAR = escrita(
  {
    metodo: 'post',
    caminho: '/contas',
    operacao: 'contas.criar',
    resumo:
      'Cadastra uma conta financeira. Saldo inicial (com sinal) e data de corte obrigatórios: o saldo ' +
      'é o da abertura do dia de corte, hoje ou passado no fuso da empresa (422 data_saldo_inicial_futura); ' +
      'saldoAtual nasce igual. bancoCodigo, agencia e conta juntos ou nenhum: obrigatórios em banco, ' +
      'opcionais em gateway e aplicação, proibidos em caixa. Nome único na empresa sem diferenciar ' +
      'maiúsculas (409 conta_nome_existente); trio único por tipo (409 conta_bancaria_existente). Não ' +
      'gera movimentação, título nem lançamento. Auditado em conta.criar. Os outros administradores da ' +
      'empresa recebem a notificação conta_criada',
    regras: ['RN-06'],
    corpo: new CriarContaValidator().paraOpenApi(),
    sucesso: CRIADO,
  },
  { comId: false, conflitos: NOME_E_TRIO, regras: ['data_saldo_inicial_futura'] },
);

const ALTERAR = escrita(
  {
    metodo: 'patch',
    caminho: '/contas/:id',
    operacao: 'contas.alterar',
    resumo:
      'Altera a conta com a versao lida: ausente mantém. tipo, bancoCodigo, agencia e conta andam juntos. ' +
      'Tipo, saldo inicial e data de corte só mudam sem uso, que é ter movimentação ou linha de extrato ' +
      'não desfeita (422 conta_em_uso); trocar o saldo inicial ' +
      'move o saldoAtual pela diferença. Conta inativa pode ser editada. Sem mudança real: devolve a ' +
      'atual sem gravar. Auditado em conta.alterar (só o que mudou; saldo e data sempre em par com o saldoAtual)',
    regras: ['RN-06', 'RN-01'],
    corpo: new AlterarContaValidator().paraOpenApi(),
  },
  {
    comId: true,
    conflitos: ['estado_alterado', ...NOME_E_TRIO],
    regras: ['conta_em_uso', 'data_saldo_inicial_futura'],
  },
);

const DESATIVAR = escrita(
  {
    metodo: 'post',
    caminho: '/contas/:id/desativar',
    operacao: 'contas.desativar',
    resumo:
      'Desativa uma conta ativa com saldoAtual zero (422 conta_com_saldo, com detalhes.saldoAtual). ' +
      'Nada é apagado. Auditado em conta.desativar',
    corpo: versao,
  },
  { comId: true, conflitos: ['estado_alterado', 'transicao_invalida'], regras: ['conta_com_saldo'] },
);

const ATIVAR = escrita(
  {
    metodo: 'post',
    caminho: '/contas/:id/ativar',
    operacao: 'contas.ativar',
    resumo: 'Reativa uma conta inativa. Auditado em conta.ativar',
    corpo: versao,
  },
  { comId: true, conflitos: ['estado_alterado', 'transicao_invalida'], regras: [] },
);

/** Contas financeiras da empresa ativa (S3.6, D48). */
export const ROTAS_CONTAS: readonly RotaDocumentada[] = [LISTAR, OBTER, CRIAR, ALTERAR, DESATIVAR, ATIVAR];
