import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { AlterarPessoaValidator } from '../validators/alterar-pessoa.validator.js';
import { CriarPessoaValidator } from '../validators/criar-pessoa.validator.js';
import { ListarPessoasValidator } from '../validators/listar-pessoas.validator.js';
import { VersaoDaPessoaValidator } from '../validators/versao-da-pessoa.validator.js';
import { PessoaDetalhadaSchema, PessoaSchema } from './pessoas.respostas.js';

const { REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, CONFLITO, LIMITE_EXCEDIDO, CRIADO } =
  StatusHttp;
const TAG = 'Cadastros: pessoas';
const VER = 'cadastros.ver';
const GERENCIAR = 'cadastros.gerenciar';

/** 401 de toda rota com sessão: sem cookie, ou sessão revogada, vencida, ociosa ou sem vínculo ativo. */
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const LIMITE = ['limite_excedido'];
const VALIDACAO_DE_ESCRITA = ['validacao', 'idempotency_key_obrigatoria'];
const IDEMPOTENCIA = ['idempotencia_conflito', 'requisicao_em_andamento'];
const ERROS_SOBRE_PESSOA = [
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  LIMITE_EXCEDIDO,
];

/** Códigos das escritas sobre uma pessoa (`:id`), mais os conflitos de cada uma. */
function codigosSobrePessoa(
  conflitos: readonly string[],
): Readonly<Partial<Record<number, readonly string[]>>> {
  return {
    [REQUISICAO_INVALIDA]: VALIDACAO_DE_ESCRITA,
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: ['csrf_invalido'],
    [NAO_ENCONTRADO]: ['nao_encontrado'],
    [CONFLITO]: ['estado_alterado', ...conflitos, ...IDEMPOTENCIA],
    [LIMITE_EXCEDIDO]: LIMITE,
  };
}

const versao = new VersaoDaPessoaValidator().paraOpenApi();

function transicao(acao: 'desativar' | 'ativar', resumo: string): RotaDocumentada {
  return {
    metodo: 'post',
    caminho: `/pessoas/:id/${acao}`,
    operacao: `pessoas.${acao}`,
    tag: TAG,
    resumo,
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: GERENCIAR,
    regras: ['RN-18'],
    idempotente: true,
    corpo: versao,
    resposta: PessoaSchema,
    erros: ERROS_SOBRE_PESSOA,
    codigos: codigosSobrePessoa(['transicao_invalida']),
  };
}

/** Clientes e fornecedores da empresa ativa (S3.4). Dados bancários e Pix só com cadastros.gerenciar. */
export const ROTAS_PESSOAS: readonly RotaDocumentada[] = [
  {
    metodo: 'get',
    caminho: '/pessoas',
    operacao: 'pessoas.listar',
    tag: TAG,
    resumo:
      'Pessoas da empresa ativa (ativas e inativas), mais recentes primeiro, por cursor. Busca por parte ' +
      'do nome, do nome fantasia ou do documento (com ou sem máscara); filtros por papel (quem é cliente ' +
      'e fornecedor aparece nos dois) e situação. Nunca traz os dados bancários (só temDadosBancarios)',
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: VER,
    consulta: new ListarPessoasValidator().paraOpenApi(),
    paginada: true,
    resposta: PessoaSchema.array(),
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    metodo: 'get',
    caminho: '/pessoas/:id',
    operacao: 'pessoas.obter',
    tag: TAG,
    resumo:
      'Uma pessoa da empresa ativa. Com cadastros.gerenciar, traz a conta e a chave Pix decifradas; ' +
      'sem ela, dadosBancarios vem null (temDadosBancarios diz se há)',
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: VER,
    resposta: PessoaDetalhadaSchema,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: ['validacao'],
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [NAO_ENCONTRADO]: ['nao_encontrado'],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    metodo: 'post',
    caminho: '/pessoas',
    operacao: 'pessoas.criar',
    tag: TAG,
    resumo:
      'Cadastra cliente, fornecedor ou os dois. PF só com CPF, PJ só com CNPJ (inclusive o alfanumérico), ' +
      'documento opcional e único na empresa entre ativas e inativas (409 pessoa_documento_existente). ' +
      'Conta (banco, agência, conta e tipo juntos) e/ou chave Pix (tipo e chave juntos), gravadas cifradas; ' +
      'a resposta não as traz. Auditado em pessoa.criar',
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: GERENCIAR,
    regras: ['RN-18'],
    idempotente: true,
    corpo: new CriarPessoaValidator().paraOpenApi(),
    resposta: PessoaSchema,
    sucesso: CRIADO,
    erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, CONFLITO, LIMITE_EXCEDIDO],
    codigos: {
      [REQUISICAO_INVALIDA]: VALIDACAO_DE_ESCRITA,
      [NAO_AUTENTICADO]: SEM_SESSAO,
      [PROIBIDO]: ['csrf_invalido'],
      [CONFLITO]: ['pessoa_documento_existente', ...IDEMPOTENCIA],
      [LIMITE_EXCEDIDO]: LIMITE,
    },
  },
  {
    metodo: 'patch',
    caminho: '/pessoas/:id',
    operacao: 'pessoas.alterar',
    tag: TAG,
    resumo:
      'Altera o cadastro com a versao lida: ausente mantém, null limpa, dadosBancarios enviado substitui o ' +
      'gravado inteiro. tipoPessoa e documento andam juntos, ehCliente e ehFornecedor também. Pessoa ' +
      'inativa pode ser editada. Sem mudança real: devolve a atual sem gravar. Auditado em pessoa.alterar ' +
      '(só os campos que mudaram; dos dados bancários, só que mudaram)',
    acesso: 'sessao',
    modulo: 'nucleo',
    permissao: GERENCIAR,
    regras: ['RN-18'],
    idempotente: true,
    corpo: new AlterarPessoaValidator().paraOpenApi(),
    resposta: PessoaSchema,
    erros: ERROS_SOBRE_PESSOA,
    codigos: codigosSobrePessoa(['pessoa_documento_existente']),
  },
  transicao('desativar', 'Desativa uma pessoa ativa (nada é apagado). Auditado em pessoa.desativar'),
  transicao('ativar', 'Reativa uma pessoa inativa. Auditado em pessoa.ativar'),
];
