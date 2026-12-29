import type { RotaDocumentada } from '../../../shared/http/documentacao.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import { CriarImportacaoValidator } from '../validators/criar-importacao.validator.js';
import { VerPreviaValidator } from '../validators/ver-previa.validator.js';
import { ImportacaoSchema, PreviaSchema } from './importacoes.respostas.js';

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

const RESUMO_DE_CRIAR = [
  'Pede a leitura de um extrato OFX para uma conta. O arquivo já foi enviado e confirmado em /arquivos, com a',
  'categoria extrato. Responde 201 na hora, com status processando: a leitura é feita pelo servidor e o',
  'resultado (pronta ou falhou) sai em GET /importacoes/{id}. Nada entra no extrato antes de confirmar. Uma',
  'importação aberta (processando ou pronta) por conta; a que passou de 7 dias dá lugar à nova. O mesmo',
  'arquivo pode ser importado de novo: as linhas que já entraram aparecem como ja_importada. Ordem das',
  'recusas: 422 arquivo_inexistente (ou de outra empresa), arquivo_nao_confirmado ou',
  'arquivo_de_outra_categoria, com detalhes.arquivoId; 422 conta_inexistente (ou de outra empresa),',
  'conta_inativa ou conta_nao_aceita_extrato (caixa), com detalhes.contaId; 409 importacao_em_andamento com',
  'detalhes.importacaoId, a aberta. A resposta fica guardada por 48 h com a Idempotency-Key, inclusive a',
  'recusa 4xx: tentar de novo depois de uma recusa exige chave nova. Auditoria: importacao.criar. Limite de',
  'escritas compartilhado com os títulos (30 por minuto).',
].join(' ');

const RESUMO_DE_VER = [
  'A importação e a pré-visualização das linhas do arquivo, na ordem dele, por cursor e com filtro opcional',
  'por situacao: nova; ja_importada (já está no extrato, não entra de novo); possivel_duplicada (a pessoa',
  'decide, veja motivo); ignorada (não entra, veja motivo). Nada some calado: toda linha do arquivo aparece.',
  'Enquanto o status é processando, consulte de novo a cada poucos segundos; em falhou, falha diz o motivo.',
  'Contadores, avisos, conta e saldo são da importação inteira e vêm em todas as páginas. O saldo informado',
  'pelo banco é comparado com o que a conta teria: diferença é só aviso.',
].join(' ');

const COMUNS = {
  [NAO_AUTENTICADO]: ['nao_autenticado', 'sessao_invalida'],
  [LIMITE_EXCEDIDO]: ['limite_excedido'],
};
const SEM_ACESSO = ['sem_organizacao_ativa', 'modulo_inativo', 'sem_permissao'];

/** POST /importacoes (S7.3b). */
const CRIAR: RotaDocumentada = {
  metodo: 'post',
  caminho: '/importacoes',
  operacao: 'importacoes.criar',
  tag: 'Extratos',
  resumo: RESUMO_DE_CRIAR,
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'extratos.importar',
  regras: ['RN-07c', 'RN-18'],
  idempotente: true,
  corpo: new CriarImportacaoValidator().paraOpenApi(),
  resposta: ImportacaoSchema,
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
    ...COMUNS,
    [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
    [PROIBIDO]: ['csrf_invalido', ...SEM_ACESSO],
    [CONFLITO]: ['importacao_em_andamento', 'idempotencia_conflito', 'requisicao_em_andamento'],
    [REGRA_VIOLADA]: [
      'arquivo_inexistente',
      'arquivo_nao_confirmado',
      'arquivo_de_outra_categoria',
      'conta_inexistente',
      'conta_inativa',
      'conta_nao_aceita_extrato',
    ],
    [INDISPONIVEL]: ['limite_indisponivel'],
  },
};

/** GET /importacoes/:id (S7.3b). */
const VER: RotaDocumentada = {
  metodo: 'get',
  caminho: '/importacoes/:id',
  operacao: 'importacoes.obter',
  tag: 'Extratos',
  resumo: RESUMO_DE_VER,
  acesso: 'sessao',
  modulo: 'bancario',
  permissao: 'extratos.importar',
  regras: ['RN-06', 'RN-07c'],
  consulta: new VerPreviaValidator().paraOpenApi(),
  paginada: true,
  resposta: PreviaSchema,
  erros: [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, NAO_ENCONTRADO, LIMITE_EXCEDIDO],
  codigos: {
    ...COMUNS,
    [REQUISICAO_INVALIDA]: ['validacao', 'cursor_invalido'],
    [PROIBIDO]: SEM_ACESSO,
    [NAO_ENCONTRADO]: ['nao_encontrado'],
  },
};

/** Importação de extrato (S7.3b). */
export const ROTAS_IMPORTACOES: readonly RotaDocumentada[] = [CRIAR, VER];
